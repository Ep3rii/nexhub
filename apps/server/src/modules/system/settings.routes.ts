import { ipRangesPutSchema, type SecurityParams, securityPatchSchema, sitePatchSchema } from "@nexhub/shared";
import { readJson, requireSession } from "../../core/http/app.ts";
import { CidrList } from "../../core/http/cidr.ts";
import { AppError } from "../../core/http/errors.ts";
import type { CoreContext, Router } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";

/** Nomes legíveis na auditoria, fora do filtro de campos sensíveis ("password", "senha"...). */
const AUDIT_LABELS: Record<keyof SecurityParams, string> = {
  idleMinutes: "inatividadeMinutos",
  maxSessionHours: "duracaoMaximaHoras",
  maxAttempts: "tentativasAteBloqueio",
  lockWindowMinutes: "janelaBloqueioMinutos",
  minPasswordLength: "tamanhoMinimoCaracteres",
};

/**
 * Configurações do sistema no painel (T069a, contracts/api.md "Configurações"): só
 * administradores. Toda alteração é auditada e vale a partir da próxima ação (FR-016a).
 */
/** Versão atual de uma configuração (corpo das fixtures da varredura). */
const versionOf = (ctx: CoreContext, key: "site.name" | "security.params" | "access.ipRanges") =>
  ctx.service<SettingsService>("system").get(key).version;

export function settingsRoutes(r: Router, ctx: CoreContext): void {
  const settings = () => ctx.service<SettingsService>("system");

  r.get("/settings", { access: { adminOnly: true }, fixture: { expect: 200 } }, (c) => {
    const site = settings().get("site.name");
    const security = settings().get("security.params");
    const ipRanges = settings().get("access.ipRanges");
    return c.json({
      site: { name: site.value },
      security: security.value,
      ipRanges: ipRanges.value,
      versions: { site: site.version, security: security.version, ipRanges: ipRanges.version },
      currentIp: c.get("ip"),
    });
  });

  // nome do site (US6, T106): aparece no site público, no título das páginas e no PWA
  r.patch(
    "/settings/site",
    {
      access: { adminOnly: true },
      fixture: {
        body: (fctx: CoreContext) => ({
          name: "Intranet da varredura",
          version: versionOf(fctx, "site.name"),
        }),
        expect: 200,
      },
    },
    async (c) => {
      const session = requireSession(c);
      const { name, version } = await readJson(c, sitePatchSchema);
      const before = settings().get("site.name").value;
      const newVersion = settings().set("site.name", name, {
        expectedVersion: version,
        updatedBy: session.user.id,
      });
      ctx.audit.record({
        userId: session.user.id,
        username: session.user.username,
        action: "system.settings.site",
        resource: "system.settings",
        outcome: "success",
        ip: c.get("ip"),
        summary: { nome: { de: before, para: name } },
      });
      return c.json({ site: { name }, version: newVersion });
    },
  );

  r.patch(
    "/settings/security",
    {
      access: { adminOnly: true },
      fixture: {
        body: (fctx: CoreContext) => ({ idleMinutes: 240, version: versionOf(fctx, "security.params") }),
        expect: 200,
      },
    },
    async (c) => {
      const session = requireSession(c);
      const { version, ...patch } = await readJson(c, securityPatchSchema);
      const current = settings().get("security.params").value;
      const next: SecurityParams = { ...current, ...patch };
      const changed = (Object.keys(patch) as Array<keyof SecurityParams>).filter(
        (k) => current[k] !== next[k],
      );
      const newVersion = settings().set("security.params", next, {
        expectedVersion: version,
        updatedBy: session.user.id,
      });
      ctx.audit.record({
        userId: session.user.id,
        username: session.user.username,
        action: "system.settings.security",
        resource: "system.settings",
        outcome: "success",
        ip: c.get("ip"),
        summary: Object.fromEntries(changed.map((k) => [AUDIT_LABELS[k], { de: current[k], para: next[k] }])),
      });
      return c.json({ security: next, version: newVersion });
    },
  );

  r.put(
    "/settings/ip-ranges",
    {
      access: { adminOnly: true },
      fixture: {
        body: (fctx: CoreContext) => ({
          ranges: [{ cidr: "127.0.0.0/8", description: "Local" }],
          version: versionOf(fctx, "access.ipRanges"),
        }),
        expect: 200,
      },
    },
    async (c) => {
      const session = requireSession(c);
      const { ranges, version } = await readJson(c, ipRangesPutSchema);
      const ip = c.get("ip");
      // FR-010b: nunca salvar uma lista que tira o próprio administrador do painel
      if (!new CidrList(ranges.map((x) => x.cidr)).contains(ip)) {
        throw new AppError("conflict", {
          reason: "self_lockout",
          message: `Essas faixas bloqueariam o seu próprio acesso (${ip}). Inclua o seu endereço.`,
        });
      }
      const newVersion = settings().set("access.ipRanges", ranges, {
        expectedVersion: version,
        updatedBy: session.user.id,
      });
      ctx.audit.record({
        userId: session.user.id,
        username: session.user.username,
        action: "system.settings.ip_ranges",
        resource: "system.settings",
        outcome: "success",
        ip,
        summary: { faixas: ranges.map((x) => x.cidr) },
      });
      return c.json({ ipRanges: ranges, version: newVersion });
    },
  );
}
