import { DatabaseSync } from "node:sqlite";
import { validateDoc } from "@nexhub/shared/site/doc";
import { emptyNav, navDocSchema } from "@nexhub/shared/site/nav";
import { checkThemeRules, THEME_SEED, themeDocSchema } from "@nexhub/shared/site/theme";
import { describe, expect, it } from "vitest";
import { type ModuleMigrations, migrate } from "../src/core/db/migrator.ts";
import { productModules } from "../src/modules/index.ts";
import { m001 } from "../src/modules/site/migrations/001.ts";
import {
  applySiteSeed,
  m002,
  SEED_FOOTER_DOC,
  SEED_HEADER_DOC,
  SEED_HOME_DOC,
  SEED_TEMPLATE_DOC,
} from "../src/modules/site/migrations/002.ts";

/**
 * T035: semente do `site` (migração 002; data-model.md, "Semente"; FR-005; research R19).
 * Instalação nova, segunda execução sem efeito e banco restaurado de um backup da 001.
 */

const SITE: ModuleMigrations = { module: "site", migrations: [m001, m002] };

function openDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}

/** Banco como o de uma instalação da 001: só os módulos da 001, sem tabelas `site_*`. */
function migrations001(): ModuleMigrations[] {
  return productModules()
    .filter((m) => m.name !== "site" && m.name !== "directory")
    .map((m) => ({ module: m.name, migrations: m.migrations }));
}

const SITE_TABLES = [
  "site_pages",
  "site_page_versions",
  "site_globals",
  "site_global_versions",
  "site_sections",
  "site_templates",
  "site_edit_sessions",
  "site_images",
  "site_refs",
] as const;

/** Conteúdo completo das tabelas `site_*` (para comparar duas execuções). */
function dump(db: DatabaseSync): Record<string, unknown[]> {
  return Object.fromEntries(
    SITE_TABLES.map((t) => [t, db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()]),
  );
}

type PageRow = {
  id: number;
  slug: string;
  is_home: number;
  owner_id: number | null;
  area_id: number | null;
  draft_title: string;
  draft_login_only: number;
  draft_doc: string;
  draft_rev: number;
  live_version_id: number | null;
  live_rev: number | null;
  first_published_at: string | null;
  review_state: string;
  published_at: string | null;
};

/** Confere tudo o que a semente deve deixar no banco. */
function expectSeed(db: DatabaseSync): void {
  // Página inicial
  const pages = db.prepare("SELECT * FROM site_pages").all() as PageRow[];
  expect(pages).toHaveLength(1);
  const home = pages[0] as PageRow;
  expect(home).toMatchObject({
    slug: "pagina-inicial",
    is_home: 1,
    owner_id: null,
    area_id: null,
    draft_title: "Página inicial",
    draft_login_only: 0,
    draft_rev: 1,
    live_rev: 1,
    review_state: "none",
  });
  expect(home.first_published_at).toEqual(expect.any(String));
  expect(home.published_at).toEqual(expect.any(String));

  const versions = db.prepare("SELECT * FROM site_page_versions").all() as Array<{
    id: number;
    page_id: number;
    number: number;
    title: string;
    login_only: number;
    doc: string;
    rev: number;
  }>;
  expect(versions).toHaveLength(1);
  const v1 = versions[0];
  expect(v1).toMatchObject({ page_id: home.id, number: 1, title: "Página inicial", login_only: 0, rev: 1 });
  expect(home.live_version_id).toBe(v1?.id);
  expect(v1?.doc).toBe(home.draft_doc);

  // documento: uma Section de 1 coluna com SiteLogo e o texto de boas-vindas
  const homeDoc = JSON.parse(home.draft_doc);
  expect(homeDoc.nodes).toHaveLength(1);
  expect(homeDoc.nodes[0].type).toBe("Section");
  expect(homeDoc.nodes[0].props.layout).toBe("1");
  const inner = homeDoc.nodes[0].children[0].children.map((n: { type: string }) => n.type);
  expect(inner).toEqual(["SiteLogo", "Text"]);
  expect(home.draft_doc).toContain("Bem-vindo ao Nexhub. Em breve, mais conteúdo por aqui.");

  // Globais: cada um com a versão 1 publicada
  const globals = db.prepare("SELECT * FROM site_globals ORDER BY key").all() as Array<{
    key: string;
    draft_doc: string;
    draft_rev: number;
    live_version_id: number | null;
    live_rev: number | null;
    version: number;
    published_at: string | null;
  }>;
  expect(globals.map((g) => g.key)).toEqual(["footer", "header", "nav", "theme"]);
  for (const g of globals) {
    const gv = db.prepare("SELECT * FROM site_global_versions WHERE key = ?").all(g.key) as Array<{
      id: number;
      number: number;
      doc: string;
      rev: number;
    }>;
    expect(gv, g.key).toHaveLength(1);
    expect(gv[0], g.key).toMatchObject({ number: 1, rev: 1, doc: g.draft_doc });
    expect(g, g.key).toMatchObject({ draft_rev: 1, live_rev: 1, version: 1, live_version_id: gv[0]?.id });
    expect(g.published_at, g.key).toEqual(expect.any(String));
  }
  const byKey = Object.fromEntries(globals.map((g) => [g.key, JSON.parse(g.draft_doc)]));
  expect(byKey.nav).toEqual(emptyNav());
  expect(byKey.header.nodes.map((n: { type: string }) => n.type)).toEqual(["SiteLogo"]);
  expect(byKey.footer.nodes.map((n: { type: string }) => n.type)).toEqual(["Text"]);
  expect(byKey.theme).toEqual(THEME_SEED);

  // Modelo "Página de serviço" na posição 0
  const templates = db.prepare("SELECT * FROM site_templates").all() as Array<{
    name: string;
    position: number;
    doc: string;
    version: number;
  }>;
  expect(templates).toHaveLength(1);
  expect(templates[0]).toMatchObject({ name: "Página de serviço", position: 0, version: 1 });

  // Sem referências, sem seções salvas, imagens nem sessões de edição
  expect(db.prepare("SELECT COUNT(*) AS n FROM site_refs").get()).toEqual({ n: 0 });
  expect(db.prepare("SELECT COUNT(*) AS n FROM site_sections").get()).toEqual({ n: 0 });
  expect(db.prepare("SELECT COUNT(*) AS n FROM site_images").get()).toEqual({ n: 0 });
  expect(db.prepare("SELECT COUNT(*) AS n FROM site_edit_sessions").get()).toEqual({ n: 0 });
}

describe("semente do site (migração 002)", () => {
  it("instalação nova: página inicial, globais e modelo publicados na versão 1", () => {
    const db = openDb();
    const applied = migrate(db, [SITE]);
    expect(applied).toEqual([
      { module: "site", version: 1 },
      { module: "site", version: 2 },
    ]);
    expectSeed(db);
  });

  it("os documentos da semente passam na validação atual e já estão na forma canônica", () => {
    for (const [scope, doc] of [
      ["page", SEED_HOME_DOC],
      ["header", SEED_HEADER_DOC],
      ["footer", SEED_FOOTER_DOC],
    ] as const) {
      const r = validateDoc(doc, { scope, level: "publish" });
      expect(r, scope).toMatchObject({ ok: true, warnings: [] });
      if (r.ok) expect(r.doc, scope).toEqual(doc);
    }
    // modelo: válido como rascunho (barra de links e contatos ficam para quem usa o modelo)
    const tpl = validateDoc(SEED_TEMPLATE_DOC, { scope: "page", level: "draft" });
    expect(tpl.ok).toBe(true);
    if (tpl.ok) expect(tpl.doc).toEqual(SEED_TEMPLATE_DOC);
    expect(JSON.stringify(SEED_TEMPLATE_DOC)).not.toMatch(/imageId/);

    expect(navDocSchema.safeParse(emptyNav()).success).toBe(true);
    const theme = themeDocSchema.safeParse(THEME_SEED);
    expect(theme.success).toBe(true);
    expect(checkThemeRules(THEME_SEED)).toEqual([]);
  });

  it("o que está gravado no banco é o mesmo documento validado", () => {
    const db = openDb();
    migrate(db, [SITE]);
    const tpl = db.prepare("SELECT doc FROM site_templates").get() as { doc: string };
    expect(JSON.parse(tpl.doc)).toEqual(SEED_TEMPLATE_DOC);
    const header = db.prepare("SELECT draft_doc FROM site_globals WHERE key = 'header'").get() as {
      draft_doc: string;
    };
    expect(JSON.parse(header.draft_doc)).toEqual(SEED_HEADER_DOC);
  });

  it("segunda execução não tem efeito", () => {
    const db = openDb();
    migrate(db, [SITE]);
    const before = dump(db);
    applySiteSeed(db, "2030-01-01T00:00:00.000Z");
    m002.up(db);
    expect(dump(db)).toEqual(before);
    expect(migrate(db, [SITE])).toEqual([]);
    expectSeed(db);
  });

  it("não cria outra página inicial nem duplica globais e modelo que já existem", () => {
    const db = openDb();
    migrate(db, [{ module: "site", migrations: [m001] }]);
    const at = "2026-12-01T10:00:00.000Z";
    const doc = JSON.stringify({ format: 1, scope: "page", types: {}, nodes: [] });
    db.prepare(
      `INSERT INTO site_pages (slug, is_home, draft_title, draft_doc, created_at, updated_at)
       VALUES ('outra-inicial', 1, 'Outra', ?, ?, ?)`,
    ).run(doc, at, at);
    db.prepare("INSERT INTO site_globals (key, draft_doc, updated_at) VALUES ('nav', ?, ?)").run(
      JSON.stringify({ v: 1, items: [] }),
      at,
    );
    db.prepare(
      `INSERT INTO site_templates (name, doc, position, created_at, updated_at)
       VALUES ('página de serviço', ?, 3, ?, ?)`,
    ).run(doc, at, at);
    migrate(db, [SITE]);

    const pages = db.prepare("SELECT slug FROM site_pages").all();
    expect(pages).toEqual([{ slug: "outra-inicial" }]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM site_page_versions").get()).toEqual({ n: 0 });
    const nav = db.prepare("SELECT live_version_id FROM site_globals WHERE key = 'nav'").get();
    expect(nav).toEqual({ live_version_id: null });
    expect(db.prepare("SELECT COUNT(*) AS n FROM site_global_versions WHERE key = 'nav'").get()).toEqual({
      n: 0,
    });
    // os demais globais entram normalmente
    expect(db.prepare("SELECT COUNT(*) AS n FROM site_global_versions").get()).toEqual({ n: 3 });
    expect(db.prepare("SELECT name, position FROM site_templates").all()).toEqual([
      { name: "página de serviço", position: 3 },
    ]);
  });

  it("banco restaurado de um backup da 001 ganha as tabelas e a semente", () => {
    const db = openDb();
    const old = migrations001();
    expect(old.length).toBeGreaterThan(0);
    migrate(db, old);
    const before = db
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'site\\_%' ESCAPE '\\'")
      .all();
    expect(before).toEqual([]);

    // como a restauração: migra o banco restaurado com todos os módulos do código atual
    const applied = migrate(db, [...old, SITE]);
    expect(applied).toEqual([
      { module: "site", version: 1 },
      { module: "site", version: 2 },
    ]);
    expectSeed(db);
  });
});
