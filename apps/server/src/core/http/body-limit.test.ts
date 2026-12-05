import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import { testDocumentsModule } from "../../../test/helpers/test-documents.ts";
import { bootCore } from "../modules/registry.ts";
import type { ServerModule } from "../modules/types.ts";

// T010: opção de rota `bodyLimitBytes` (contracts/api.md, "Limite de corpo").

const MiB = 1024 * 1024;

const bigModule: ServerModule = {
  name: "testbig",
  migrations: [],
  routes(r) {
    const echo = async (c: import("hono").Context) => c.json({ size: (await c.req.text()).length });
    r.post(
      "/testbig/doc",
      { access: { public: true }, ipRestricted: false, bodyLimitBytes: 1.25 * MiB },
      echo,
    );
    r.post("/testbig/padrao", { access: { public: true }, ipRestricted: false }, echo);
  },
};

function payload(bytes: number): string {
  // JSON válido com o tamanho exato em bytes (ASCII)
  return `{"x":"${"a".repeat(bytes - 8)}"}`;
}

async function setup() {
  return createTestApp({ modules: [testDocumentsModule, bigModule] });
}

describe("bodyLimitBytes por rota", () => {
  it("rota com 1,25 MiB aceita 1,2 MiB e recusa 1,3 MiB com 413", async () => {
    const t = await setup();
    const ok = await t.request("POST", "/testbig/doc", { body: JSON.parse(payload(Math.floor(1.2 * MiB))) });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { size: number }).size).toBe(Math.floor(1.2 * MiB));
    const big = await t.request("POST", "/testbig/doc", { body: JSON.parse(payload(Math.floor(1.3 * MiB))) });
    expect(big.status).toBe(413);
    expect(((await big.json()) as { error: { code: string } }).error.code).toBe("payload_too_large");
  });

  it("as demais rotas continuam em 1 MB", async () => {
    const t = await setup();
    const under = await t.request("POST", "/testbig/padrao", { body: JSON.parse(payload(MiB - 100)) });
    expect(under.status).toBe(200);
    const over = await t.request("POST", "/testbig/padrao", {
      body: JSON.parse(payload(Math.floor(1.2 * MiB))),
    });
    expect(over.status).toBe(413);
  });

  it("o boot recusa bodyLimitBytes inválido ou junto com streamingBody", async () => {
    const t = await setup();
    const bad = (opts: Record<string, unknown>): ServerModule => ({
      name: "testruim",
      migrations: [],
      routes(r) {
        r.post("/testruim", { access: { public: true }, ...opts }, (c) => c.body(null, 204));
      },
    });
    for (const opts of [
      { bodyLimitBytes: 0 },
      { bodyLimitBytes: 1.5 },
      { bodyLimitBytes: MiB, streamingBody: true },
    ]) {
      await expect(
        bootCore({
          modules: [...t.core.modules.filter((m) => m.name !== "testbig"), bad(opts)],
          db: t.db,
          config: t.config,
          logger: t.ctx.logger,
        }),
      ).rejects.toThrow(/bodyLimitBytes/);
    }
  });
});
