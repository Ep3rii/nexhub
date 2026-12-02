import type {
  Action,
  Permission,
  ResourceDto,
  RoleCreate,
  RoleDetail,
  RolePut,
  RoleSummary,
} from "@mi/shared";
import { AppError } from "../../core/http/errors.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import { uncoveredGrants } from "./delegation.ts";
import { foldName } from "./names.ts";
import type { AccessRepo, PermissionRow, RoleRow } from "./repo.ts";
import type { Actor } from "./users.admin.ts";

/**
 * Perfis e matriz de permissões (T076, FR-022/023/023a/024, data-model.md `access_roles`,
 * `access_role_permissions`, `access_role_permission_areas`).
 *
 * - A matriz é validada contra o registro de recursos: recurso desconhecido ou só de
 *   administrador, ação não declarada, "Próprios" em recurso sem dono ou em "criar" e áreas em
 *   recurso sem área são recusados.
 * - `scope: "none"` não vira linha (ausência de linha = Nenhum).
 * - `allAreas: false` com lista vazia é gravado assim mesmo: vale para nenhuma área (FR-023a).
 * - O perfil Administrador é imutável e não pode ser excluído (FR-022); perfil com usuários
 *   não pode ser excluído (US3-7).
 * - Delegação: quem não é administrador não altera o próprio perfil e só amplia uma célula
 *   para o que ele mesmo tem (reduzir é sempre permitido).
 */

const NAME_TAKEN = "Já existe um perfil com esse nome.";
const SYSTEM_ROLE = "O perfil Administrador não pode ser alterado nem excluído.";
const OWN_ROLE = "Você não pode alterar o seu próprio perfil. Peça a um administrador.";

const ACTION_LABEL: Record<Action, string> = {
  view: "Ver",
  create: "Criar",
  edit: "Editar",
  delete: "Excluir",
  publish: "Publicar",
};

export function createRolesService(ctx: Pick<CoreContext, "clock" | "resources">, repo: AccessRepo) {
  const now = () => ctx.clock().toISOString();

  function load(id: number): RoleRow {
    const r = repo.roleById(id);
    if (!r) throw new AppError("not_found", { message: "Perfil não encontrado." });
    return r;
  }

  function summary(r: RoleRow, userCount = repo.countUsersInRole(r.id)): RoleSummary {
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      isSystem: r.is_system === 1,
      userCount,
      version: r.version,
    };
  }

  function nameFree(name: string, exceptId?: number) {
    const key = foldName(name);
    const other = repo.listRoles().find((r) => r.id !== exceptId && foldName(r.name) === key);
    if (other) throw new AppError("conflict", { fields: { name: NAME_TAKEN } });
  }

  /** Valida a matriz inteira; devolve as linhas a gravar (sem "Nenhum") ou lança 400 com campos. */
  function validateMatrix(permissions: Permission[]): PermissionRow[] {
    const fields: Record<string, string> = {};
    const seen = new Set<string>();
    const rows: PermissionRow[] = [];
    const areaIds = new Set<number>();
    permissions.forEach((p, i) => {
      const key = `permissions.${i}`;
      const def = ctx.resources.get(p.resource);
      if (!def || def.adminOnly) {
        fields[key] = `Recurso desconhecido: ${p.resource}.`;
        return;
      }
      if (!def.actions.includes(p.action)) {
        fields[key] = `${def.label}: a ação "${p.action}" não existe neste recurso.`;
        return;
      }
      const id = `${p.resource}:${p.action}`;
      if (seen.has(id)) {
        fields[key] = `${def.label}: ação "${p.action}" repetida.`;
        return;
      }
      seen.add(id);
      if (p.scope === "own" && (!def.ownable || p.action === "create")) {
        fields[key] = `${def.label}: "Próprios" não se aplica a esta ação.`;
        return;
      }
      const restricted = !p.allAreas;
      if (restricted && !def.areaScoped) {
        fields[key] = `${def.label}: este recurso não é separado por área.`;
        return;
      }
      if (p.scope === "none") return;
      for (const a of p.areaIds) areaIds.add(a);
      rows.push({
        resource: p.resource,
        action: p.action,
        scope: p.scope,
        allAreas: !restricted,
        areaIds: restricted ? [...new Set(p.areaIds)] : [],
      });
    });
    const known = repo.existingAreaIds([...areaIds]);
    const missing = [...areaIds].filter((a) => !known.has(a));
    if (missing.length > 0) fields.permissions = `Área inexistente: ${missing.join(", ")}.`;
    if (Object.keys(fields).length > 0) throw new AppError("validation", { fields });
    return rows;
  }

  return {
    list(): RoleSummary[] {
      return repo.listRoles().map((r) => summary(r, r.user_count));
    },

    get(id: number): RoleDetail {
      const r = load(id);
      return { ...summary(r), permissions: r.is_system === 1 ? [] : repo.grantsForRole(r.id) };
    },

    resources(): ResourceDto[] {
      return ctx.resources
        .all()
        .filter((r) => !r.adminOnly)
        .map((r) => ({
          id: r.id,
          label: r.label,
          actions: r.actions,
          ownable: r.ownable,
          areaScoped: r.areaScoped,
        }));
    },

    create(input: RoleCreate): RoleDetail {
      nameFree(input.name);
      try {
        return this.get(repo.insertRole(input.name, input.description, now()));
      } catch (e) {
        if (String(e).includes("UNIQUE")) throw new AppError("conflict", { fields: { name: NAME_TAKEN } });
        throw e;
      }
    },

    /** Substitui nome, descrição e matriz de uma vez (contracts/api.md `PUT /roles/:id`). */
    replace(id: number, input: RolePut, actor: Actor): { before: RoleDetail; after: RoleDetail } {
      const before = this.get(id);
      if (before.isSystem) throw new AppError("forbidden", { message: SYSTEM_ROLE });
      if (!actor.isAdmin && actor.roleId === id) throw new AppError("forbidden", { message: OWN_ROLE });
      nameFree(input.name, id);
      const rows = validateMatrix(input.permissions);
      if (!actor.isAdmin) {
        const wider = uncoveredGrants(actor.grants, before.permissions, rows);
        if (wider.length > 0) {
          const labels = wider.map(
            (c) => `${ctx.resources.get(c.resource)?.label ?? c.resource}: ${ACTION_LABEL[c.action]}`,
          );
          throw new AppError("forbidden", {
            message: `Você só pode conceder permissões que você também tem. Fora do seu alcance: ${labels.join("; ")}.`,
          });
        }
      }
      let ok: boolean;
      try {
        ok = repo.replaceRole(
          id,
          { name: input.name, description: input.description },
          rows,
          input.version,
          now(),
        );
      } catch (e) {
        if (String(e).includes("UNIQUE")) throw new AppError("conflict", { fields: { name: NAME_TAKEN } });
        throw e;
      }
      if (!ok) throw new AppError("conflict", { reason: "version_mismatch" });
      return { before, after: this.get(id) };
    },

    delete(id: number): RoleSummary {
      const r = load(id);
      if (r.is_system === 1) throw new AppError("forbidden", { message: SYSTEM_ROLE });
      const users = repo.countUsersInRole(id);
      if (users > 0) {
        throw new AppError("conflict", {
          reason: "role_in_use",
          message: `Há ${users} usuário${users === 1 ? "" : "s"} com este perfil. Mova-os para outro perfil antes de excluir.`,
        });
      }
      repo.deleteRole(id);
      return summary(r, 0);
    },
  };
}

export type RolesService = ReturnType<typeof createRolesService>;
