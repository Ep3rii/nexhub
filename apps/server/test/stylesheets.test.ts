import { createHash } from "node:crypto";
import { generateNodeCss, generateThemeCss } from "@nexhub/shared/site/style/generate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger, type Logger, silentLogger } from "../src/core/log/index.ts";
import { createSiteContent } from "../src/modules/site/content.ts";
import { createTestApp, type TestApp, type TestSession } from "./helpers/app.ts";

/**
 * T040: folhas de estilo geradas em `/site-css/*` (contracts/api.md, "GET /site-css/…";
 * contracts/blocks.md, "Geração das folhas de estilo"; research R4 e R5; quickstart 38 e 39).
 * Escrito antes de `stylesheets.ts` (T041), que é registrado como `publicFiles` `generated` do
 * módulo `site`. Contrato conferido aqui, só pelo HTTP e pelo banco:
 *
 * - nome `<escopo>-<id da versão>-<hash>.css`, com `id` = `site_page_versions.id` (`page`) ou
 *   `site_global_versions.id` da chave (`header`, `footer`, `theme`) e `hash` = 16 primeiros hex
 *   do SHA-256 da folha gerada (da versão lida para exibição: migrada, revalidada, sem os nós e
 *   valores inválidos);
 * - acesso da folha `page` pela página **atual**; tema, cabeçalho e rodapé públicos;
 * - cabeçalhos fixos do `mount` e saída determinística.
 */

const MOUNT = "/site-css";
const NAME_RE = /^(page|header|footer|theme)-[0-9]{1,12}-[0-9a-f]{16}\.css$/;
const CSP = "default-src 'none'; frame-ancestors 'none'";
const PUBLIC_CACHE = "public, max-age=31536000, immutable";
const AT = "2026-12-02T12:00:00.000Z";

type Scope = "page" | "header" | "footer" | "theme";
type GlobalKey = Exclude<Scope, "page">;

// ------------------------------------------------------------------ log capturado

/**
 * O app de teste usa o `silentLogger`; aqui ele é redirecionado para um logger que guarda as
 * linhas, para conferir o aviso de descarte (research R5). Precisa valer antes do boot, porque
 * os módulos guardam os `child` criados nele.
 */
let lines: string[] = [];

function captureLogs(): void {
  lines = [];
  const rec = createLogger({ level: "debug", stdout: false, sink: (l) => lines.push(l) });
  for (const k of ["debug", "info", "warn", "error"] as const) {
    vi.spyOn(silentLogger, k).mockImplementation((m, d) => rec[k](m, d));
  }
  vi.spyOn(silentLogger, "child").mockImplementation((b) => rec.child(b));
}

/** Logger que descarta tudo, independente do `silentLogger` redirecionado. */
const quiet: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child: () => quiet,
};

beforeEach(captureLogs);
afterEach(() => {
  vi.restoreAllMocks();
});

// ------------------------------------------------------------------ documentos

const text = (s: string) => ({ v: 1, blocks: [{ t: "p", c: [{ t: "text", text: s }] }] });

/** Página com um texto estilizado (folha não vazia). */
function styledDoc(hex = "#12ab34") {
  return {
    format: 1,
    scope: "page",
    types: { Text: 1 },
    nodes: [
      {
        id: "txtcss1a2b3c",
        type: "Text",
        props: { content: text("Texto da página") },
        style: { bg: { color: { hex } }, padding: { y: "4" } },
      },
    ],
  };
}

/** Segredo do conteúdo: nunca pode aparecer no log nem na folha. */
const SECRET_TEXT = "Texto-confidencial-da-pagina";

/**
 * Versão maliciosa gravada direto no banco (quickstart 38): cor com injeção, canto `x` e um id
 * inválido. O valor válido (`padding.y`) continua.
 */
function maliciousDoc() {
  return {
    format: 1,
    scope: "page",
    types: { Text: 1 },
    nodes: [
      {
        id: "txtbad1a2b3c",
        type: "Text",
        props: { content: text(SECRET_TEXT) },
        style: {
          bg: { color: { hex: "#000;}body{background:url(//evil)}" } },
          radius: "x",
          padding: { y: "4" },
        },
      },
      {
        id: "a b",
        type: "Text",
        props: { content: text(SECRET_TEXT) },
        style: { padding: { y: "8" } },
      },
    ],
  };
}

// ------------------------------------------------------------------ banco

interface InsertedPage {
  pageId: number;
  versionId: number;
  doc: unknown;
}

/** Página publicada gravada direto no banco (versão 1 ao vivo). */
function insertPublishedPage(
  t: TestApp,
  o: { slug: string; doc: unknown; loginOnly?: boolean; raw?: string },
): InsertedPage {
  const c = t.db.get();
  const doc = o.raw ?? JSON.stringify(o.doc);
  const lo = o.loginOnly ? 1 : 0;
  const pageId = Number(
    c
      .prepare(
        `INSERT INTO site_pages (slug, draft_title, draft_login_only, draft_doc, draft_rev, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(o.slug, `Página ${o.slug}`, lo, doc, AT, AT).lastInsertRowid,
  );
  const versionId = Number(
    c
      .prepare(
        `INSERT INTO site_page_versions (page_id, number, title, login_only, doc, rev, created_at)
         VALUES (?, 1, ?, ?, ?, 1, ?)`,
      )
      .run(pageId, `Página ${o.slug}`, lo, doc, AT).lastInsertRowid,
  );
  c.prepare(
    `UPDATE site_pages SET live_version_id = ?, live_rev = 1, first_published_at = ?, published_at = ?
     WHERE id = ?`,
  ).run(versionId, AT, AT, pageId);
  return { pageId, versionId, doc: o.doc };
}

function unpublish(t: TestApp, pageId: number): void {
  t.db.get().prepare("UPDATE site_pages SET live_version_id = NULL WHERE id = ?").run(pageId);
}

function deletePage(t: TestApp, pageId: number): void {
  const c = t.db.get();
  c.prepare("UPDATE site_pages SET live_version_id = NULL WHERE id = ?").run(pageId);
  c.prepare("DELETE FROM site_refs WHERE source_kind = 'page' AND source_id = ?").run(pageId);
  c.prepare("DELETE FROM site_pages WHERE id = ?").run(pageId);
}

/** Versão publicada de um global da semente. */
function liveGlobal(t: TestApp, key: GlobalKey): { id: number; doc: string } {
  const row = t.db
    .get()
    .prepare(
      `SELECT v.id AS id, v.doc AS doc FROM site_globals g
       JOIN site_global_versions v ON v.id = g.live_version_id WHERE g.key = ?`,
    )
    .get(key) as { id: number; doc: string } | undefined;
  if (!row) throw new Error(`global ${key} sem versão publicada (semente)`);
  return row;
}

// ------------------------------------------------------------------ nomes esperados

const sha16 = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Folha esperada: o documento lido para exibição passado ao gerador do `shared`. */
async function expectedCss(scope: Scope, id: number, raw: string): Promise<string> {
  if (scope === "theme") return generateThemeCss(JSON.parse(raw));
  const content = createSiteContent({ log: quiet });
  const shown = await content.readForDisplay(raw, { kind: scope, id });
  return generateNodeCss(shown, scope);
}

async function sheetName(scope: Scope, id: number, raw: string): Promise<string> {
  return `${scope}-${id}-${sha16(await expectedCss(scope, id, raw))}.css`;
}

/** Mesmo nome com o hash trocado (último dígito). */
function wrongHash(name: string): string {
  return name.replace(/([0-9a-f])\.css$/, (_m, d: string) => `${d === "0" ? "1" : "0"}.css`);
}

// ------------------------------------------------------------------ HTTP

function get(t: TestApp, name: string, session?: TestSession): Promise<Response> {
  const headers = new Headers();
  if (session) headers.set("cookie", `nexhub_session=${session.token}`);
  return Promise.resolve(t.app.request(`http://127.0.0.1:8020${MOUNT}/${name}`, { headers }));
}

/** Cabeçalhos de segurança exatos, presentes em toda resposta do `mount` (inclusive `404`). */
function expectSecurityHeaders(res: Response): void {
  expect(res.headers.get("content-security-policy")).toBe(CSP);
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  expect(res.headers.get("referrer-policy")).toBe("same-origin");
  // nada do conjunto global do painel
  expect(res.headers.get("cross-origin-opener-policy")).toBeNull();
  expect(res.headers.get("set-cookie")).toBeNull();
}

async function expectPublic(res: Response, name: string): Promise<string> {
  expect(res.status, name).toBe(200);
  expectSecurityHeaders(res);
  expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
  expect(res.headers.get("cache-control")).toBe(PUBLIC_CACHE);
  expect(res.headers.get("vary")).toBeNull();
  const body = await res.text();
  // o hash do nome é o do conteúdo servido
  expect(sha16(body)).toBe(name.slice(-20, -4));
  return body;
}

async function expectRestricted(res: Response, name: string): Promise<string> {
  expect(res.status, name).toBe(200);
  expectSecurityHeaders(res);
  expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("vary")).toBe("Cookie");
  const body = await res.text();
  expect(sha16(body)).toBe(name.slice(-20, -4));
  return body;
}

async function expectNotFound(res: Response, label: string): Promise<void> {
  expect(res.status, label).toBe(404);
  expectSecurityHeaders(res);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.text()).toBe("");
}

interface Sessions {
  panel: TestSession;
  site: TestSession;
  admin: TestSession;
  mustChangePanel: TestSession;
  mustChangeSite: TestSession;
}

async function sessions(t: TestApp): Promise<Sessions> {
  return {
    panel: await t.userSession({ role: [] }),
    site: await t.userSession({ role: [], channel: "site" }),
    admin: await t.userSession({ role: "admin" }),
    mustChangePanel: await t.userSession({ role: [], mustChangePassword: true }),
    mustChangeSite: await t.userSession({ role: [], mustChangePassword: true, channel: "site" }),
  };
}

// ------------------------------------------------------------------ testes

describe("/site-css: nome da folha", () => {
  it("o módulo site registra o mount gerado com o padrão do contrato", async () => {
    const t = await createTestApp();
    const m = t.core.publicFiles.find((p) => p.mount === MOUNT);
    expect(m, "publicFiles /site-css do módulo site").toBeDefined();
    if (!m) return;
    expect(m.module).toBe("site");
    expect(m.kind).toBe("generated");
    const pattern = new RegExp(m.namePattern.source, m.namePattern.flags.replace(/[gy]/g, ""));
    const hex = "0123456789abcdef";
    const samples = [
      `page-1-${hex}.css`,
      `header-12-${hex}.css`,
      `footer-999999999999-${hex}.css`,
      `theme-7-${hex}.css`,
      `page-0123456789012-${hex}.css`, // 13 dígitos
      `page--1-${hex}.css`,
      `page-1-${hex.toUpperCase()}.css`,
      `page-1-${hex.slice(1)}.css`, // 15 hex
      `page-1-${hex}0.css`, // 17 hex
      `nav-1-${hex}.css`,
      `section-1-${hex}.css`,
      `Page-1-${hex}.css`,
      `page-1-${hex}.css.map`,
      `page-1-${hex}.txt`,
      `page-1-${hex}.CSS`,
      `page-a-${hex}.css`,
      `x/page-1-${hex}.css`,
      `page-1-${hex}.css\n`,
      `page-1-${"g".repeat(16)}.css`,
      `page-1.css`,
    ];
    for (const s of samples) expect(pattern.test(s), s).toBe(NAME_RE.test(s));
  });

  it("nome fora do padrão → 404 sem chegar a gerar, com os cabeçalhos do mount", async () => {
    const t = await createTestApp();
    const header = liveGlobal(t, "header");
    const good = await sheetName("header", header.id, header.doc);
    expect(good).toMatch(NAME_RE);
    const bad = [
      good.toUpperCase(),
      good.replace(/\.css$/, ".CSS"),
      good.replace(/^header-/, "nav-"),
      good.replace(/^header-/, "header--"),
      `${good}.map`,
      good.replace(/-([0-9a-f]{16})\.css$/, "-$1a.css"),
      good.replace(/-[0-9a-f]{16}\.css$/, "-0123456789abcde.css"),
      `header-0123456789012-0123456789abcdef.css`,
    ];
    for (const name of bad) await expectNotFound(await get(t, encodeURIComponent(name)), name);
  });
});

describe("/site-css: tema, cabeçalho e rodapé (públicos)", () => {
  for (const key of ["theme", "header", "footer"] as const) {
    it(`${key}: 200 público, imutável, hash do conteúdo e bytes idênticos`, async () => {
      const t = await createTestApp();
      const s = await sessions(t);
      const v = liveGlobal(t, key);
      const name = await sheetName(key, v.id, v.doc);
      expect(name).toMatch(NAME_RE);

      const first = await expectPublic(await get(t, name), name);
      const second = await expectPublic(await get(t, name), name);
      expect(second).toBe(first);
      expect(first).toBe(await expectedCss(key, v.id, v.doc));
      if (key === "theme") expect(first.startsWith(".nx-site{")).toBe(true);
      // com sessão continua a mesma folha pública
      expect(await expectPublic(await get(t, name, s.site), name)).toBe(first);
      expect(await expectPublic(await get(t, name, s.panel), name)).toBe(first);

      await expectNotFound(await get(t, wrongHash(name)), `${key} com hash errado`);
    });
  }

  it("o id precisa ser da versão da própria chave; versão inexistente → 404", async () => {
    const t = await createTestApp();
    const theme = liveGlobal(t, "theme");
    const header = liveGlobal(t, "header");
    const footer = liveGlobal(t, "footer");
    // mesmo conteúdo, escopo trocado: o id não é de uma versão de `header`/`footer`
    const themeCss = await expectedCss("theme", theme.id, theme.doc);
    await expectNotFound(await get(t, `header-${theme.id}-${sha16(themeCss)}.css`), "tema como header");
    const headerCss = await expectedCss("header", header.id, header.doc);
    await expectNotFound(await get(t, `footer-${header.id}-${sha16(headerCss)}.css`), "header como footer");
    await expectNotFound(await get(t, `theme-${footer.id}-${sha16(themeCss)}.css`), "footer como tema");
    // id de versão de global usado como versão de página
    await expectNotFound(await get(t, `page-${header.id}-${sha16(headerCss)}.css`), "global como página");
    // versão inexistente
    await expectNotFound(await get(t, `theme-999999-${sha16(themeCss)}.css`), "versão inexistente");
  });
});

describe("/site-css: folha de página", () => {
  it("pública: 200 imutável para todos, hash do conteúdo e bytes idênticos (quickstart 39)", async () => {
    const t = await createTestApp();
    const s = await sessions(t);
    const p = insertPublishedPage(t, { slug: "servicos", doc: styledDoc() });
    const raw = JSON.stringify(p.doc);
    const name = await sheetName("page", p.versionId, raw);
    expect(name).toMatch(NAME_RE);

    const first = await expectPublic(await get(t, name), name);
    expect(first).toContain(".nx-s-page .nx-n-txtcss1a2b3c{");
    expect(first).toContain("#12ab34");
    expect(first).toBe(await expectedCss("page", p.versionId, raw));
    const second = await expectPublic(await get(t, name), name);
    expect(second).toBe(first);
    for (const who of [s.panel, s.site, s.admin]) {
      expect(await expectPublic(await get(t, name, who), name)).toBe(first);
    }
  });

  it("outra versão (outra cor) tem outro endereço; hash errado → 404", async () => {
    const t = await createTestApp();
    const a = insertPublishedPage(t, { slug: "pagina-a", doc: styledDoc("#12ab34") });
    const b = insertPublishedPage(t, { slug: "pagina-b", doc: styledDoc("#3a3fb8") });
    const nameA = await sheetName("page", a.versionId, JSON.stringify(a.doc));
    const nameB = await sheetName("page", b.versionId, JSON.stringify(b.doc));
    expect(nameA.slice(-20)).not.toBe(nameB.slice(-20));
    await expectPublic(await get(t, nameA), nameA);
    await expectPublic(await get(t, nameB), nameB);
    await expectNotFound(await get(t, wrongHash(nameA)), "hash alterado");
    // o hash de uma versão não vale para a outra
    await expectNotFound(await get(t, `page-${a.versionId}-${nameB.slice(-20)}`), "hash de outra versão");
  });

  it("restrita: 404 anônimo e com troca pendente; 200 no-store com sessão site e panel", async () => {
    const t = await createTestApp();
    const s = await sessions(t);
    const p = insertPublishedPage(t, { slug: "rh", doc: styledDoc(), loginOnly: true });
    const name = await sheetName("page", p.versionId, JSON.stringify(p.doc));

    await expectNotFound(await get(t, name), "anônimo");
    await expectNotFound(await get(t, name, s.mustChangePanel), "troca pendente (panel)");
    await expectNotFound(await get(t, name, s.mustChangeSite), "troca pendente (site)");
    // cookie com token inexistente vale como anônimo
    await expectNotFound(await get(t, name, { ...s.site, token: "x".repeat(43) }), "token desconhecido");

    const viaSite = await expectRestricted(await get(t, name, s.site), name);
    const viaPanel = await expectRestricted(await get(t, name, s.panel), name);
    expect(viaPanel).toBe(viaSite);
    expect(viaSite).toBe(await expectedCss("page", p.versionId, JSON.stringify(p.doc)));
    await expectRestricted(await get(t, name, s.admin), name);

    // hash errado continua 404 mesmo com sessão
    await expectNotFound(await get(t, wrongHash(name), s.site), "hash errado com sessão");
  });

  it("o acesso segue a página atual: a versão nova publicada como restrita exige sessão", async () => {
    const t = await createTestApp();
    const p = insertPublishedPage(t, { slug: "comunicados", doc: styledDoc() });
    const raw = JSON.stringify(p.doc);
    const name = await sheetName("page", p.versionId, raw);
    await expectPublic(await get(t, name), name);

    // nova versão publicada "somente com login": a folha da versão nova exige sessão
    const c = t.db.get();
    const v2 = Number(
      c
        .prepare(
          `INSERT INTO site_page_versions (page_id, number, title, login_only, doc, rev, created_at)
           VALUES (?, 2, 'Comunicados', 1, ?, 2, ?)`,
        )
        .run(p.pageId, raw, AT).lastInsertRowid,
    );
    c.prepare(
      "UPDATE site_pages SET live_version_id = ?, live_rev = 2, draft_rev = 2, draft_login_only = 1 WHERE id = ?",
    ).run(v2, p.pageId);
    const name2 = await sheetName("page", v2, raw);
    await expectNotFound(await get(t, name2), "versão nova restrita, anônimo");
  });

  it("despublicada: 404 para todos, com ou sem sessão", async () => {
    const t = await createTestApp();
    const s = await sessions(t);
    for (const loginOnly of [false, true]) {
      const p = insertPublishedPage(t, {
        slug: loginOnly ? "restrita-x" : "publica-x",
        doc: styledDoc(),
        loginOnly,
      });
      const name = await sheetName("page", p.versionId, JSON.stringify(p.doc));
      expect((await get(t, name, s.site)).status).toBe(200);
      unpublish(t, p.pageId);
      await expectNotFound(await get(t, name), `despublicada (${loginOnly}) anônimo`);
      for (const [who, sess] of Object.entries(s)) {
        await expectNotFound(await get(t, name, sess), `despublicada (${loginOnly}) ${who}`);
      }
    }
  });

  it("excluída: 404 para todos, com ou sem sessão", async () => {
    const t = await createTestApp();
    const s = await sessions(t);
    const p = insertPublishedPage(t, { slug: "temporaria", doc: styledDoc() });
    const name = await sheetName("page", p.versionId, JSON.stringify(p.doc));
    await expectPublic(await get(t, name), name);
    deletePage(t, p.pageId);
    await expectNotFound(await get(t, name), "excluída anônimo");
    for (const [who, sess] of Object.entries(s)) {
      await expectNotFound(await get(t, name, sess), `excluída ${who}`);
    }
  });

  it("rascunho nunca publicado: 404 mesmo com a versão gravada", async () => {
    const t = await createTestApp();
    const s = await sessions(t);
    const p = insertPublishedPage(t, { slug: "rascunho", doc: styledDoc() });
    t.db
      .get()
      .prepare(
        "UPDATE site_pages SET live_version_id = NULL, live_rev = NULL, first_published_at = NULL WHERE id = ?",
      )
      .run(p.pageId);
    const name = await sheetName("page", p.versionId, JSON.stringify(p.doc));
    await expectNotFound(await get(t, name), "rascunho anônimo");
    await expectNotFound(await get(t, name, s.admin), "rascunho admin");
  });
});

describe("/site-css: versão com estilo malicioso gravada direto no banco (quickstart 38, R5)", () => {
  /** Chaves permitidas no aviso de descarte (Constituição V: sem valor recusado nem conteúdo). */
  const ALLOWED_KEYS = new Set(["at", "level", "msg", "module", "kind", "id", "path", "reason"]);
  const FORBIDDEN_IN_LOG = ["evil", "background:url", "#000;", "}body{", SECRET_TEXT, '"a b"'];

  it("gera folha sem //evil, sem regra para o id inválido, com o valor válido; aviso só com o permitido", async () => {
    const t = await createTestApp();
    const p = insertPublishedPage(t, { slug: "maliciosa", doc: maliciousDoc() });
    const raw = JSON.stringify(p.doc);
    const name = await sheetName("page", p.versionId, raw);
    expect(name).toMatch(NAME_RE);

    lines = [];
    const body = await expectPublic(await get(t, name), name);
    expect(body).not.toContain("evil");
    expect(body).not.toContain("url(");
    expect(body).not.toContain("}body");
    expect(body).not.toContain("#000");
    expect(body).not.toContain("a b");
    expect(body).not.toContain(SECRET_TEXT);
    expect(body).not.toContain("border-radius");
    // o valor válido continua, e o nó de id inválido não gera regra (o padding 8 era só dele)
    expect(body).toContain(".nx-s-page .nx-n-txtbad1a2b3c{");
    expect(body).toContain("padding-block:var(--nx-space-4)");
    expect(body).not.toContain("--nx-space-8");
    // toda regra casa a gramática fechada (sem `}` fora de regra)
    expect(body).toMatch(
      /^(\.nx-s-page \.nx-n-[a-z0-9]{8,16}( > \.nx-col:nth-child\([1-4]\))?\{[^{}]+\}|@container nx \([^{}]+\)\{(\.nx-s-page \.nx-n-[a-z0-9]{8,16}( > \.nx-col:nth-child\([1-4]\))?\{[^{}]+\})+\})*$/,
    );

    const entries = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    const warns = entries.filter((e) => e.level === "warn");
    expect(warns.length, "aviso de descarte no log").toBeGreaterThan(0);
    for (const w of warns) {
      expect(w.kind).toBe("page");
      expect(w.id).toBe(p.versionId);
      expect(typeof w.path).toBe("string");
      expect(String(w.path)).toMatch(/^nodes\[\d+\]/);
      expect(typeof w.reason).toBe("string");
      for (const key of Object.keys(w)) {
        expect(ALLOWED_KEYS.has(key), `chave inesperada no log: ${key}`).toBe(true);
      }
    }
    for (const line of lines) {
      for (const bad of FORBIDDEN_IN_LOG) {
        expect(line.includes(bad), `o log contém ${JSON.stringify(bad)}`).toBe(false);
      }
    }

    // segundo pedido: mesmos bytes
    expect(await expectPublic(await get(t, name), name)).toBe(body);
  });
});
