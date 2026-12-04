import type { UserCreate, UserDto, UserListQuery, UserPage, UserPatch } from "@mi/shared";
import { transaction } from "../../core/db/connection.ts";
import { AppError } from "../../core/http/errors.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import type { AccessService, SessionService } from "../service-contracts.ts";
import { type Cell, uncoveredGrants } from "./delegation.ts";
import type { AccessRepo, UserChanges, UserWithRoleRow } from "./repo.ts";

/**
 * Administração de usuários pelo painel (T075, FR-018/020/021/027). Amplia o serviço básico de
 * T032b (`users.service.ts`, usado pelo login e pela sessão) com listagem, edição com `version`,
 * transições de status, exclusão e senha temporária.
 *
 * Proteções:
 * - FR-027: o último administrador ativo nunca é desativado, excluído nem rebaixado; a contagem
 *   e a gravação acontecem na mesma transação.
 * - Escalada de privilégio: só um administrador atribui ou retira o perfil Administrador, ou
 *   altera, exclui ou redefine a senha de uma conta de administrador. Quem só tem a permissão
 *   da matriz administra as demais contas.
 */

/** Quem faz a operação, como as rotas o identificam. */
export interface Actor {
  id: number;
  isAdmin: boolean;
  sessionId: string;
  /** Perfil e permissões de quem age: a delegação só concede o que a pessoa já tem. */
  roleId: number;
  grants: readonly Cell[];
}

export interface UserUpdateResult {
  before: UserDto;
  after: UserDto;
}

const ADMIN_ONLY = "Só um administrador pode alterar contas e o perfil de administrador.";
const OWN_ROLE = "Você não pode trocar o seu próprio perfil. Peça a um administrador.";
const WIDER_ROLE = "Você só pode atribuir perfis com permissões que você também tem.";
const WIDER_TARGET = "Esta conta tem permissões que você não tem; só um administrador pode alterá-la.";

export function toUserDto(u: UserWithRoleRow): UserDto {
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    email: u.email,
    role: { id: u.role_id, name: u.role_name, isSystem: u.role_is_system === 1 },
    status: u.status,
    mustChangePassword: u.must_change_password === 1,
    lastLoginAt: u.last_login_at,
    createdAt: u.created_at,
    version: u.version,
  };
}

export function createUserAdmin(
  ctx: Pick<CoreContext, "db" | "clock" | "service">,
  repo: AccessRepo,
  base: AccessService,
) {
  const now = () => ctx.clock().toISOString();
  const sessions = () => ctx.service<SessionService>("auth");

  function load(id: number): UserWithRoleRow {
    const u = repo.userWithRole(id);
    if (!u) throw new AppError("not_found", { message: "Usuário não encontrado." });
    return u;
  }

  function requireRole(roleId: number) {
    const role = repo.roleById(roleId);
    if (!role) throw new AppError("validation", { fields: { roleId: "Perfil inexistente." } });
    return role;
  }

  /** Conta de administrador (ou o perfil Administrador) só com administrador (escalada). */
  function guardAdminTarget(actor: Actor, touchesAdmin: boolean) {
    if (touchesAdmin && !actor.isAdmin) throw new AppError("forbidden", { message: ADMIN_ONLY });
  }

  /** As permissões do perfil cabem inteiras nas de quem age? */
  const coversRole = (actor: Actor, roleId: number) =>
    uncoveredGrants(actor.grants, [], repo.grantsForRole(roleId)).length === 0;

  /** Delegação: quem não é administrador não troca o próprio perfil nem atribui perfil mais amplo que o seu. */
  function guardDelegation(actor: Actor, roleId: number, targetId: number | null) {
    if (actor.isAdmin) return;
    if (targetId === actor.id) throw new AppError("forbidden", { message: OWN_ROLE });
    if (!coversRole(actor, roleId)) throw new AppError("forbidden", { message: WIDER_ROLE });
  }

  /**
   * Quem não é administrador só administra contas cujo perfil cabe nas suas permissões: sem isso,
   * redefinir a senha de alguém com perfil mais amplo e entrar como essa pessoa contornaria a
   * delegação (revisão T114).
   */
  function guardTargetCovered(actor: Actor, u: UserWithRoleRow) {
    if (actor.isAdmin || u.id === actor.id) return;
    if (!coversRole(actor, u.role_id)) throw new AppError("forbidden", { message: WIDER_TARGET });
  }

  /** FR-027: chamado dentro da transação, antes de gravar. */
  function guardLastAdmin(u: UserWithRoleRow, staysActiveAdmin: boolean) {
    const isActiveAdmin = u.role_is_system === 1 && u.status === "active";
    if (isActiveAdmin && !staysActiveAdmin && repo.countActiveAdmins() <= 1) {
      throw new AppError("conflict", {
        reason: "last_admin",
        message: "Este é o único administrador ativo. Promova outra conta antes.",
      });
    }
  }

  return {
    list(q: UserListQuery): UserPage {
      const { rows, total } = repo.listUsers({
        q: q.q,
        status: q.status,
        roleId: q.roleId,
        limit: q.pageSize,
        offset: (q.page - 1) * q.pageSize,
      });
      return { items: rows.map(toUserDto), page: q.page, pageSize: q.pageSize, total };
    },

    get(id: number): UserDto {
      return toUserDto(load(id));
    },

    roleOptions() {
      return repo.listRoles().map((r) => ({ id: r.id, name: r.name, isSystem: r.is_system === 1 }));
    },

    /** Conta nova já exige troca de senha no primeiro acesso: quem criou conhece a senha. */
    async create(input: UserCreate, actor: Actor): Promise<UserDto> {
      const role = requireRole(input.roleId);
      guardAdminTarget(actor, role.is_system === 1);
      guardDelegation(actor, role.id, null);
      const { id } = await base.createUser({
        username: input.username,
        displayName: input.displayName,
        email: input.email ?? null,
        roleId: input.roleId,
        password: input.password,
        mustChangePassword: true,
      });
      return toUserDto(load(id));
    },

    update(id: number, patch: UserPatch, actor: Actor): UserUpdateResult {
      const { version, ...rest } = patch;
      const conn = ctx.db.get();
      const result = transaction(conn, () => {
        const u = load(id);
        const newRole = rest.roleId !== undefined ? requireRole(rest.roleId) : null;
        guardAdminTarget(actor, u.role_is_system === 1 || newRole?.is_system === 1);
        guardTargetCovered(actor, u);
        if (newRole && newRole.id !== u.role_id) guardDelegation(actor, newRole.id, u.id);
        const staysAdmin =
          (newRole ? newRole.is_system === 1 : u.role_is_system === 1) &&
          (rest.status ?? u.status) === "active";
        guardLastAdmin(u, staysAdmin);
        const changes: UserChanges = {};
        if (rest.displayName !== undefined) changes.displayName = rest.displayName;
        if (rest.email !== undefined) changes.email = rest.email;
        if (rest.roleId !== undefined) changes.roleId = rest.roleId;
        if (rest.status !== undefined) changes.status = rest.status;
        if (!repo.updateUser(id, changes, version, now())) {
          throw new AppError("conflict", { reason: "version_mismatch" });
        }
        return { before: toUserDto(u), after: toUserDto(load(id)) };
      });
      // US3-5: desativar encerra as sessões na hora
      if (result.before.status === "active" && result.after.status === "disabled")
        sessions().invalidateUser(id);
      return result;
    },

    delete(id: number, actor: Actor): UserDto {
      const conn = ctx.db.get();
      const removed = transaction(conn, () => {
        const u = load(id);
        guardAdminTarget(actor, u.role_is_system === 1);
        guardTargetCovered(actor, u);
        guardLastAdmin(u, false);
        repo.deleteUser(id);
        return toUserDto(u);
      });
      sessions().invalidateUser(id);
      return removed;
    },

    /** FR-018: senha temporária exibida uma vez; a conta precisa trocá-la no próximo acesso. */
    async resetPassword(id: number, actor: Actor): Promise<{ user: UserDto; temporaryPassword: string }> {
      const u = load(id);
      guardAdminTarget(actor, u.role_is_system === 1);
      guardTargetCovered(actor, u);
      const temporaryPassword = await base.resetTemporaryPassword(id);
      // as sessões abertas da conta caem (quem redefiniu a própria senha continua nesta)
      sessions().invalidateUser(id, id === actor.id ? actor.sessionId : undefined);
      return { user: toUserDto(load(id)), temporaryPassword };
    },
  };
}

export type UserAdmin = ReturnType<typeof createUserAdmin>;
