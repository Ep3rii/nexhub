import type { Migration } from "../../../core/db/migrator.ts";

/** Documento JSON gravado: JSON válido e no máximo 1 MiB (data-model.md, `site_pages.draft_doc`). */
const docCheck = (col: string) => `CHECK (json_valid(${col}) AND length(CAST(${col} AS BLOB)) <= 1048576)`;

/** Campo 0/1. */
const bool = (col: string) => `${col} INTEGER NOT NULL DEFAULT 0 CHECK (${col} IN (0, 1))`;

/**
 * Migração `site` 001 (data-model.md da 002, módulo `site`): páginas, versões, globais (menu,
 * cabeçalho, rodapé e tema), seções salvas, modelos, sessões de edição, imagens e referências.
 *
 * - Tabelas `STRICT`; chaves estrangeiras só entre tabelas do próprio módulo. Usuários, áreas e
 *   o modelo de origem são valores simples, sem FK (Constituição III).
 * - Os gatilhos são a última barreira: o serviço confere as mesmas regras antes e responde com o
 *   `reason` certo. As palavras reservadas do endereço também ficam no serviço (`slug_reserved`).
 * - As linhas de `site_globals` e a página inicial vêm da semente (migração 002).
 */
export const m001: Migration = {
  version: 1,
  up(db) {
    db.exec(`CREATE TABLE site_pages (
      id INTEGER PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE CHECK (
        length(slug) BETWEEN 2 AND 60
        AND slug NOT GLOB '*[^a-z0-9-]*'
        AND slug NOT LIKE '-%'
        AND slug NOT LIKE '%-'
        AND instr(slug, '--') = 0
      ),
      ${bool("is_home")},
      owner_id INTEGER,
      area_id INTEGER,
      draft_title TEXT NOT NULL CHECK (length(draft_title) BETWEEN 1 AND 120),
      ${bool("draft_login_only")},
      draft_doc TEXT NOT NULL ${docCheck("draft_doc")},
      draft_rev INTEGER NOT NULL DEFAULT 1 CHECK (draft_rev >= 1),
      live_version_id INTEGER REFERENCES site_page_versions (id),
      live_rev INTEGER,
      first_published_at TEXT,
      review_state TEXT NOT NULL DEFAULT 'none' CHECK (review_state IN ('none', 'pending', 'returned')),
      review_comment TEXT CHECK (
        review_comment IS NULL OR (review_state = 'returned' AND length(review_comment) <= 500)
      ),
      submitted_by INTEGER,
      submitted_at TEXT,
      reviewed_by INTEGER,
      reviewed_at TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_by INTEGER,
      created_at TEXT NOT NULL,
      created_from_template INTEGER,
      updated_by INTEGER,
      updated_at TEXT NOT NULL,
      published_by INTEGER,
      published_at TEXT
    ) STRICT`);
    db.exec("CREATE UNIQUE INDEX site_pages_home ON site_pages (is_home) WHERE is_home = 1");
    db.exec("CREATE INDEX site_pages_pending ON site_pages (review_state) WHERE review_state = 'pending'");
    db.exec("CREATE INDEX site_pages_owner ON site_pages (owner_id)");
    db.exec("CREATE INDEX site_pages_area ON site_pages (area_id)");
    db.exec("CREATE INDEX site_pages_updated ON site_pages (updated_at)");
    db.exec(`CREATE TRIGGER site_pages_no_delete_home BEFORE DELETE ON site_pages
      WHEN OLD.is_home = 1
      BEGIN SELECT RAISE(ABORT, 'a página inicial não pode ser excluída'); END`);
    db.exec(`CREATE TRIGGER site_pages_slug_locked BEFORE UPDATE OF slug ON site_pages
      WHEN OLD.first_published_at IS NOT NULL AND NEW.slug <> OLD.slug
      BEGIN SELECT RAISE(ABORT, 'o endereço de uma página já publicada não muda'); END`);

    db.exec(`CREATE TABLE site_page_versions (
      id INTEGER PRIMARY KEY,
      page_id INTEGER NOT NULL REFERENCES site_pages (id) ON DELETE CASCADE,
      number INTEGER NOT NULL CHECK (number >= 1),
      title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
      ${bool("login_only")},
      doc TEXT NOT NULL ${docCheck("doc")},
      rev INTEGER NOT NULL CHECK (rev >= 1),
      created_by INTEGER,
      created_at TEXT NOT NULL,
      UNIQUE (page_id, number)
    ) STRICT`);
    db.exec(`CREATE TRIGGER site_page_versions_immutable BEFORE UPDATE ON site_page_versions
      BEGIN SELECT RAISE(ABORT, 'versões publicadas são imutáveis'); END`);

    db.exec(`CREATE TABLE site_globals (
      key TEXT PRIMARY KEY CHECK (key IN ('nav', 'header', 'footer', 'theme')),
      draft_doc TEXT NOT NULL ${docCheck("draft_doc")},
      draft_rev INTEGER NOT NULL DEFAULT 1 CHECK (draft_rev >= 1),
      live_version_id INTEGER REFERENCES site_global_versions (id),
      live_rev INTEGER,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      updated_by INTEGER,
      updated_at TEXT NOT NULL,
      published_by INTEGER,
      published_at TEXT
    ) STRICT`);

    db.exec(`CREATE TABLE site_global_versions (
      id INTEGER PRIMARY KEY,
      key TEXT NOT NULL REFERENCES site_globals (key),
      number INTEGER NOT NULL CHECK (number >= 1),
      doc TEXT NOT NULL ${docCheck("doc")},
      rev INTEGER NOT NULL CHECK (rev >= 1),
      created_by INTEGER,
      created_at TEXT NOT NULL,
      UNIQUE (key, number)
    ) STRICT`);
    db.exec(`CREATE TRIGGER site_global_versions_immutable BEFORE UPDATE ON site_global_versions
      BEGIN SELECT RAISE(ABORT, 'versões publicadas são imutáveis'); END`);

    db.exec(`CREATE TABLE site_sections (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
      description TEXT CHECK (description IS NULL OR length(description) <= 300),
      owner_id INTEGER,
      ${bool("shared")},
      doc TEXT NOT NULL ${docCheck("doc")},
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_by INTEGER,
      updated_at TEXT NOT NULL
    ) STRICT`);
    db.exec("CREATE INDEX site_sections_owner_shared ON site_sections (owner_id, shared)");
    db.exec("CREATE INDEX site_sections_shared ON site_sections (shared)");

    db.exec(`CREATE TABLE site_templates (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 80),
      description TEXT CHECK (description IS NULL OR length(description) <= 300),
      doc TEXT NOT NULL ${docCheck("doc")},
      position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_by INTEGER,
      created_at TEXT NOT NULL,
      updated_by INTEGER,
      updated_at TEXT NOT NULL
    ) STRICT`);

    db.exec(`CREATE TABLE site_edit_sessions (
      id INTEGER PRIMARY KEY,
      token TEXT NOT NULL UNIQUE CHECK (length(token) = 12 AND token NOT GLOB '*[^0-9a-z]*'),
      target_kind TEXT NOT NULL CHECK (target_kind IN ('page', 'global')),
      target_id INTEGER NOT NULL DEFAULT 0,
      target_key TEXT NOT NULL DEFAULT '' CHECK (target_key IN ('', 'nav', 'header', 'footer', 'theme')),
      user_id INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      last_save_at TEXT NOT NULL,
      first_rev INTEGER NOT NULL,
      last_rev INTEGER NOT NULL,
      saves INTEGER NOT NULL DEFAULT 0 CHECK (saves >= 0),
      closed_at TEXT,
      close_reason TEXT CHECK (close_reason IS NULL OR close_reason IN (
        'manual_save', 'publish', 'submit', 'return', 'restore', 'delete',
        'inactivity', 'max_duration', 'metadata'
      )),
      CHECK ((target_kind = 'global') = (target_key <> '')),
      CHECK (target_kind = 'page' OR target_id = 0),
      CHECK ((closed_at IS NULL) = (close_reason IS NULL))
    ) STRICT`);
    db.exec(`CREATE UNIQUE INDEX site_edit_sessions_open
      ON site_edit_sessions (target_kind, target_id, target_key, user_id) WHERE closed_at IS NULL`);

    db.exec(`CREATE TABLE site_images (
      id INTEGER PRIMARY KEY,
      sha256 TEXT NOT NULL UNIQUE CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
      mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
      ext TEXT NOT NULL CHECK (ext IN ('png', 'jpg', 'webp')),
      bytes INTEGER NOT NULL CHECK (bytes > 0),
      width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 8192),
      height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 8192),
      alt_default TEXT CHECK (alt_default IS NULL OR length(alt_default) <= 300),
      unused_since TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      uploaded_by INTEGER,
      uploaded_at TEXT NOT NULL,
      CHECK ((mime = 'image/png' AND ext = 'png') OR (mime = 'image/jpeg' AND ext = 'jpg')
        OR (mime = 'image/webp' AND ext = 'webp')),
      CHECK (width * height <= 40000000)
    ) STRICT`);
    db.exec("CREATE INDEX site_images_unused ON site_images (unused_since) WHERE unused_since IS NOT NULL");

    // Numa tabela STRICT, toda coluna da PRIMARY KEY composta fica NOT NULL: por isso
    // `source_key` usa '' (e não nulo) fora dos globais.
    db.exec(`CREATE TABLE site_refs (
      source_kind TEXT NOT NULL CHECK (source_kind IN (
        'page_draft', 'page_version', 'global_draft', 'global_version', 'section', 'template'
      )),
      source_id INTEGER NOT NULL,
      source_key TEXT NOT NULL DEFAULT '' CHECK (source_key IN ('', 'nav', 'header', 'footer')),
      target_kind TEXT NOT NULL CHECK (target_kind IN ('page', 'image')),
      target_id INTEGER NOT NULL,
      PRIMARY KEY (source_kind, source_id, source_key, target_kind, target_id),
      CHECK ((source_kind LIKE 'global\\_%' ESCAPE '\\') = (source_key <> ''))
    ) STRICT`);
    db.exec("CREATE INDEX site_refs_target ON site_refs (target_kind, target_id)");
  },
};
