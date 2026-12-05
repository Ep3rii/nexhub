import { changePasswordRequestSchema, loginRequestSchema } from "@nexhub/shared";
import { readJson, requireSession } from "../../core/http/app.ts";
import { AppError } from "../../core/http/errors.ts";
import { issuePreSessionCsrf } from "../../core/http/precsrf.ts";
import type { CoreContext, Router } from "../../core/modules/types.ts";
import type { SessionService } from "../service-contracts.ts";
import type { AuthFlows } from "./flows.ts";

/**
 * Login no site público (fase 002, FR-037b; contracts/api.md "Login no site público"; research
 * R15 e R15a). Todas fora das faixas de IP do painel (`ipRestricted: false`). A lógica de login,
 * bloqueio (chave `s:`), recusa de Administrador, cota do scrypt e troca de senha fica em
 * `flows.ts`, a mesma do painel.
 *
 * - `login` e `password` respondem `404 not_found/site_login_disabled` enquanto nenhum módulo
 *   declara demanda (`publicLoginAvailable()`): sem página "somente com login" publicada nem
 *   campo do diretório com visibilidade `login`, a superfície de ataque não existe;
 * - `csrf`, `logout` e `session` ficam sempre ativas: quem entrou pelo site continua podendo sair
 *   depois que a última página restrita for despublicada.
 */
export function publicAuthRoutes(router: Router, ctx: CoreContext, flows: AuthFlows): void {
  const sessions = () => ctx.service<SessionService>("auth");

  const requireLoginAvailable = () => {
    if (!sessions().publicLoginAvailable()) {
      throw new AppError("not_found", {
        reason: "site_login_disabled",
        message: "O login do site não está disponível.",
      });
    }
  };

  // token CSRF pré-sessão do login do site (R15a): mesma função do painel, sem auditoria
  router.get("/public/auth/csrf", { access: { public: true }, ipRestricted: false }, (c) =>
    c.json({ csrfToken: issuePreSessionCsrf(c, ctx) }),
  );

  router.post(
    "/public/auth/login",
    { access: { public: true }, ipRestricted: false, preSessionCsrf: true },
    async (c) => {
      requireLoginAvailable();
      const body = await readJson(c, loginRequestSchema);
      const { user, csrfToken } = await flows.login(c, body, "site");
      // nunca permissões, id ou perfil (Constituição I)
      return c.json({
        displayName: user.displayName,
        csrfToken,
        mustChangePassword: user.mustChangePassword,
      });
    },
  );

  router.post(
    "/public/auth/logout",
    {
      access: { authenticated: true },
      ipRestricted: false,
      allowDuringPasswordChange: true,
      sessionChannels: ["panel", "site"],
    },
    (c) => {
      flows.logout(c, requireSession(c), "site");
      return c.body(null, 204);
    },
  );

  // rota pública: aceita sessão `panel` ou `site`; sem permissões, id nem perfil
  router.get("/public/auth/session", { access: { public: true }, ipRestricted: false }, (c) => {
    const session = c.get("session");
    if (!session) return c.json({ authenticated: false });
    return c.json({
      authenticated: true,
      displayName: session.user.displayName,
      csrfToken: session.csrfToken,
      mustChangePassword: session.user.mustChangePassword,
    });
  });

  // só a troca obrigatória (sessão `site`); a voluntária fica em `/auth/password`, sob as faixas
  router.post(
    "/public/auth/password",
    {
      access: { authenticated: true },
      ipRestricted: false,
      allowDuringPasswordChange: true,
      sessionChannels: ["site"],
    },
    async (c) => {
      requireLoginAvailable();
      const session = requireSession(c);
      const body = await readJson(c, changePasswordRequestSchema);
      await flows.changePassword(c, session, body, "site");
      return c.body(null, 204);
    },
  );
}
