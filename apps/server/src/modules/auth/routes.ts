import { changePasswordRequestSchema, loginRequestSchema } from "@nexhub/shared";
import type { Context } from "hono";
import { passwordProblem } from "../../core/crypto/password-policy.ts";
import { readJson, requireSession } from "../../core/http/app.ts";
import { AppError } from "../../core/http/errors.ts";
import { clearSessionCookie, setSessionCookie } from "../../core/http/session-middleware.ts";
import type { AppEnv, CoreContext, Router, SessionInfo } from "../../core/modules/types.ts";
import type { AccessService, SessionService, SettingsService } from "../service-contracts.ts";
import { createLoginThrottle, userKey } from "./attempts.ts";
import type { AuthPasswords } from "./passwords.ts";

/** Rotas de autenticação (T065, contracts/api.md "Autenticação"). */

/** Senha definida pela fixture da varredura antes de chamar `POST /auth/password`. */
const FIXTURE_CURRENT_PASSWORD = "Fixture-Senha-Atual-2026";

const GENERIC_LOGIN_FAILURE = "Usuário ou senha inválidos.";

function lockedError(seconds: number): AppError {
  const minutes = Math.ceil(seconds / 60);
  return new AppError("locked", {
    message: `Muitas tentativas. Tente de novo em ${minutes} minuto${minutes === 1 ? "" : "s"}.`,
    retryAfterSeconds: seconds,
  });
}

function userAgent(c: Context<AppEnv>): string {
  return c.req.header("user-agent") ?? "";
}

export function authRoutes(router: Router, ctx: CoreContext, passwords: AuthPasswords): void {
  const access = () => ctx.service<AccessService>("access");
  const sessions = () => ctx.service<SessionService>("auth");
  const params = () => ctx.service<SettingsService>("system").get("security.params").value;
  const throttle = createLoginThrottle(ctx);

  const publicUser = (s: SessionInfo["user"]) => ({
    id: s.id,
    username: s.username,
    displayName: s.displayName,
    role: { id: s.role.id, name: s.role.name, isSystem: s.role.isSystem },
  });

  router.post(
    "/auth/login",
    {
      access: { public: true },
      csrfTokenExempt: true,
      fixture: { body: { username: "ninguem", password: "senha-qualquer-123" }, expect: 401 },
    },
    async (c) => {
      const body = await readJson(c, loginRequestSchema);
      const ip = c.get("ip");
      // só por conta (decisão de 2026-12-04): sem bloqueio por endereço de origem
      const keys = [userKey(body.username)];
      const user = access().findForLogin(body.username);
      // o nome digitado só vai para a auditoria quando a conta existe (com a grafia cadastrada):
      // senão pode ser uma senha digitada no campo errado
      const audit = (reason: string) =>
        ctx.audit.record({
          userId: null,
          username: user?.username ?? "anônimo",
          action: "auth.login",
          outcome: "denied",
          ip,
          summary: { reason },
        });

      // bloqueado: recusa sem calcular hash e sem registrar nova tentativa (FR-013)
      const locked = throttle.lockedFor(keys);
      if (locked !== null) {
        audit("locked");
        throw lockedError(locked);
      }

      let ok = false;
      let needsRehash = false;
      if (user && user.status === "active") {
        ({ ok, needsRehash } = await passwords.verify(body.password, user.passwordHash));
      } else {
        await passwords.dummy(body.password); // mesmo custo: não revela se a conta existe
      }
      // requisições simultâneas passam juntas pela checagem acima; se o bloqueio surgiu enquanto
      // esta esperava o scrypt, a resposta é "bloqueado" mesmo com a senha certa (o atacante não
      // ganha palpites extras) e nada é registrado (o bloqueio não se prolonga)
      const lockedNow = throttle.lockedFor(keys);
      if (lockedNow !== null) {
        audit("locked");
        throw lockedError(lockedNow);
      }
      const authUser = ok && user ? access().getAuthUser(user.id) : null;
      if (!user || !authUser) {
        throttle.recordFailure(keys);
        audit("invalid_credentials");
        throw new AppError("unauthenticated", { message: GENERIC_LOGIN_FAILURE });
      }

      throttle.recordSuccess(keys[0] as string);
      if (needsRehash) {
        access().setPassword(authUser.id, await passwords.hash(body.password), {
          mustChange: authUser.mustChangePassword,
        });
      }
      access().recordLogin(authUser.id);
      const previous = c.get("session");
      if (previous) sessions().destroy(previous.sessionId);
      const s = sessions().create(authUser.id, { ip, userAgent: userAgent(c) });
      setSessionCookie(c, ctx.config, s.token, s.maxAgeSeconds);
      ctx.audit.record({
        userId: authUser.id,
        username: authUser.username,
        action: "auth.login",
        outcome: "success",
        ip,
      });
      return c.json({
        user: publicUser(authUser),
        csrfToken: s.csrfToken,
        mustChangePassword: authUser.mustChangePassword,
      });
    },
  );

  router.post(
    "/auth/logout",
    { access: { authenticated: true }, allowDuringPasswordChange: true, fixture: { expect: 204 } },
    (c) => {
      const session = requireSession(c);
      sessions().destroy(session.sessionId);
      clearSessionCookie(c, ctx.config);
      ctx.audit.record({
        userId: session.user.id,
        username: session.user.username,
        action: "auth.logout",
        outcome: "success",
        ip: c.get("ip"),
      });
      return c.body(null, 204);
    },
  );

  router.get(
    "/auth/me",
    { access: { authenticated: true }, allowDuringPasswordChange: true, fixture: { expect: 200 } },
    async (c) => {
      const session = requireSession(c);
      const { isAdmin, grants } = await ctx.providers.permissionProvider.grantsFor(session.user.id);
      return c.json({
        user: publicUser(session.user),
        isAdmin,
        permissions: grants.map((g) => ({
          resource: g.resource,
          action: g.action,
          scope: g.scope,
          allAreas: g.allAreas,
          areaIds: g.allAreas ? [] : g.areaIds,
        })),
        csrfToken: session.csrfToken,
        mustChangePassword: session.user.mustChangePassword,
        passwordPolicy: { minLength: params().minPasswordLength },
      });
    },
  );

  router.post(
    "/auth/password",
    {
      access: { authenticated: true },
      allowDuringPasswordChange: true,
      fixture: {
        body: { currentPassword: FIXTURE_CURRENT_PASSWORD, newPassword: "Nova-Senha-Fixture-2026" },
        expect: 204,
        async setup(fctx, actor) {
          fctx
            .service<AccessService>("access")
            .setPassword(actor.id, await passwords.hash(FIXTURE_CURRENT_PASSWORD), {
              mustChange: actor.mustChangePassword,
            });
          return undefined;
        },
      },
    },
    async (c) => {
      const session = requireSession(c);
      const body = await readJson(c, changePasswordRequestSchema);
      const ip = c.get("ip");
      const deny = (field: string, message: string) => {
        ctx.audit.record({
          userId: session.user.id,
          username: session.user.username,
          action: "auth.password",
          outcome: "denied",
          ip,
        });
        throw new AppError("validation", {
          ...(field === "newPassword" ? { reason: "password_policy" as const } : {}),
          message,
          fields: { [field]: message },
        });
      };

      // a senha atual errada conta como falha de login da conta: sem isso, uma sessão roubada
      // permitiria testar senhas sem limite (o bloqueio também vale para o login)
      const accountKey = [userKey(session.user.username)];
      const locked = throttle.lockedFor(accountKey);
      if (locked !== null) {
        ctx.audit.record({
          userId: session.user.id,
          username: session.user.username,
          action: "auth.password",
          outcome: "denied",
          ip,
          summary: { reason: "locked" },
        });
        throw lockedError(locked);
      }
      const stored = access().findForLogin(session.user.username);
      const current = stored
        ? await passwords.verify(body.currentPassword, stored.passwordHash)
        : { ok: false };
      if (!stored || !current.ok) {
        throttle.recordFailure(accountKey);
        deny("currentPassword", "Senha atual incorreta.");
      }
      const problem = passwordProblem(body.newPassword, params().minPasswordLength);
      if (problem) deny("newPassword", problem);
      if (body.newPassword === body.currentPassword) {
        deny("newPassword", "A nova senha deve ser diferente da atual.");
      }

      access().setPassword(session.user.id, await passwords.hash(body.newPassword), { mustChange: false });
      const closed = sessions().invalidateUser(session.user.id, session.sessionId);
      ctx.audit.record({
        userId: session.user.id,
        username: session.user.username,
        action: "auth.password",
        outcome: "success",
        ip,
        summary: { otherSessionsClosed: closed },
      });
      return c.body(null, 204);
    },
  );
}
