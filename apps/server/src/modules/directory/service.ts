import {
  type DepartmentCreate,
  type DepartmentDto,
  type DepartmentPage,
  type DepartmentPatch,
  DIRECTORY_POSITION_MAX,
  type DirectoryAreaOptions,
  type DirectoryCategoryCreate,
  type DirectoryCategoryDto,
  type DirectoryCategoryOrder,
  type DirectoryCategoryPatch,
  type DirectoryCollection,
  type DirectoryItemOrder,
  type DirectoryKind,
  type DirectoryListQuery,
  type DirectorySaved,
  type ErrorReason,
  type SystemCreate,
  type SystemDto,
  type SystemPage,
  type SystemPatch,
} from "@nexhub/shared";
import { auditDiff } from "../../core/audit-diff.ts";
import { transaction } from "../../core/db/connection.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AuthUser, CoreContext } from "../../core/modules/types.ts";
import type { AccessService } from "../service-contracts.ts";
import {
  type CategoryRow,
  createDirectoryRepo,
  type DepartmentRow,
  type KeyRow,
  type SystemRow,
  type Values,
} from "./repo.ts";

/**
 * Serviço do diretório (T128; FR-027, FR-035): categorias, departamentos, sistemas e ordem. Cada
 * escrita confere as regras, grava e audita na mesma transação, com `version` otimista. A área do
 * departamento é só um vínculo: `directory.entries` não tem restrição por área (data-model.md,
 * "Permissões"), então a permissão é toda conferida pela guarda da rota.
 */

const RESOURCE = "directory.entries";

export interface Actor {
  user: AuthUser;
  ip?: string | undefined;
}

const NOT_FOUND = {
  categories: "Categoria não encontrada.",
  departments: "Departamento não encontrado.",
  systems: "Sistema não encontrado.",
} as const satisfies Record<DirectoryCollection, string>;

const TAKEN = {
  categories: { reason: "name_taken", field: "name", message: "Já existe uma categoria com esse nome." },
  departments: {
    reason: "acronym_taken",
    field: "acronym",
    message: "Já existe um departamento com essa sigla.",
  },
  systems: { reason: "name_taken", field: "name", message: "Já existe um sistema com esse nome." },
} as const satisfies Record<DirectoryCollection, { reason: ErrorReason; field: string; message: string }>;

/**
 * Comparação das chaves únicas. O `COLLATE NOCASE` do SQLite só ignora maiúsculas em ASCII
 * ("Ç" ≠ "ç"); aqui valem também as letras acentuadas. Acentos continuam distintos.
 */
function foldKey(text: string): string {
  return text.normalize("NFC").trim().toLocaleLowerCase("pt-BR");
}

/** Texto da busca do painel: sem acentos e em minúsculas. */
function foldSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
}

export const collator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });

type Listed = Pick<
  DepartmentRow,
  "id" | "name" | "category_id" | "category_name" | "category_position" | "position" | "active"
>;

/** Ordem do site: categoria (os sem categoria no fim), `position` e nome. */
export function byDisplayOrder(a: Listed, b: Listed): number {
  if (a.category_id !== b.category_id) {
    if (a.category_id === null) return 1;
    if (b.category_id === null) return -1;
    return (
      (a.category_position ?? 0) - (b.category_position ?? 0) ||
      collator.compare(a.category_name ?? "", b.category_name ?? "") ||
      a.category_id - b.category_id
    );
  }
  return a.position - b.position || collator.compare(a.name, b.name) || a.id - b.id;
}

function selectPage<R extends Listed>(
  all: R[],
  q: DirectoryListQuery,
  searchable: (row: R) => Array<string | null>,
) {
  const term = q.q ? foldSearch(q.q) : "";
  const categoryId = q.categoryId === "none" ? null : q.categoryId;
  const found = all
    .filter(
      (r) =>
        (categoryId === undefined || r.category_id === categoryId) &&
        (q.active === undefined || (r.active === 1) === q.active) &&
        (term === "" || searchable(r).some((v) => v !== null && foldSearch(v).includes(term))),
    )
    .sort(byDisplayOrder);
  const start = (q.page - 1) * q.pageSize;
  return {
    rows: found.slice(start, start + q.pageSize),
    page: q.page,
    pageSize: q.pageSize,
    total: found.length,
  };
}

const categoryRef = (r: Pick<Listed, "category_id" | "category_name">) =>
  r.category_id === null ? null : { id: r.category_id, name: r.category_name ?? "" };

const departmentRef = (id: number | null, name: string | null, acronym: string | null) =>
  id === null ? null : { id, name: name ?? "", acronym: acronym ?? "" };

function toCategoryDto(r: CategoryRow): DirectoryCategoryDto {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    position: r.position,
    itemCount: r.item_count,
    version: r.version,
  };
}

function toDepartmentDto(r: DepartmentRow): DepartmentDto {
  return {
    id: r.id,
    name: r.name,
    acronym: r.acronym,
    parentId: r.parent_id,
    parent: departmentRef(r.parent_id, r.parent_name, r.parent_acronym),
    categoryId: r.category_id,
    category: categoryRef(r),
    areaId: r.area_id,
    phone: r.phone,
    extension: r.extension,
    email: r.email,
    location: r.location,
    hours: r.hours,
    manager: r.manager,
    position: r.position,
    active: r.active === 1,
    childCount: r.child_count,
    systemCount: r.system_count,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toSystemDto(r: SystemRow): SystemDto {
  return {
    id: r.id,
    name: r.name,
    url: r.url,
    categoryId: r.category_id,
    category: categoryRef(r),
    description: r.description,
    departmentId: r.department_id,
    department: departmentRef(r.department_id, r.department_name, r.department_acronym),
    internal: r.internal === 1,
    position: r.position,
    active: r.active === 1,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Campos na auditoria: os vínculos saem pela sigla ou pelo nome, para o registro ser legível. */
function departmentAudit(r: DepartmentRow): Record<string, unknown> {
  return {
    name: r.name,
    acronym: r.acronym,
    parent: r.parent_acronym,
    category: r.category_name,
    areaId: r.area_id,
    phone: r.phone,
    extension: r.extension,
    email: r.email,
    location: r.location,
    hours: r.hours,
    manager: r.manager,
    position: r.position,
    active: r.active === 1,
  };
}

function systemAudit(r: SystemRow): Record<string, unknown> {
  return {
    name: r.name,
    url: r.url,
    category: r.category_name,
    description: r.description,
    department: r.department_acronym,
    internal: r.internal === 1,
    position: r.position,
    active: r.active === 1,
  };
}

const invalid = (field: string, message: string, reason?: ErrorReason) =>
  new AppError("validation", { message, fields: { [field]: message }, ...(reason ? { reason } : {}) });

const versionMismatch = () => new AppError("conflict", { reason: "version_mismatch" });

export function createDirectoryService(ctx: Pick<CoreContext, "db" | "clock" | "audit" | "service">) {
  const repo = createDirectoryRepo(() => ctx.db.get());
  const now = () => ctx.clock().toISOString();
  const write = <T>(fn: () => T): T => transaction(ctx.db.get(), fn);
  const activeAreas = () => ctx.service<AccessService>("access").listActiveAreas();

  // ---------------------------------------------------------------- apoio

  function audit(actor: Actor, action: string, itemId: number | null, summary: Record<string, unknown>) {
    ctx.audit.record({
      userId: actor.user.id,
      username: actor.user.username,
      action: `directory.${action}`,
      resource: RESOURCE,
      ...(itemId !== null ? { itemId: String(itemId) } : {}),
      outcome: "success",
      summary,
      ...(actor.ip ? { ip: actor.ip } : {}),
    });
  }

  function found<R>(collection: DirectoryCollection, row: R | undefined): R {
    if (!row) throw new AppError("not_found", { message: NOT_FOUND[collection] });
    return row;
  }

  /** Item atual, na `version` que a pessoa tem; outra → `409 version_mismatch`. */
  function current<R extends { version: number }>(
    collection: DirectoryCollection,
    row: R | undefined,
    version: number,
  ): R {
    const r = found(collection, row);
    if (r.version !== version) throw versionMismatch();
    return r;
  }

  function taken(collection: DirectoryCollection): AppError {
    const { reason, field, message } = TAKEN[collection];
    return new AppError("conflict", { reason, message, fields: { [field]: message } });
  }

  function keyFree(collection: DirectoryCollection, others: KeyRow[], value: string, exceptId?: number) {
    const key = foldKey(value);
    if (others.some((o) => o.id !== exceptId && foldKey(o.key) === key)) throw taken(collection);
  }

  /** Última barreira: a violação do UNIQUE vira a mesma recusa da conferência, nunca `500`. */
  function unique<T>(collection: DirectoryCollection, fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      if (String(e).includes("UNIQUE")) throw taken(collection);
      throw e;
    }
  }

  function insert<C extends DirectoryCollection>(collection: C, values: Values<C>): number {
    return unique(collection, () => repo.insert(collection, values, now()));
  }

  function update<C extends DirectoryCollection>(
    collection: C,
    id: number,
    values: Values<C>,
    version: number,
  ) {
    if (!unique(collection, () => repo.update(collection, id, values, version, now()))) {
      throw versionMismatch();
    }
  }

  function remove(collection: DirectoryCollection, id: number, version: number) {
    if (!repo.delete(collection, id, version)) throw versionMismatch();
  }

  function checkCategory(kind: DirectoryKind, id: number | null | undefined) {
    if (id === null || id === undefined) return;
    const category = repo.category(id);
    if (!category) throw invalid("categoryId", NOT_FOUND.categories);
    if (category.kind !== kind) {
      throw invalid("categoryId", "Essa categoria é de outro tipo de item.", "category_kind");
    }
  }

  function checkDepartment(field: "parentId" | "departmentId", id: number | null | undefined) {
    if (id === null || id === undefined) return;
    if (!repo.department(id)) throw invalid(field, NOT_FOUND.departments);
  }

  /** Sobe a partir do novo superior; se chega ao próprio departamento, é ciclo. */
  function checkCycle(id: number, parentId: number | null | undefined) {
    const seen = new Set<number>();
    for (let at = parentId ?? null; at !== null && !seen.has(at); at = repo.parentOf(at)) {
      if (at === id) {
        throw invalid(
          "parentId",
          "O departamento superior não pode ser ele mesmo nem um subordinado dele.",
          "department_cycle",
        );
      }
      seen.add(at);
    }
  }

  /** Vínculo novo só com área ativa; o vínculo atual com uma área desativada depois pode ficar. */
  function checkArea(id: number | null | undefined, currentId: number | null = null) {
    if (id === null || id === undefined || id === currentId) return;
    if (!activeAreas().some((a) => a.id === id)) throw invalid("areaId", "Escolha uma área ativa.");
  }

  // ---------------------------------------------------------------- serviço

  return {
    areaOptions(): DirectoryAreaOptions {
      return { items: activeAreas() };
    },

    // -------------------------------------------------------------- categorias

    listCategories(kind?: DirectoryKind): { items: DirectoryCategoryDto[] } {
      const rows = repo.categories().filter((r) => kind === undefined || r.kind === kind);
      rows.sort(
        (a, b) =>
          a.kind.localeCompare(b.kind) ||
          a.position - b.position ||
          collator.compare(a.name, b.name) ||
          a.id - b.id,
      );
      return { items: rows.map(toCategoryDto) };
    },

    /** Entra no fim da ordem do tipo. */
    createCategory(actor: Actor, input: DirectoryCategoryCreate): DirectorySaved {
      return write(() => {
        keyFree("categories", repo.categoryNames(input.kind), input.name);
        const last = repo
          .categories()
          .reduce((max, r) => (r.kind === input.kind ? Math.max(max, r.position) : max), -1);
        const position = Math.min(last + 1, DIRECTORY_POSITION_MAX);
        const id = insert("categories", { ...input, position });
        audit(actor, "category.create", id, { tipo: input.kind, nome: input.name });
        return { id, version: 1 };
      });
    },

    updateCategory(actor: Actor, id: number, patch: DirectoryCategoryPatch): DirectorySaved {
      return write(() => {
        const before = current("categories", repo.category(id), patch.version);
        keyFree("categories", repo.categoryNames(before.kind), patch.name, id);
        update("categories", id, { name: patch.name }, patch.version);
        audit(actor, "category.update", id, {
          tipo: before.kind,
          alteracoes: auditDiff({ nome: before.name }, { nome: patch.name }),
        });
        return { id, version: patch.version + 1 };
      });
    },

    deleteCategory(actor: Actor, id: number, version: number): void {
      write(() => {
        const row = current("categories", repo.category(id), version);
        if (row.item_count > 0) {
          const items = row.item_count === 1 ? "1 item" : `${row.item_count} itens`;
          throw new AppError("conflict", {
            reason: "category_in_use",
            message: `A categoria tem ${items}. Troque a categoria antes de excluir.`,
          });
        }
        remove("categories", id, version);
        audit(actor, "category.delete", id, { tipo: row.kind, nome: row.name });
      });
    },

    // -------------------------------------------------------------- departamentos

    listDepartments(q: DirectoryListQuery): DepartmentPage {
      const { rows, ...page } = selectPage(repo.departments(), q, (r) => [
        r.name,
        r.acronym,
        r.phone,
        r.extension,
        r.email,
        r.manager,
      ]);
      return { items: rows.map(toDepartmentDto), ...page };
    },

    getDepartment(id: number): DepartmentDto {
      return toDepartmentDto(found("departments", repo.department(id)));
    },

    createDepartment(actor: Actor, input: DepartmentCreate): DirectorySaved {
      return write(() => {
        keyFree("departments", repo.acronyms(), input.acronym);
        checkDepartment("parentId", input.parentId);
        checkCategory("department", input.categoryId);
        checkArea(input.areaId);
        const id = insert("departments", input);
        audit(actor, "department.create", id, { sigla: input.acronym });
        return { id, version: 1 };
      });
    },

    updateDepartment(actor: Actor, id: number, patch: DepartmentPatch): DirectorySaved {
      const { version, ...changes } = patch;
      return write(() => {
        const before = current("departments", repo.department(id), version);
        if (changes.acronym !== undefined) keyFree("departments", repo.acronyms(), changes.acronym, id);
        checkDepartment("parentId", changes.parentId);
        checkCycle(id, changes.parentId);
        checkCategory("department", changes.categoryId);
        checkArea(changes.areaId, before.area_id);
        update("departments", id, changes, version);
        const after = found("departments", repo.department(id));
        audit(actor, "department.update", id, {
          sigla: after.acronym,
          alteracoes: auditDiff(departmentAudit(before), departmentAudit(after)),
        });
        return { id, version: after.version };
      });
    },

    /** Os filhos e os sistemas vinculados ficam sem vínculo (`ON DELETE SET NULL`). */
    deleteDepartment(actor: Actor, id: number, version: number): void {
      write(() => {
        const row = current("departments", repo.department(id), version);
        remove("departments", id, version);
        audit(actor, "department.delete", id, { sigla: row.acronym });
      });
    },

    // -------------------------------------------------------------- sistemas

    listSystems(q: DirectoryListQuery): SystemPage {
      const { rows, ...page } = selectPage(repo.systems(), q, (r) => [r.name, r.url, r.description]);
      return { items: rows.map(toSystemDto), ...page };
    },

    getSystem(id: number): SystemDto {
      return toSystemDto(found("systems", repo.system(id)));
    },

    createSystem(actor: Actor, input: SystemCreate): DirectorySaved {
      return write(() => {
        keyFree("systems", repo.systemNames(), input.name);
        checkCategory("system", input.categoryId);
        checkDepartment("departmentId", input.departmentId);
        const id = insert("systems", input);
        audit(actor, "system.create", id, { nome: input.name });
        return { id, version: 1 };
      });
    },

    updateSystem(actor: Actor, id: number, patch: SystemPatch): DirectorySaved {
      const { version, ...changes } = patch;
      return write(() => {
        const before = current("systems", repo.system(id), version);
        if (changes.name !== undefined) keyFree("systems", repo.systemNames(), changes.name, id);
        checkCategory("system", changes.categoryId);
        checkDepartment("departmentId", changes.departmentId);
        update("systems", id, changes, version);
        const after = found("systems", repo.system(id));
        audit(actor, "system.update", id, {
          nome: after.name,
          alteracoes: auditDiff(systemAudit(before), systemAudit(after)),
        });
        return { id, version: after.version };
      });
    },

    deleteSystem(actor: Actor, id: number, version: number): void {
      write(() => {
        const row = current("systems", repo.system(id), version);
        remove("systems", id, version);
        audit(actor, "system.delete", id, { nome: row.name });
      });
    },

    // -------------------------------------------------------------- ordem

    /** `ids` tem de ser exatamente o conjunto atual do escopo, sem repetição. */
    reorder(
      actor: Actor,
      collection: DirectoryCollection,
      scope: DirectoryCategoryOrder["scope"] | DirectoryItemOrder["scope"],
      ids: number[],
    ): void {
      write(() => {
        const expected = new Set(repo.scopeIds(collection, scope));
        const sent = new Set(ids);
        if (sent.size !== ids.length || sent.size !== expected.size || ids.some((id) => !expected.has(id))) {
          throw new AppError("conflict", {
            reason: "order_mismatch",
            message: "A lista mudou desde que foi aberta. Recarregue e ordene de novo.",
          });
        }
        repo.writeOrder(collection, ids, now());
        audit(actor, "reorder", null, { colecao: collection, quantidade: ids.length });
      });
    },
  };
}

export type DirectoryService = ReturnType<typeof createDirectoryService>;
