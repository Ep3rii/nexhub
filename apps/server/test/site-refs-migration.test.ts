import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { migrate } from "../src/core/db/migrator.ts";
import { m001 } from "../src/modules/site/migrations/001.ts";

/**
 * T033: migração `site` 001 (data-model.md, módulo `site`). Confere tabelas `STRICT`, colunas,
 * gatilhos, índices únicos parciais, CHECK dos campos 0/1 e de `site_refs` (todas as origens
 * aceitas, combinações trocadas recusadas).
 */

const AT = "2026-12-01T10:00:00.000Z";
const PAGE_DOC = JSON.stringify({ format: 1, scope: "page", types: {}, nodes: [] });
const SECTION_DOC = JSON.stringify({ format: 1, scope: "section", types: {}, nodes: [] });
const NAV_DOC = JSON.stringify({ items: [] });

/** Colunas de cada tabela `site_*` (data-model.md; lista de T034). */
const COLUMNS: Record<string, string[]> = {
  site_pages: [
    "id",
    "slug",
    "is_home",
    "owner_id",
    "area_id",
    "draft_title",
    "draft_login_only",
    "draft_doc",
    "draft_rev",
    "live_version_id",
    "live_rev",
    "first_published_at",
    "review_state",
    "review_comment",
    "submitted_by",
    "submitted_at",
    "reviewed_by",
    "reviewed_at",
    "version",
    "created_by",
    "created_at",
    "created_from_template",
    "updated_by",
    "updated_at",
    "published_by",
    "published_at",
  ],
  site_page_versions: [
    "id",
    "page_id",
    "number",
    "title",
    "login_only",
    "doc",
    "rev",
    "created_by",
    "created_at",
  ],
  site_globals: [
    "key",
    "draft_doc",
    "draft_rev",
    "live_version_id",
    "live_rev",
    "version",
    "updated_by",
    "updated_at",
    "published_by",
    "published_at",
  ],
  site_global_versions: ["id", "key", "number", "doc", "rev", "created_by", "created_at"],
  site_sections: [
    "id",
    "name",
    "description",
    "owner_id",
    "shared",
    "doc",
    "version",
    "created_at",
    "updated_by",
    "updated_at",
  ],
  site_templates: [
    "id",
    "name",
    "description",
    "doc",
    "position",
    "version",
    "created_by",
    "created_at",
    "updated_by",
    "updated_at",
  ],
  site_edit_sessions: [
    "id",
    "token",
    "target_kind",
    "target_id",
    "target_key",
    "user_id",
    "started_at",
    "last_save_at",
    "first_rev",
    "last_rev",
    "saves",
    "closed_at",
    "close_reason",
  ],
  site_images: [
    "id",
    "sha256",
    "mime",
    "ext",
    "bytes",
    "width",
    "height",
    "alt_default",
    "unused_since",
    "version",
    "uploaded_by",
    "uploaded_at",
  ],
  site_refs: ["source_kind", "source_id", "source_key", "target_kind", "target_id"],
};

function freshDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db, [{ module: "site", migrations: [m001] }]);
  return db;
}

type Db = ReturnType<typeof freshDb>;

function insertPage(
  db: Db,
  o: { slug: string; isHome?: number; loginOnly?: number; doc?: string; publishedAt?: string | null },
): number {
  const r = db
    .prepare(
      `INSERT INTO site_pages (slug, is_home, owner_id, area_id, draft_title, draft_login_only, draft_doc,
         draft_rev, review_state, first_published_at, version, created_by, created_at, updated_by, updated_at)
       VALUES (?, ?, 1, NULL, 'Título', ?, ?, 1, 'none', ?, 1, 1, ?, 1, ?)`,
    )
    .run(o.slug, o.isHome ?? 0, o.loginOnly ?? 0, o.doc ?? PAGE_DOC, o.publishedAt ?? null, AT, AT);
  return Number(r.lastInsertRowid);
}

function insertPageVersion(db: Db, pageId: number, number: number, loginOnly = 0): number {
  const r = db
    .prepare(
      `INSERT INTO site_page_versions (page_id, number, title, login_only, doc, rev, created_by, created_at)
       VALUES (?, ?, 'Título', ?, ?, 1, 1, ?)`,
    )
    .run(pageId, number, loginOnly, PAGE_DOC, AT);
  return Number(r.lastInsertRowid);
}

function ensureGlobal(db: Db, key: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO site_globals (key, draft_doc, draft_rev, version, updated_by, updated_at)
     VALUES (?, ?, 1, 1, NULL, ?)`,
  ).run(key, key === "nav" ? NAV_DOC : JSON.stringify({ format: 1, scope: key, types: {}, nodes: [] }), AT);
}

function insertGlobalVersion(db: Db, key: string, number: number): number {
  ensureGlobal(db, key);
  const r = db
    .prepare(
      `INSERT INTO site_global_versions (key, number, doc, rev, created_by, created_at)
       VALUES (?, ?, ?, 1, 1, ?)`,
    )
    .run(
      key,
      number,
      key === "nav" ? NAV_DOC : JSON.stringify({ format: 1, scope: key, types: {}, nodes: [] }),
      AT,
    );
  return Number(r.lastInsertRowid);
}

function insertSection(db: Db, shared: number): number {
  const r = db
    .prepare(
      `INSERT INTO site_sections (name, description, owner_id, shared, doc, version, created_at, updated_by, updated_at)
       VALUES ('Seção', NULL, 1, ?, ?, 1, ?, 1, ?)`,
    )
    .run(shared, SECTION_DOC, AT, AT);
  return Number(r.lastInsertRowid);
}

function insertTemplate(db: Db, name: string): number {
  const r = db
    .prepare(
      `INSERT INTO site_templates (name, description, doc, position, version, created_by, created_at, updated_by, updated_at)
       VALUES (?, NULL, ?, 0, 1, 1, ?, 1, ?)`,
    )
    .run(name, PAGE_DOC, AT, AT);
  return Number(r.lastInsertRowid);
}

function insertImage(db: Db): number {
  const r = db
    .prepare(
      `INSERT INTO site_images (sha256, mime, ext, bytes, width, height, alt_default, version, uploaded_by, uploaded_at)
       VALUES (?, 'image/png', 'png', 100, 10, 10, NULL, 1, 1, ?)`,
    )
    .run("a".repeat(64), AT);
  return Number(r.lastInsertRowid);
}

function insertSession(
  db: Db,
  o: {
    token: string;
    kind?: string;
    targetId?: number;
    key?: string;
    userId?: number;
    closedAt?: string | null;
    reason?: string | null;
  },
): void {
  db.prepare(
    `INSERT INTO site_edit_sessions (token, target_kind, target_id, target_key, user_id, started_at,
       last_save_at, first_rev, last_rev, saves, closed_at, close_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 2, 1, ?, ?)`,
  ).run(
    o.token,
    o.kind ?? "page",
    o.targetId ?? 1,
    o.key ?? "",
    o.userId ?? 1,
    AT,
    AT,
    o.closedAt ?? null,
    o.reason ?? null,
  );
}

function insertRef(
  db: Db,
  kind: string,
  id: number,
  key: string,
  targetKind: string,
  targetId: number,
): void {
  db.prepare(
    `INSERT INTO site_refs (source_kind, source_id, source_key, target_kind, target_id)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(kind, id, key, targetKind, targetId);
}

describe("migração site 001: esquema", () => {
  it("cria as tabelas site_* como STRICT", () => {
    const db = freshDb();
    const rows = db
      .prepare(
        "SELECT name, strict FROM pragma_table_list WHERE name LIKE 'site\\_%' ESCAPE '\\' ORDER BY name",
      )
      .all() as Array<{ name: string; strict: number }>;
    expect(rows.map((r) => r.name)).toEqual(Object.keys(COLUMNS).sort());
    for (const r of rows) expect({ table: r.name, strict: r.strict }).toEqual({ table: r.name, strict: 1 });
  });

  it("toda coluna de data-model.md existe, sem colunas a mais", () => {
    const db = freshDb();
    for (const [table, cols] of Object.entries(COLUMNS)) {
      const got = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
      expect({ table, cols: [...got].sort() }).toEqual({ table, cols: [...cols].sort() });
    }
  });

  it("cria os gatilhos com os nomes de data-model.md", () => {
    const db = freshDb();
    const names = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name LIKE 'site\\_%' ESCAPE '\\'",
        )
        .all() as Array<{
        name: string;
      }>
    ).map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "site_pages_no_delete_home",
        "site_pages_slug_locked",
        "site_page_versions_immutable",
        "site_global_versions_immutable",
      ]),
    );
  });

  it("os índices da página inicial e das sessões abertas são únicos e parciais", () => {
    const db = freshDb();
    const partialUnique = (table: string) =>
      (
        db.prepare(`PRAGMA index_list(${table})`).all() as Array<{
          name: string;
          unique: number;
          partial: number;
        }>
      ).filter((i) => i.unique === 1 && i.partial === 1);
    const home = partialUnique("site_pages");
    expect(home).toHaveLength(1);
    const homeCols = (db.prepare(`PRAGMA index_info(${home[0]?.name})`).all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(homeCols).toEqual(["is_home"]);

    const open = partialUnique("site_edit_sessions");
    expect(open).toHaveLength(1);
    const openCols = (db.prepare(`PRAGMA index_info(${open[0]?.name})`).all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(openCols).toEqual(["target_kind", "target_id", "target_key", "user_id"]);

    // as condições parciais são as de data-model.md
    const indexSql = (name: string | undefined) =>
      (
        db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(name ?? "") as {
          sql: string;
        }
      ).sql.replace(/\s+/g, " ");
    expect(indexSql(home[0]?.name)).toMatch(/WHERE\s*\(?\s*is_home\s*=\s*1/i);
    expect(indexSql(open[0]?.name)).toMatch(/WHERE\s*\(?\s*closed_at\s+IS\s+NULL/i);
  });

  it("site_refs tem o índice (target_kind, target_id)", () => {
    const db = freshDb();
    const indexes = (db.prepare("PRAGMA index_list(site_refs)").all() as Array<{ name: string }>).map((i) =>
      (db.prepare(`PRAGMA index_info(${i.name})`).all() as Array<{ name: string }>).map((c) => c.name),
    );
    expect(indexes).toContainEqual(["target_kind", "target_id"]);
  });
});

describe("migração site 001: regras", () => {
  it("só uma página inicial (índice único parcial)", () => {
    const db = freshDb();
    insertPage(db, { slug: "inicial", isHome: 1 });
    insertPage(db, { slug: "outra-a" });
    insertPage(db, { slug: "outra-b" });
    expect(() => insertPage(db, { slug: "segunda-inicial", isHome: 1 })).toThrow(/UNIQUE/);
  });

  it("site_pages_no_delete_home recusa apagar a página inicial; as demais podem ser apagadas", () => {
    const db = freshDb();
    const home = insertPage(db, { slug: "inicial", isHome: 1 });
    const other = insertPage(db, { slug: "servicos" });
    expect(() => db.prepare("DELETE FROM site_pages WHERE id = ?").run(home)).toThrow();
    db.prepare("DELETE FROM site_pages WHERE id = ?").run(other);
    expect(db.prepare("SELECT id FROM site_pages").all()).toEqual([{ id: home }]);
  });

  it("site_pages_slug_locked trava o endereço depois da primeira publicação", () => {
    const db = freshDb();
    const draft = insertPage(db, { slug: "rascunho" });
    db.prepare("UPDATE site_pages SET slug = 'rascunho-novo' WHERE id = ?").run(draft);
    const published = insertPage(db, { slug: "publicada", publishedAt: AT });
    expect(() => db.prepare("UPDATE site_pages SET slug = 'trocada' WHERE id = ?").run(published)).toThrow();
    // gravar o mesmo endereço (ou outros campos) continua permitido
    db.prepare("UPDATE site_pages SET slug = 'publicada', draft_title = 'Novo' WHERE id = ?").run(published);
    expect(db.prepare("SELECT slug FROM site_pages WHERE id = ?").get(published)).toEqual({
      slug: "publicada",
    });
  });

  it("versões de página e de globais são imutáveis; a poda e o CASCADE apagam", () => {
    const db = freshDb();
    const page = insertPage(db, { slug: "servicos", publishedAt: AT });
    const v1 = insertPageVersion(db, page, 1);
    insertPageVersion(db, page, 2);
    expect(() => db.prepare("UPDATE site_page_versions SET title = 'x' WHERE id = ?").run(v1)).toThrow();
    expect(() => insertPageVersion(db, page, 2)).toThrow(/UNIQUE/);
    db.prepare("DELETE FROM site_page_versions WHERE id = ?").run(v1); // poda
    db.prepare("DELETE FROM site_pages WHERE id = ?").run(page); // CASCADE
    expect(db.prepare("SELECT COUNT(*) AS n FROM site_page_versions").get()).toEqual({ n: 0 });

    const g1 = insertGlobalVersion(db, "header", 1);
    expect(() => db.prepare("UPDATE site_global_versions SET doc = '{}' WHERE id = ?").run(g1)).toThrow();
    expect(() => insertGlobalVersion(db, "header", 1)).toThrow(/UNIQUE/);
    db.prepare("DELETE FROM site_global_versions WHERE id = ?").run(g1);
  });

  it("site_globals aceita só nav, header, footer e theme", () => {
    const db = freshDb();
    for (const k of ["nav", "header", "footer", "theme"]) ensureGlobal(db, k);
    // INSERT simples (o OR IGNORE de ensureGlobal engoliria o erro do CHECK)
    expect(() =>
      db
        .prepare(
          `INSERT INTO site_globals (key, draft_doc, draft_rev, version, updated_by, updated_at)
           VALUES ('sidebar', ?, 1, 1, NULL, ?)`,
        )
        .run(NAV_DOC, AT),
    ).toThrow(/CHECK/);
  });

  it("os documentos precisam ser JSON válido", () => {
    const db = freshDb();
    expect(() => insertPage(db, { slug: "quebrada", doc: "{não é json" })).toThrow(/CHECK/);
    // e ter no máximo 1 MiB
    const big = JSON.stringify({ format: 1, scope: "page", types: {}, nodes: [], x: "a".repeat(1048576) });
    expect(() => insertPage(db, { slug: "grande", doc: big })).toThrow(/CHECK/);
  });

  it("os campos 0/1 recusam outro valor", () => {
    const db = freshDb();
    expect(() => insertPage(db, { slug: "home-dois", isHome: 2 })).toThrow(/CHECK/);
    expect(() => insertPage(db, { slug: "login-dois", loginOnly: 2 })).toThrow(/CHECK/);
    expect(() => insertPage(db, { slug: "login-neg", loginOnly: -1 })).toThrow(/CHECK/);
    const page = insertPage(db, { slug: "ok" });
    insertPageVersion(db, page, 1, 1);
    expect(() => insertPageVersion(db, page, 2, 2)).toThrow(/CHECK/);
    expect(() => insertPageVersion(db, page, 3, -1)).toThrow(/CHECK/);
    insertSection(db, 0);
    insertSection(db, 1);
    expect(() => insertSection(db, 2)).toThrow(/CHECK/);
    expect(() => insertSection(db, -1)).toThrow(/CHECK/);
  });

  it("uma só sessão de edição aberta por pessoa e documento", () => {
    const db = freshDb();
    insertSession(db, { token: "aaaaaaaaaaa1" });
    expect(() => insertSession(db, { token: "aaaaaaaaaaa2" })).toThrow(/UNIQUE/);
    // outra pessoa, outra página, um global: podem ter as próprias
    insertSession(db, { token: "aaaaaaaaaaa3", userId: 2 });
    insertSession(db, { token: "aaaaaaaaaaa4", targetId: 2 });
    insertSession(db, { token: "aaaaaaaaaaa5", kind: "global", targetId: 0, key: "header" });
    expect(() =>
      insertSession(db, { token: "aaaaaaaaaaa6", kind: "global", targetId: 0, key: "header" }),
    ).toThrow(/UNIQUE/);
    // encerradas não contam
    db.prepare(
      "UPDATE site_edit_sessions SET closed_at = ?, close_reason = 'manual_save' WHERE token = 'aaaaaaaaaaa1'",
    ).run(AT);
    insertSession(db, { token: "aaaaaaaaaaa7" });
    insertSession(db, { token: "aaaaaaaaaaa8", closedAt: AT, reason: "publish" });
  });

  it("sessões: CHECK de alvo e de encerramento", () => {
    const db = freshDb();
    expect(() => insertSession(db, { token: "bbbbbbbbbbb1", kind: "global", targetId: 0, key: "" })).toThrow(
      /CHECK/,
    );
    expect(() => insertSession(db, { token: "bbbbbbbbbbb2", kind: "page", key: "nav" })).toThrow(/CHECK/);
    expect(() => insertSession(db, { token: "bbbbbbbbbbb3", closedAt: AT, reason: null })).toThrow(/CHECK/);
    expect(() => insertSession(db, { token: "bbbbbbbbbbb4", closedAt: null, reason: "publish" })).toThrow(
      /CHECK/,
    );
  });
});

describe("migração site 001: site_refs", () => {
  it("grava referências de todas as origens", () => {
    const db = freshDb();
    const target = insertPage(db, { slug: "destino" });
    const page = insertPage(db, { slug: "origem" });
    const pv = insertPageVersion(db, page, 1);
    const gv = insertGlobalVersion(db, "footer", 1);
    const nv = insertGlobalVersion(db, "nav", 1);
    const section = insertSection(db, 1);
    const template = insertTemplate(db, "Página de serviço");
    const image = insertImage(db);

    insertRef(db, "page_draft", page, "", "page", target);
    insertRef(db, "page_draft", page, "", "image", image);
    insertRef(db, "page_version", pv, "", "image", image);
    insertRef(db, "global_draft", 0, "nav", "page", target);
    insertRef(db, "global_draft", 0, "header", "image", image);
    insertRef(db, "global_draft", 0, "footer", "page", target);
    insertRef(db, "global_version", gv, "footer", "image", image);
    insertRef(db, "global_version", nv, "nav", "page", target);
    insertRef(db, "section", section, "", "image", image);
    insertRef(db, "template", template, "", "page", target);

    const kinds = (
      db.prepare("SELECT DISTINCT source_kind FROM site_refs ORDER BY source_kind").all() as Array<{
        source_kind: string;
      }>
    ).map((r) => r.source_kind);
    expect(kinds).toEqual([
      "global_draft",
      "global_version",
      "page_draft",
      "page_version",
      "section",
      "template",
    ]);
    expect(
      db
        .prepare("SELECT COUNT(*) AS n FROM site_refs WHERE target_kind = 'image' AND target_id = ?")
        .get(image),
    ).toEqual({ n: 5 });

    // a PK impede a mesma referência duas vezes
    expect(() => insertRef(db, "page_draft", page, "", "page", target)).toThrow(/UNIQUE|PRIMARY/);
  });

  it("o CHECK recusa combinações trocadas de origem e chave", () => {
    const db = freshDb();
    const bad: Array<[string, number, string]> = [
      ["page_draft", 1, "nav"],
      ["page_version", 1, "header"],
      ["section", 1, "footer"],
      ["template", 1, "nav"],
      ["global_draft", 0, ""],
      ["global_version", 1, ""],
      ["global_draft", 0, "theme"],
      ["global_version", 1, "theme"],
      ["page_draft", 1, "outra"],
    ];
    for (const [kind, id, key] of bad) {
      expect(() => insertRef(db, kind, id, key, "page", 1), `${kind}/${key}`).toThrow(/CHECK/);
    }
    expect(() => insertRef(db, "outra_origem", 1, "", "page", 1)).toThrow(/CHECK/);
    expect(() => insertRef(db, "page_draft", 1, "", "section", 1)).toThrow(/CHECK/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM site_refs").get()).toEqual({ n: 0 });
  });
});
