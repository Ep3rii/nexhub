import {
  DIRECTORY_KINDS,
  DIRECTORY_VISIBILITY_FIELDS,
  type DirectoryKind,
  type DirectoryVisibility,
} from "@nexhub/shared";
import type {
  DirectoryField,
  PublicDepartment,
  PublicDepartmentRef,
  PublicDirectory,
  PublicDirectoryCategory,
  PublicSystem,
} from "@nexhub/shared/site/directory-public";
import { isEmail, isSafeHttpUrl } from "@nexhub/shared/site/link-check";
import type { SessionInfo } from "../../core/modules/types.ts";
import type { DirectoryRepo } from "./repo.ts";
import { byDisplayOrder, collator } from "./service.ts";

/**
 * Visibilidade dos campos do diretório e projeção por quem vê (T129; FR-030, FR-047; research
 * R17). O `PUT` da visibilidade entra com a tela do Administrador.
 *
 * Um campo que quem vê não pode ver não sai do servidor por nenhum caminho: nem no item, nem na
 * sigla de um departamento vinculado, nem na ordem, nem no resultado do filtro por categoria.
 */

export type Viewer = "anonymous" | "login";

/** Sessão válida de qualquer canal e sem troca de senha pendente (a mesma regra das páginas). */
export function viewerOf(session: SessionInfo | null): Viewer {
  return session && !session.user.mustChangePassword ? "login" : "anonymous";
}

/** Campos visíveis para quem vê. Linha ausente ou valor desconhecido = oculto. */
function shownFields(repo: DirectoryRepo, viewer: Viewer): PublicDirectory["visibility"] {
  const stored = new Map<string, DirectoryVisibility>(
    repo.visibility().map((r) => [`${r.entity}.${r.field}`, r.visibility]),
  );
  const of = <K extends DirectoryKind>(kind: K) => {
    const out: Partial<Record<DirectoryField<K>, "public" | "login">> = {};
    for (const field of DIRECTORY_VISIBILITY_FIELDS[kind] as readonly DirectoryField<K>[]) {
      const v = stored.get(`${kind}.${field}`);
      if (v === "public" || (v === "login" && viewer === "login")) out[field] = v;
    }
    return out;
  };
  return { department: of("department"), system: of("system") };
}

export interface PublicDirectoryQuery {
  /** Ausente ou vazia = os dois tipos. */
  kinds?: readonly DirectoryKind[];
  /** Ausente ou vazia = todas. */
  categories?: readonly number[];
}

const filled = (value: string | null): value is string => value !== null && value.trim() !== "";

/** Resposta de `GET /public/directory` para quem vê. */
export function publicDirectory(
  repo: DirectoryRepo,
  viewer: Viewer,
  query: PublicDirectoryQuery = {},
): PublicDirectory {
  const kinds = query.kinds?.length ? query.kinds : DIRECTORY_KINDS;
  const wanted = query.categories?.length ? new Set(query.categories) : null;
  const visibility = shownFields(repo, viewer);
  const { department: dep, system: sys } = visibility;
  const all = repo.categories();
  const used = new Set<number>();

  /**
   * Itens ativos do tipo, filtrados e na ordem de exibição. Com a categoria invisível, ela é
   * apagada antes de ordenar, e o filtro não separa os itens (pedir uma categoria por vez diria a
   * de cada um): o tipo vem inteiro se alguma categoria pedida é dele.
   */
  function select<R extends Parameters<typeof byDisplayOrder>[0]>(kind: DirectoryKind, load: () => R[]): R[] {
    if (!kinds.includes(kind)) return [];
    const ids = new Set(all.filter((c) => c.kind === kind).map((c) => c.id));
    const visible = visibility[kind].category !== undefined;
    if (wanted && !visible && ![...wanted].some((id) => ids.has(id))) return [];
    const rows = load()
      .filter((r) => r.active === 1)
      .map((r) =>
        visible && r.category_id !== null && ids.has(r.category_id)
          ? r
          : { ...r, category_id: null, category_name: null, category_position: null },
      )
      .filter((r) => !wanted || !visible || (r.category_id !== null && wanted.has(r.category_id)))
      .sort(byDisplayOrder);
    for (const r of rows) if (r.category_id !== null) used.add(r.category_id);
    return rows;
  }

  /** Departamento vinculado: só ativo, e com a sigla só se ela é visível. */
  function ref(
    id: number | null,
    name: string | null,
    acronym: string | null,
    active: 0 | 1 | null,
  ): PublicDepartmentRef | null {
    if (id === null || active !== 1 || !filled(name)) return null;
    return dep.acronym && filled(acronym) ? { id, name, acronym } : { id, name };
  }

  const departments = select("department", () => repo.departments()).map((r) => {
    const out: PublicDepartment = { id: r.id, name: r.name };
    if (dep.acronym && filled(r.acronym)) out.acronym = r.acronym;
    const parent = dep.parent ? ref(r.parent_id, r.parent_name, r.parent_acronym, r.parent_active) : null;
    if (parent) out.parent = parent;
    if (r.category_id !== null) out.categoryId = r.category_id;
    for (const field of ["phone", "extension", "location", "hours", "manager"] as const) {
      const value = r[field];
      if (dep[field] && filled(value)) out[field] = value;
    }
    if (dep.email && isEmail(r.email)) out.email = r.email;
    return out;
  });

  const systems = select("system", () => repo.systems()).map((r) => {
    const out: PublicSystem = { id: r.id, name: r.name };
    if (sys.url && isSafeHttpUrl(r.url)) out.url = r.url;
    if (r.category_id !== null) out.categoryId = r.category_id;
    if (sys.description && filled(r.description)) out.description = r.description;
    const department = sys.department
      ? ref(r.department_id, r.department_name, r.department_acronym, r.department_active)
      : null;
    if (department) out.department = department;
    if (sys.internal) out.internal = r.internal === 1;
    return out;
  });

  const categories: PublicDirectoryCategory[] = all
    .filter((c) => used.has(c.id))
    .sort(
      (a, b) =>
        DIRECTORY_KINDS.indexOf(a.kind) - DIRECTORY_KINDS.indexOf(b.kind) ||
        a.position - b.position ||
        collator.compare(a.name, b.name) ||
        a.id - b.id,
    )
    .map(({ id, kind, name, position }) => ({ id, kind, name, position }));

  return { visibility, categories, departments, systems };
}
