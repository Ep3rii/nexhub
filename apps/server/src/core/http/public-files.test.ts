import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp, type TestSession } from "../../../test/helpers/app.ts";
import {
  type PublicFilesCall,
  publicFilesTestModule,
  TEST_FILES_DIR,
  TEST_FILES_MOUNT,
  TEST_GEN_MOUNT,
} from "../../../test/helpers/public-files-module.ts";
import { testDocumentsModule } from "../../../test/helpers/test-documents.ts";
import { bootCore } from "../modules/registry.ts";
import type { ServerModule } from "../modules/types.ts";

// T008: extensão `publicFiles` (contracts/api.md, "Arquivos públicos fora de `/api`").

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

async function setup(remoteAddress?: string) {
  const calls: PublicFilesCall[] = [];
  const t = await createTestApp({
    modules: [testDocumentsModule, publicFilesTestModule(calls)],
    ...(remoteAddress ? { remoteAddress } : {}),
  });
  const dir = join(t.config.dataDir, TEST_FILES_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pub-a.png"), PNG);
  writeFileSync(join(dir, "priv-a.txt"), "segredo");
  writeFileSync(join(dir, "nada.txt"), "sem acesso");
  writeFileSync(join(dir, "async-pub.png"), PNG);
  writeFileSync(join(dir, "async-nada.png"), PNG);
  return { t, calls, dir };
}

function get(t: TestApp, path: string, session?: TestSession, method = "GET") {
  const headers = new Headers();
  if (session) headers.set("cookie", `nexhub_session=${session.token}`);
  return Promise.resolve(t.app.request(`http://127.0.0.1:8020${path}`, { method, headers }));
}

const DIR_CSP = "default-src 'none'; frame-ancestors 'none'; sandbox";
const GEN_CSP = "default-src 'none'; frame-ancestors 'none'";

function expectCommon(res: Response, csp: string) {
  expect(res.headers.get("content-security-policy")).toBe(csp);
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  expect(res.headers.get("referrer-policy")).toBe("same-origin");
}

describe("publicFiles — variante dir", () => {
  it("serve arquivo público com cabeçalhos exatos, sem os do secureHeaders global", async () => {
    const { t } = await setup();
    const res = await get(t, `${TEST_FILES_MOUNT}/pub-a.png`);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expectCommon(res, DIR_CSP);
    expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-disposition")).toBe("inline");
    expect(res.headers.get("vary")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    // nada do conjunto global (que trocaria a CSP pela do painel)
    expect(res.headers.get("cross-origin-opener-policy")).toBeNull();
  });

  it("restrito: exige sessão; no-store + Vary: Cookie; sem sessão → 404 sem corpo útil", async () => {
    const { t } = await setup();
    const anon = await get(t, `${TEST_FILES_MOUNT}/priv-a.txt`);
    expect(anon.status).toBe(404);
    expect(await anon.text()).toBe("");
    expectCommon(anon, DIR_CSP);
    expect(anon.headers.get("cache-control")).toBe("no-store");

    const s = await t.userSession({ role: [] });
    const res = await get(t, `${TEST_FILES_MOUNT}/priv-a.txt`, s);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("segredo");
    expectCommon(res, DIR_CSP);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("vary")).toBe("Cookie");
    // a rota só lê a sessão: não renova nem grava cookie
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("cookie inválido vale como sem sessão", async () => {
    const { t, calls } = await setup();
    const fake = { token: "x".repeat(43) } as TestSession;
    const res = await get(t, `${TEST_FILES_MOUNT}/priv-a.txt`, fake);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("");
    expect(calls).toEqual([{ kind: "dir", name: "priv-a.txt", session: null }]);
  });

  it("lookup recebe a sessão resolvida, com canal e troca de senha pendente", async () => {
    const { t, calls } = await setup();
    const panel = await t.userSession({ role: [] });
    const site = await t.userSession({ role: [], channel: "site" });
    const pending = await t.userSession({ role: [], channel: "site", mustChangePassword: true });
    await get(t, `${TEST_FILES_MOUNT}/priv-a.txt`, panel);
    await get(t, `${TEST_FILES_MOUNT}/priv-a.txt`, site);
    const blocked = await get(t, `${TEST_FILES_MOUNT}/priv-a.txt`, pending);
    expect(blocked.status).toBe(404);
    await get(t, `${TEST_FILES_MOUNT}/priv-a.txt`);
    expect(calls.map((c) => c.session?.channel ?? null)).toEqual(["panel", "site", "site", null]);
    expect(calls[0]?.session?.user.id).toBe(panel.user.id);
    expect(calls[2]?.session?.user.mustChangePassword).toBe(true);
    expect(calls.every((c) => c.name === "priv-a.txt" && c.kind === "dir")).toBe(true);
  });

  it("lookup null → 404, igual ao de arquivo inexistente", async () => {
    const { t } = await setup();
    const denied = await get(t, `${TEST_FILES_MOUNT}/nada.txt`);
    const missing = await get(t, `${TEST_FILES_MOUNT}/pub-nao-existe.png`);
    for (const res of [denied, missing]) {
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
      expectCommon(res, DIR_CSP);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("lookup assíncrono (Promise): o núcleo espera a decisão do módulo", async () => {
    const { t } = await setup();
    const ok = await get(t, `${TEST_FILES_MOUNT}/async-pub.png`);
    expect(ok.status).toBe(200);
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(PNG);
    expectCommon(ok, DIR_CSP);
    expect(ok.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    const denied = await get(t, `${TEST_FILES_MOUNT}/async-nada.png`);
    expect(denied.status).toBe(404);
    expect(await denied.text()).toBe("");
  });

  it("nome fora do namePattern → 404 sem consultar o módulo", async () => {
    const { t, calls } = await setup();
    for (const path of [
      `${TEST_FILES_MOUNT}/pub-a.PNG`,
      `${TEST_FILES_MOUNT}/pub-a.png.bak`,
      `${TEST_FILES_MOUNT}/..%2Fsegredo.txt`,
      `${TEST_FILES_MOUNT}/%2e%2e%2fpub.txt`,
      `${TEST_FILES_MOUNT}/sub/pub-a.png`,
      `${TEST_FILES_MOUNT}/`,
    ]) {
      const res = await get(t, path);
      expect(res.status, path).toBe(404);
    }
    expect(calls).toEqual([]);
  });

  it("só arquivo regular dentro de dir: pasta com nome válido → 404", async () => {
    const { t, dir } = await setup();
    mkdirSync(join(dir, "pub-pasta.png"));
    expect((await get(t, `${TEST_FILES_MOUNT}/pub-pasta.png`)).status).toBe(404);
  });

  it("não segue links simbólicos", async (ctx) => {
    const { t, dir } = await setup();
    const outside = join(t.config.dataDir, "fora.txt");
    writeFileSync(outside, "fora da pasta");
    try {
      symlinkSync(outside, join(dir, "pub-link.txt"), "file");
    } catch {
      ctx.skip(); // Windows sem privilégio para criar links
      return;
    }
    expect((await get(t, `${TEST_FILES_MOUNT}/pub-link.txt`)).status).toBe(404);
  });

  it("não segue junções de pasta (Windows) nem links de pasta", async () => {
    const { t, dir } = await setup();
    const outside = join(t.config.dataDir, "fora-pasta");
    mkdirSync(outside);
    writeFileSync(join(outside, "x.txt"), "fora");
    symlinkSync(outside, join(dir, "pub-juncao.txt"), "junction");
    expect((await get(t, `${TEST_FILES_MOUNT}/pub-juncao.txt`)).status).toBe(404);
  });

  it("HEAD responde como GET, sem corpo", async () => {
    const { t } = await setup();
    const res = await get(t, `${TEST_FILES_MOUNT}/pub-a.png`, undefined, "HEAD");
    expect(res.status).toBe(200);
    expectCommon(res, DIR_CSP);
  });
});

describe("publicFiles — variante generated", () => {
  it("público: Cache-Control public imutável e CSP própria", async () => {
    const { t, calls } = await setup();
    const res = await get(t, `${TEST_GEN_MOUNT}/pub-tema.css`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(".x{color:red}/*pub-tema.css*/");
    expectCommon(res, GEN_CSP);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(res.headers.get("vary")).toBeNull();
    expect(calls).toEqual([{ kind: "generated", name: "pub-tema.css", session: null }]);
  });

  it("restrito: no-store + Vary: Cookie; sem acesso → 404", async () => {
    const { t } = await setup();
    expect((await get(t, `${TEST_GEN_MOUNT}/priv-pagina.css`)).status).toBe(404);
    const s = await t.userSession({ role: [], channel: "site" });
    const res = await get(t, `${TEST_GEN_MOUNT}/priv-pagina.css`, s);
    expect(res.status).toBe(200);
    expectCommon(res, GEN_CSP);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("vary")).toBe("Cookie");
    const bad = await get(t, `${TEST_GEN_MOUNT}/priv-pagina.txt`, s);
    expect(bad.status).toBe(404);
    expect(await bad.text()).toBe("");
  });
});

describe("publicFiles — regras do núcleo", () => {
  it("503 durante a manutenção, ainda com os cabeçalhos próprios", async () => {
    const { t } = await setup();
    t.ctx.maintenance.enter("teste");
    const res = await get(t, `${TEST_FILES_MOUNT}/pub-a.png`);
    expect(res.status).toBe(503);
    expectCommon(res, DIR_CSP);
    expect(res.headers.get("cache-control")).toBe("no-store");
    t.ctx.maintenance.leave();
    expect((await get(t, `${TEST_FILES_MOUNT}/pub-a.png`)).status).toBe(200);
  });

  it("sem faixas de IP: responde fora das faixas do painel", async () => {
    // fora das faixas padrão (redes privadas)
    const { t } = await setup("203.0.113.9");
    const panel = await t.userSession({ role: "admin" });
    expect((await t.request("GET", "/test/whoami", { session: panel })).status).toBe(403);
    expect((await get(t, `${TEST_FILES_MOUNT}/pub-a.png`)).status).toBe(200);
    expect((await get(t, `${TEST_GEN_MOUNT}/pub-a.css`)).status).toBe(200);
  });

  it("o resto do espaço do mount é 404 com os cabeçalhos próprios (outros métodos, subpastas)", async () => {
    const { t, calls } = await setup();
    for (const [method, path] of [
      ["POST", `${TEST_FILES_MOUNT}/pub-a.png`],
      ["PUT", `${TEST_GEN_MOUNT}/pub-tema.css`],
      ["DELETE", `${TEST_FILES_MOUNT}/pub-a.png`],
      ["GET", `${TEST_FILES_MOUNT}/sub/pub-a.png`],
      ["GET", `${TEST_GEN_MOUNT}/`],
    ] as const) {
      const res = await get(t, path, undefined, method);
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(await res.text()).toBe("");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
    expect(calls).toEqual([]);
  });

  it("HSTS do conjunto global também nos mount quando a instalação é HTTPS", async () => {
    const plain = (await setup()).t;
    expect(
      (await get(plain, `${TEST_FILES_MOUNT}/pub-a.png`)).headers.get("strict-transport-security"),
    ).toBeNull();
    const t = await createTestApp({
      modules: [testDocumentsModule, publicFilesTestModule()],
      config: { secure: true },
    });
    const dir = join(t.config.dataDir, TEST_FILES_DIR);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pub-a.png"), PNG);
    const res = await get(t, `${TEST_FILES_MOUNT}/pub-a.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get("strict-transport-security")).toBe("max-age=31536000; includeSubDomains");
    expectCommon(res, DIR_CSP);
  });

  it("as demais rotas continuam com o secureHeaders global", async () => {
    const { t } = await setup();
    const res = await t.request("GET", "/public/test");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    // caminho que só começa com o texto do mount não é um mount
    const near = await get(t, `${TEST_FILES_MOUNT}x/pub-a.png`);
    expect(near.headers.get("cross-origin-opener-policy")).toBe("same-origin");
  });

  it("o boot recusa mount inválido, dentro de /api, repetido ou com dir fora de data/", async () => {
    const t = await setup();
    const base = (pf: ServerModule["publicFiles"]): ServerModule => ({
      name: "ruim",
      migrations: [],
      publicFiles: pf,
    });
    const gen = (mount: string) => ({
      mount,
      namePattern: /^a$/,
      kind: "generated" as const,
      produce: () => null,
    });
    const cases: ServerModule[] = [
      base([gen("/api/v1/x")]),
      base([gen("sem-barra")]),
      base([gen("/x/../y")]),
      base([gen("/")]),
      base([gen("/dup"), gen("/dup")]),
      base([{ mount: "/d", namePattern: /^a$/, kind: "dir", dir: "../fora", lookup: () => null }]),
      base([{ mount: "/d", namePattern: /^a$/, kind: "dir", dir: "/abs", lookup: () => null }]),
    ];
    for (const extra of cases) {
      await expect(
        bootCore({
          modules: [...t.t.core.modules, extra],
          db: t.t.db,
          config: t.t.config,
          logger: t.t.ctx.logger,
        }),
      ).rejects.toThrow(/publicFiles/);
    }
    // controle: um mount válido (também na forma de função do contexto) sobe
    const ok = await bootCore({
      modules: [
        ...t.t.core.modules,
        base((ctx) => [{ ...gen("/ok-gen"), produce: () => (ctx ? null : null) }]),
      ],
      db: t.t.db,
      config: t.t.config,
      logger: t.t.ctx.logger,
    });
    expect(ok.publicFiles.map((p) => [p.module, p.mount])).toContainEqual(["ruim", "/ok-gen"]);
  });

  it("o núcleo não conhece nenhum módulo (sem caminhos de produto no código do núcleo)", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const core = join(here, "..");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) files.push(p);
      }
    };
    walk(core);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/\/media\/site|\/site-css|uploads\/site/);
    }
  });
});
