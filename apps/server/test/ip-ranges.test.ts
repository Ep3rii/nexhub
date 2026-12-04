import { describe, expect, it } from "vitest";
import type { SettingsService } from "../src/modules/service-contracts.ts";
import { createTestApp } from "./helpers/app.ts";

// T059: faixas de IP do login e do painel (FR-010a).

describe("faixas de IP", () => {
  it("fora da faixa: 403 auditado no painel e no login; site público e health respondem", async () => {
    const t = await createTestApp({ remoteAddress: "203.0.113.9" });
    const session = await t.userSession({ role: "admin" });
    expect((await t.request("GET", "/test/whoami", { session })).status).toBe(403);
    expect((await t.request("POST", "/auth/login", { body: { username: "a", password: "b" } })).status).toBe(
      403,
    );
    expect((await t.request("GET", "/public/test")).status).toBe(200);
    expect((await t.request("GET", "/health")).status).toBe(200);
    const denied = t.db
      .get()
      .prepare("SELECT ip, outcome FROM audit_events WHERE action = 'access.ip_denied'")
      .all() as Array<{ ip: string; outcome: string }>;
    expect(denied.length).toBeGreaterThanOrEqual(2);
    expect(denied[0]).toEqual({ ip: "203.0.113.9", outcome: "denied" });
  });

  it("dentro das faixas padrão (rede privada) o painel responde", async () => {
    const t = await createTestApp({ remoteAddress: "192.168.10.20" });
    const session = await t.userSession({ role: "admin" });
    expect((await t.request("GET", "/test/whoami", { session })).status).toBe(200);
  });

  it("a mudança das faixas vale na próxima requisição", async () => {
    const t = await createTestApp({ remoteAddress: "192.168.10.20" });
    const session = await t.userSession({ role: "admin" });
    t.ctx
      .service<SettingsService>("system")
      .set("access.ipRanges", [{ cidr: "10.0.0.0/8", description: "" }]);
    expect((await t.request("GET", "/test/whoami", { session })).status).toBe(403);
  });

  it("atrás de proxy confiável usa o X-Forwarded-For", async () => {
    const t = await createTestApp({
      remoteAddress: "10.9.9.9",
      config: { transport: "proxy", trustedProxies: ["10.9.9.9/32"], publicOrigin: "https://intranet.test" },
    });
    const session = await t.userSession({ role: "admin" });
    const outside = await t.request("GET", "/test/whoami", {
      session,
      headers: { "x-forwarded-for": "198.51.100.7" },
    });
    expect(outside.status).toBe(403);
    const inside = await t.request("GET", "/test/whoami", {
      session,
      headers: { "x-forwarded-for": "192.168.1.5" },
    });
    expect(inside.status).toBe(200);
  });

  it("ignora X-Forwarded-For vindo de fora de NEXHUB_TRUSTED_PROXIES", async () => {
    const t = await createTestApp({
      remoteAddress: "203.0.113.50",
      config: { transport: "proxy", trustedProxies: ["10.9.9.9/32"], publicOrigin: "https://intranet.test" },
    });
    const session = await t.userSession({ role: "admin" });
    const res = await t.request("GET", "/test/whoami", {
      session,
      headers: { "x-forwarded-for": "192.168.1.5" },
    });
    expect(res.status).toBe(403);
  });
});
