import { changePasswordRequestSchema, loginRequestSchema } from "@nexhub/shared";
import { readJson, requireSession } from "../../core/http/app.ts";
import { issuePreSessionCsrf } from "../../core/http/precsrf.ts";
import type { CoreContext, Router, SessionInfo } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";
import type { AuthFlows } from "./flows.ts";

/**
 * Rotas de autenticação do painel (T065, contracts/api.md "Autenticação"). O login, a saída e a
 * troca de senha vêm de `flows.ts`, compartilhados com o login do site (`public-routes.ts`, fase 002).
 */

export function authRoutes(router: Router, ctx: CoreContext, flows: AuthFlows): void {
  const params = () => ctx.service<SettingsService>("system").get("security.params").value;

  const publicUser = (s: SessionInfo["user"]) => ({
    id: s.id,
    username: s.username,
    displayName: s.displayName,
    role: { id: s.role.id, name: s.role.name, isSystem: s.role.isSystem },
  });

  // token CSRF pré-sessão do login do painel (T051, R15a): par novo a cada chamada, sob as faixas
  router.get("/auth/csrf", { access: { public: true } }, (c) =>
    c.json({ csrfToken: issuePreSessionCsrf(c, ctx) }),
  );

  router.post(
    "/auth/login",
    {
      access: { public: true },
      preSessionCsrf: true,
    },
    async (c) => {
      const body = await readJson(c, loginRequestSchema);
      const { user, csrfToken } = await flows.login(c, body, "panel");
      return c.json({
        user: publicUser(user),
        csrfToken,
        mustChangePassword: user.mustChangePassword,
      });
    },
  );

  router.post("/auth/logout", { access: { authenticated: true }, allowDuringPasswordChange: true }, (c) => {
    flows.logout(c, requireSession(c), "panel");
    return c.body(null, 204);
  });

  router.get("/auth/me", { access: { authenticated: true }, allowDuringPasswordChange: true }, async (c) => {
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
  });

  router.post(
    "/auth/password",
    {
      access: { authenticated: true },
      allowDuringPasswordChange: true,
    },
    async (c) => {
      const session = requireSession(c);
      const body = await readJson(c, changePasswordRequestSchema);
      await flows.changePassword(c, session, body, "panel");
      return c.body(null, 204);
    },
  );
}
