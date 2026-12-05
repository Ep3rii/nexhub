import { displayNameSchema, emailSchema, usernameSchema } from "@nexhub/shared";
import { hashPassword } from "../../core/crypto/password.ts";
import { validatePassword } from "../../core/crypto/password-policy.ts";
import { temporaryPassword } from "../../core/crypto/tokens.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AuthUser, CoreContext } from "../../core/modules/types.ts";
import type { AccessService, CreateUserInput, SettingsService } from "../service-contracts.ts";
import type { AccessLookups } from "./lookups.ts";
import type { AccessRepo } from "./repo.ts";

export interface UsersServiceOptions {
  /** Injetável nos testes para não pagar o scrypt de produção. */
  hash?: (password: string) => Promise<string>;
}

/**
 * Serviço mínimo de usuários (T032b), exposto em `ctx.service("access")` para a sessão, o
 * login e a recuperação. A US3 (T075) o amplia.
 */
export function createUsersService(
  ctx: Pick<CoreContext, "clock" | "service">,
  repo: AccessRepo,
  opts: UsersServiceOptions = {},
): Omit<AccessService, keyof AccessLookups> {
  const hash = opts.hash ?? ((p: string) => hashPassword(p));
  const now = () => ctx.clock().toISOString();
  const policy = () => ctx.service<SettingsService>("system").get("security.params").value;

  function toAuthUser(id: number): AuthUser | null {
    const u = repo.userById(id);
    if (u?.status !== "active") return null;
    const role = repo.roleById(u.role_id);
    if (!role) return null;
    return {
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      role: { id: role.id, name: role.name, isSystem: role.is_system === 1 },
      mustChangePassword: u.must_change_password === 1,
    };
  }

  function requireUser(id: number) {
    const u = repo.userById(id);
    if (!u) throw new AppError("not_found");
    return u;
  }

  return {
    async createUser(input: CreateUserInput) {
      const username = usernameSchema.safeParse(input.username);
      const displayName = displayNameSchema.safeParse(input.displayName);
      // mesmos esquemas da API (e-mail vazio vira null), para o bootstrap e as rotas validarem igual
      const email = emailSchema.safeParse(input.email ?? null);
      const fields: Record<string, string> = {};
      if (!username.success) fields.username = username.error.issues[0]?.message ?? "Usuário inválido";
      if (!displayName.success) fields.displayName = displayName.error.issues[0]?.message ?? "Nome inválido";
      if (!email.success) fields.email = "E-mail inválido.";
      if (!repo.roleById(input.roleId)) fields.roleId = "Perfil inexistente.";
      if (Object.keys(fields).length > 0 || !username.success || !displayName.success || !email.success) {
        throw new AppError("validation", { fields });
      }
      if (repo.userByUsername(username.data)) {
        throw new AppError("conflict", { fields: { username: "Já existe um usuário com esse nome." } });
      }
      validatePassword(input.password, policy());
      const passwordHash = await hash(input.password);
      try {
        const id = repo.insertUser(
          {
            username: username.data,
            displayName: displayName.data,
            email: email.data ?? null,
            roleId: input.roleId,
            passwordHash,
            mustChangePassword: input.mustChangePassword ?? false,
          },
          now(),
        );
        return { id };
      } catch (e) {
        // corrida entre a verificação e o INSERT
        if (String(e).includes("UNIQUE")) {
          throw new AppError("conflict", { fields: { username: "Já existe um usuário com esse nome." } });
        }
        throw e;
      }
    },

    getAuthUser: toAuthUser,

    findForLogin(username: string) {
      const parsed = usernameSchema.safeParse(username);
      if (!parsed.success) return null;
      const u = repo.userByUsername(parsed.data);
      if (!u) return null;
      return { id: u.id, username: u.username, status: u.status, passwordHash: u.password_hash };
    },

    setPassword(id, passwordHash, { mustChange }) {
      requireUser(id);
      repo.updatePassword(id, passwordHash, mustChange, now());
    },

    async resetTemporaryPassword(id) {
      requireUser(id);
      const password = temporaryPassword();
      repo.updatePassword(id, await hash(password), true, now());
      return password;
    },

    recordLogin(id) {
      repo.recordLogin(id, now());
    },

    adminRoleId: () => repo.systemRoleId(),

    countActiveAdmins: () => repo.countActiveAdmins(),
  };
}
