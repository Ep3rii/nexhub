import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import { testDocumentsModule } from "../../../test/helpers/test-documents.ts";
import { bootCore } from "../modules/registry.ts";
import type { ServerModule } from "../modules/types.ts";
import { requireSession } from "./app.ts";

// T012: opção de rota `sessionChannels` (contracts/api.md, "Canal da sessão").

const channelsModule: ServerModule = {
  name: "testcanal",
  migrations: [],
  routes(r) {
    const who = (c: import("hono").Context<import("../modules/types.ts").AppEnv>) => {
      const s = c.get("session");
      return c.json({ channel: s?.channel ?? null, userId: s?.user.id ?? null });
    };
    r.get("/testcanal/publica", { access: { public: true }, ipRestricted: false }, who);
    r.get("/testcanal/painel", { access: { authenticated: true } }, who);
    r.get(
      "/testcanal/publica-painel",
      { access: { public: true }, sessionChannels: ["panel"], ipRestricted: false },
      who,
    );
    r.get(
      "/testcanal/so-site",
      { access: { authenticated: true }, sessionChannels: ["site"], ipRestricted: false },
      who,
    );
    r.post(
      "/testcanal/ambos",
      { access: { authenticated: true }, sessionChannels: ["panel", "site"], ipRestricted: false },
      (c) => c.json({ channel: requireSession(c).channel }),
    );
  },
};

async function setup() {
  return createTestApp({ modules: [testDocumentsModule, channelsModule] });
}

type Who = { channel: string | null; userId: number | null };

describe("sessionChannels", () => {
  it("sessão site em rota padrão → tratada como ausente (401), sem apagar o cookie", async () => {
    const t = await setup();
    const site = await t.userSession({ role: "admin", channel: "site" });
    const res = await t.request("GET", "/testcanal/painel", { session: site });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
    // rotas da 001 também ficam no padrão ["panel"]
    expect((await t.request("GET", "/auth/me", { session: site })).status).toBe(401);
    expect((await t.request("GET", "/test/whoami", { session: site })).status).toBe(401);
    // a sessão continua válida no canal dela
    expect((await t.request("GET", "/testcanal/so-site", { session: site })).status).toBe(200);
  });

  it("sessão site em rota { public: true } → aceita", async () => {
    const t = await setup();
    const site = await t.userSession({ role: [], channel: "site" });
    const res = await t.request("GET", "/testcanal/publica", { session: site });
    expect(res.status).toBe(200);
    expect((await res.json()) as Who).toEqual({ channel: "site", userId: site.user.id });
  });

  it("rota pública que restringe o canal vê a sessão de outro canal como ausente", async () => {
    const t = await setup();
    const site = await t.userSession({ role: [], channel: "site" });
    const res = await t.request("GET", "/testcanal/publica-painel", { session: site });
    expect(res.status).toBe(200);
    expect((await res.json()) as Who).toEqual({ channel: null, userId: null });
    const panel = await t.userSession({ role: [] });
    const ok = await t.request("GET", "/testcanal/publica-painel", { session: panel });
    expect((await ok.json()) as Who).toEqual({ channel: "panel", userId: panel.user.id });
  });

  it('rota ["site"] recusa sessão panel com 401', async () => {
    const t = await setup();
    const panel = await t.userSession({ role: "admin" });
    expect((await t.request("GET", "/testcanal/so-site", { session: panel })).status).toBe(401);
    const site = await t.userSession({ role: [], channel: "site" });
    const ok = await t.request("GET", "/testcanal/so-site", { session: site });
    expect((await ok.json()) as Who).toEqual({ channel: "site", userId: site.user.id });
  });

  it("sessão panel vale nas duas superfícies", async () => {
    const t = await setup();
    const panel = await t.userSession({ role: [] });
    const pub = await t.request("GET", "/testcanal/publica", { session: panel });
    expect((await pub.json()) as Who).toEqual({ channel: "panel", userId: panel.user.id });
    expect((await t.request("GET", "/testcanal/painel", { session: panel })).status).toBe(200);
    const both = await t.request("POST", "/testcanal/ambos", { session: panel });
    expect(both.status).toBe(200);
    const site = await t.userSession({ role: [], channel: "site" });
    const both2 = await t.request("POST", "/testcanal/ambos", { session: site });
    expect((await both2.json()) as { channel: string }).toEqual({ channel: "site" });
  });

  it("sem sessão: 401 nas rotas que a exigem, null nas públicas", async () => {
    const t = await setup();
    expect((await t.request("GET", "/testcanal/so-site")).status).toBe(401);
    const pub = await t.request("GET", "/testcanal/publica");
    expect((await pub.json()) as Who).toEqual({ channel: null, userId: null });
  });

  it("o boot recusa sessionChannels vazio ou com canal desconhecido", async () => {
    const t = await setup();
    for (const sessionChannels of [[], ["outro"]]) {
      const bad: ServerModule = {
        name: "testruim",
        migrations: [],
        routes(r) {
          r.get("/testruim", { access: { authenticated: true }, sessionChannels } as never, (c) =>
            c.body(null, 204),
          );
        },
      };
      await expect(
        bootCore({
          modules: [...t.core.modules.filter((m) => m.name !== "testcanal"), bad],
          db: t.db,
          config: t.config,
          logger: t.ctx.logger,
        }),
      ).rejects.toThrow(/sessionChannels/);
    }
  });
});
