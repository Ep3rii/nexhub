import type { ChangePasswordRequest, LoginRequest } from "@nexhub/shared";
import type { Context } from "hono";
import { passwordProblem } from "../../core/crypto/password-policy.ts";
import { AppError } from "../../core/http/errors.ts";
import { clearPreSessionCsrf } from "../../core/http/precsrf.ts";
import { clearSessionCookie, setSessionCookie } from "../../core/http/session-middleware.ts";
import type { AppEnv, AuthUser, CoreContext, SessionChannel, SessionInfo } from "../../core/modules/types.ts";
import type { AccessService, SessionService, SettingsService } from "../service-contracts.ts";
import { createLoginThrottle, siteKey, userKey } from "./attempts.ts";
import type { AuthPasswords } from "./passwords.ts";

/**
 * Login, bloqueio, saída e troca de senha, comuns ao painel (`/auth/*`, fase 001) e ao site público
 * (`/public/auth/*`, research R15). As regras próprias de cada canal ficam todas aqui, numa
 * tabela, para que as rotas não dupliquem a lógica de bloqueio, tempo constante e auditoria:
 *
 * - `panel`: chave `u:<usuário>`, troca de senha voluntária ou obrigatória, encerra todas as
 *   outras sessões da conta;
 * - `site`: chave `s:<usuário>`, separada da `u:`; contas com o perfil Administrador recusadas com
 *   o mesmo `401` genérico e o mesmo custo (a falha conta na chave `s:`); no máximo
 *   `SITE_SCRYPT_SLOTS` logins do site ao mesmo tempo na fila do scrypt; troca de senha só a
 *   obrigatória, encerrando as outras sessões `site` e mantendo as `panel`. A auditoria leva
 *   `{ canal: "site" }`.
 */

export const GENERIC_LOGIN_FAILURE = "Usuário ou senha inválidos.";

/** Lugares da fila do scrypt (20, research R5) que o login do site pode ocupar (R15). */
export const SITE_SCRYPT_SLOTS = 10;

export function lockedError(seconds: number): AppError {
  const minutes = Math.ceil(seconds / 60);
  return new AppError("locked", {
    message: `Muitas tentativas. Tente de novo em ${minutes} minuto${minutes === 1 ? "" : "s"}.`,
    retryAfterSeconds: seconds,
  });
}

interface ChannelRules {
  key(username: string): string;
  /** Campos somados ao resumo de toda auditoria de login, saída e troca de senha do canal. */
  audit: Record<string, unknown>;
  rejectAdmin: boolean;
  /** Limite de logins simultâneos no scrypt (`null` = só o limite da fila do processo). */
  scryptSlots: number | null;
  /** Troca de senha só quando obrigatória. */
  passwordOnlyWhenRequired: boolean;
  /** Canal das outras sessões encerradas pela troca de senha (`null` = todos). */
  closeOnPasswordChange: SessionChannel | null;
}

const RULES: Record<SessionChannel, ChannelRules> = {
  panel: {
    key: userKey,
    audit: {},
    rejectAdmin: false,
    scryptSlots: null,
    passwordOnlyWhenRequired: false,
    closeOnPasswordChange: null,
  },
  site: {
    key: siteKey,
    audit: { canal: "site" },
    rejectAdmin: true,
    scryptSlots: SITE_SCRYPT_SLOTS,
    passwordOnlyWhenRequired: true,
    closeOnPasswordChange: "site",
  },
};

/** Resumo de auditoria com os campos do canal; `undefined` quando fica vazio. */
function summaryOf(rules: ChannelRules, extra: Record<string, unknown> = {}) {
  const summary = { ...rules.audit, ...extra };
  return Object.keys(summary).length > 0 ? summary : undefined;
}

export interface LoginResult {
  user: AuthUser;
  csrfToken: string;
}

export interface AuthFlows {
  /**
   * Confere usuário e senha pelas regras do canal, cria a sessão do canal (substituindo a anterior
   * do navegador), grava o cookie e apaga o par pré-sessão. Recusas: `401` genérico ou `429`.
   */
  login(c: Context<AppEnv>, body: LoginRequest, channel: SessionChannel): Promise<LoginResult>;
  /** Encerra a sessão atual e apaga o cookie; `channel` é a superfície da rota (auditoria). */
  logout(c: Context<AppEnv>, session: SessionInfo, channel: SessionChannel): void;
  /** Troca de senha pela sessão atual, pelas regras do canal. */
  changePassword(
    c: Context<AppEnv>,
    session: SessionInfo,
    body: ChangePasswordRequest,
    channel: SessionChannel,
  ): Promise<void>;
}

export function createAuthFlows(ctx: CoreContext, passwords: AuthPasswords): AuthFlows {
  const access = () => ctx.service<AccessService>("access");
  const sessions = () => ctx.service<SessionService>("auth");
  const params = () => ctx.service<SettingsService>("system").get("security.params").value;
  const throttle = createLoginThrottle(ctx);
  /** Logins em andamento no scrypt, por canal (só o processo atual; a fila também é por processo). */
  const inFlight: Record<SessionChannel, number> = { panel: 0, site: 0 };

  /** Ocupa um lugar do canal durante o trabalho de hash; sem lugar, `429` com 1 s. */
  async function withScryptSlot<T>(channel: SessionChannel, fn: () => Promise<T>): Promise<T> {
    const slots = RULES[channel].scryptSlots;
    if (slots !== null && inFlight[channel] >= slots) {
      throw new AppError("locked", {
        message: "Muitas tentativas simultâneas. Tente novamente em instantes.",
        retryAfterSeconds: 1,
      });
    }
    inFlight[channel] += 1;
    try {
      return await fn();
    } finally {
      inFlight[channel] -= 1;
    }
  }

  return {
    async login(c, body, channel) {
      const rules = RULES[channel];
      const ip = c.get("ip");
      // só por conta (decisão de 2026-12-04): sem bloqueio por endereço de origem
      const keys = [rules.key(body.username)];
      const user = access().findForLogin(body.username);
      // o nome digitado só vai para a auditoria quando a conta existe (com a grafia cadastrada):
      // senão pode ser uma senha digitada no campo errado
      const audit = (extra: Record<string, unknown>) =>
        ctx.audit.record({
          userId: null,
          username: user?.username ?? "anônimo",
          action: "auth.login",
          outcome: "denied",
          ip,
          summary: summaryOf(rules, extra),
        });

      // bloqueado: recusa sem calcular hash e sem registrar nova tentativa (FR-013)
      const locked = throttle.lockedFor(keys);
      if (locked !== null) {
        audit({ reason: "locked" });
        throw lockedError(locked);
      }

      const { ok, needsRehash } = await withScryptSlot(channel, async () => {
        if (user && user.status === "active") return passwords.verify(body.password, user.passwordHash);
        await passwords.dummy(body.password); // mesmo custo: não revela se a conta existe
        return { ok: false, needsRehash: false };
      });
      // requisições simultâneas passam juntas pela checagem acima; se o bloqueio surgiu enquanto
      // esta esperava o scrypt, a resposta é "bloqueado" mesmo com a senha certa (o atacante não
      // ganha palpites extras) e nada é registrado (o bloqueio não se prolonga)
      const lockedNow = throttle.lockedFor(keys);
      if (lockedNow !== null) {
        audit({ reason: "locked" });
        throw lockedError(lockedNow);
      }
      const authUser = ok && user ? access().getAuthUser(user.id) : null;
      if (!user || !authUser) {
        throttle.recordFailure(keys);
        audit({ reason: "invalid_credentials" });
        throw new AppError("unauthenticated", { message: GENERIC_LOGIN_FAILURE });
      }
      // Administrador no site (FR-037b): mesma resposta e mesmo custo da senha errada, e a falha
      // conta na chave do canal; só a auditoria diz o motivo
      if (rules.rejectAdmin && authUser.role.isSystem) {
        throttle.recordFailure(keys);
        audit({ motivo: "perfil_administrador" });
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
      const s = sessions().create(authUser.id, {
        ip,
        userAgent: c.req.header("user-agent") ?? "",
        channel,
      });
      setSessionCookie(c, ctx.config, s.token, s.maxAgeSeconds);
      // o token da sessão assume: o par pré-sessão não vale mais
      clearPreSessionCsrf(c, ctx);
      ctx.audit.record({
        userId: authUser.id,
        username: authUser.username,
        action: "auth.login",
        outcome: "success",
        ip,
        summary: summaryOf(rules),
      });
      return { user: authUser, csrfToken: s.csrfToken };
    },

    logout(c, session, channel) {
      sessions().destroy(session.sessionId);
      clearSessionCookie(c, ctx.config);
      ctx.audit.record({
        userId: session.user.id,
        username: session.user.username,
        action: "auth.logout",
        outcome: "success",
        ip: c.get("ip"),
        summary: summaryOf(RULES[channel]),
      });
    },

    async changePassword(c, session, body, channel) {
      const rules = RULES[channel];
      const ip = c.get("ip");
      const auditDenied = (extra: Record<string, unknown> = {}) =>
        ctx.audit.record({
          userId: session.user.id,
          username: session.user.username,
          action: "auth.password",
          outcome: "denied",
          ip,
          summary: summaryOf(rules, extra),
        });
      const deny = (field: string, message: string): never => {
        auditDenied();
        throw new AppError("validation", {
          ...(field === "newPassword" ? { reason: "password_policy" as const } : {}),
          message,
          fields: { [field]: message },
        });
      };

      // pelo site, só a troca obrigatória; a voluntária fica no painel, sob as faixas de IP
      if (rules.passwordOnlyWhenRequired && !session.user.mustChangePassword) {
        auditDenied({ reason: "not_required" });
        throw new AppError("forbidden", {
          message: "Não há troca de senha pendente. Para trocar a senha, use o painel.",
          audited: true,
        });
      }

      // a senha atual errada conta como falha de login da conta: sem isso, uma sessão roubada
      // permitiria testar senhas sem limite (o bloqueio também vale para o login do canal)
      const accountKey = [rules.key(session.user.username)];
      const locked = throttle.lockedFor(accountKey);
      if (locked !== null) {
        auditDenied({ reason: "locked" });
        throw lockedError(locked);
      }
      const stored = access().findForLogin(session.user.username);
      const current = stored
        ? await withScryptSlot(channel, () => passwords.verify(body.currentPassword, stored.passwordHash))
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
      const closed = sessions().invalidateUser(
        session.user.id,
        session.sessionId,
        rules.closeOnPasswordChange ?? undefined,
      );
      ctx.audit.record({
        userId: session.user.id,
        username: session.user.username,
        action: "auth.password",
        outcome: "success",
        ip,
        summary: summaryOf(rules, { otherSessionsClosed: closed }),
      });
    },
  };
}
