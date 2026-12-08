import type { DatabaseSync } from "node:sqlite";
import type { Migration } from "../../../core/db/migrator.ts";

/**
 * Migração `site` 002: semente (data-model.md da 002, "Semente"; FR-005; research R19).
 *
 * - Página inicial `pagina-inicial` (`inicio` é reservado), `is_home = 1`, sem dono, com a
 *   versão 1 publicada; `nav` vazio, `header` com `SiteLogo`, `footer` com um `Text` neutro e
 *   `theme` com a identidade Nexhub, cada global com a versão 1 publicada; modelo "Página de
 *   serviço" na posição 0, sem imagens.
 * - Todo `INSERT … WHERE NOT EXISTS`: idempotente, e não lê tabelas de outros módulos. Roda numa
 *   instalação nova e num banco restaurado de um backup da 001 (que não tem as tabelas `site_*`).
 * - Os documentos ficam escritos aqui, por extenso, e não importados do `shared`: uma migração
 *   aplicada não muda depois. O teste `site-seed.test.ts` confere que eles passam na validação
 *   de publicação atual (o modelo, na de rascunho) e que o tema é o `THEME_SEED`.
 * - Nenhum documento da semente aponta para página ou imagem: não há linhas em `site_refs`.
 * - O nome do site não é gravado: o `SiteLogo` o lê na exibição (FR-026).
 */

export const SEED_HOME_SLUG = "pagina-inicial";
export const SEED_HOME_TITLE = "Página inicial";
export const SEED_TEMPLATE_NAME = "Página de serviço";

const text = (...blocks: unknown[]) => ({ content: { v: 1, blocks } });
const p = (s: string) => ({ t: "p", c: [{ t: "text", text: s }] });
const h2 = (s: string) => ({ t: "h", level: 2, c: [{ t: "text", text: s }] });

/** Documento da página inicial: uma seção de 1 coluna com o logo e um texto de boas-vindas. */
export const SEED_HOME_DOC = {
  format: 1,
  scope: "page",
  types: { Section: 1, Column: 1, Text: 1, SiteLogo: 1 },
  nodes: [
    {
      id: "seedhomesec1",
      type: "Section",
      props: { layout: "1", width: "contained", gap: "4", stackOn: "mobile" },
      children: [
        {
          id: "seedhomecol1",
          type: "Column",
          props: {},
          children: [
            {
              id: "seedhomelogo",
              type: "SiteLogo",
              props: { showName: true, size: "lg", linkHome: false },
            },
            {
              id: "seedhometxt1",
              type: "Text",
              props: text(p("Bem-vindo ao Nexhub. Em breve, mais conteúdo por aqui.")),
            },
          ],
        },
      ],
    },
  ],
};

/** Menu vazio (`NavDoc`). */
export const SEED_NAV_DOC = { v: 1, items: [] };

/** Cabeçalho: logo e nome do site, com link para a página inicial. */
export const SEED_HEADER_DOC = {
  format: 1,
  scope: "header",
  types: { SiteLogo: 1 },
  nodes: [
    {
      id: "seedhdrlogo1",
      type: "SiteLogo",
      props: { showName: true, size: "md", linkHome: true },
    },
  ],
};

/** Rodapé: um texto neutro. */
export const SEED_FOOTER_DOC = {
  format: 1,
  scope: "footer",
  types: { Text: 1 },
  nodes: [
    {
      id: "seedftrtxt1",
      type: "Text",
      props: text(p("Portal interno institucional.")),
    },
  ],
};

/** Tema: a identidade Nexhub (contracts/blocks.md, "Tema"; research R26). */
export const SEED_THEME_DOC = {
  v: 1,
  colors: {
    primary: "#3a3fb8",
    secondary: "#1b1d5c",
    accent: "#22ccee",
    surface: "#ffffff",
    "surface-alt": "#f4f6fb",
    text: "#141634",
  },
  font: "inter",
  radius: "medium",
  spacing: "normal",
};

/**
 * Modelo "Página de serviço": seção de título, seção `2-1` (conteúdo + barra lateral) com texto
 * e barra de links, e seção de contatos. Sem imagens. Os campos da barra de links e dos contatos
 * ficam vazios (aviso `incomplete` no rascunho da página criada a partir dele).
 */
export const SEED_TEMPLATE_DOC = {
  format: 1,
  scope: "page",
  types: { Section: 1, Column: 1, Text: 1, LinkBar: 1, FooterContacts: 1 },
  nodes: [
    {
      id: "tplsvctitsec",
      type: "Section",
      props: { layout: "1", width: "contained", gap: "4", stackOn: "mobile", label: "Apresentação" },
      children: [
        {
          id: "tplsvctitcol",
          type: "Column",
          props: {},
          children: [
            {
              id: "tplsvctittxt",
              type: "Text",
              props: text(
                h2("Sobre o serviço"),
                p("Descreva em poucas linhas o que é o serviço e quem pode usá-lo."),
              ),
            },
          ],
        },
      ],
    },
    {
      id: "tplsvcmainsec",
      type: "Section",
      props: { layout: "2-1", width: "contained", gap: "6", stackOn: "mobile", label: "Como solicitar" },
      children: [
        {
          id: "tplsvcmaincol",
          type: "Column",
          props: {},
          children: [
            {
              id: "tplsvcmaintxt",
              type: "Text",
              props: text(
                h2("Como solicitar"),
                {
                  t: "ol",
                  items: [
                    [{ t: "text", text: "Primeiro passo." }],
                    [{ t: "text", text: "Segundo passo." }],
                    [{ t: "text", text: "Terceiro passo." }],
                  ],
                },
                p("Informe aqui os prazos e os documentos necessários."),
              ),
            },
          ],
        },
        {
          id: "tplsvcsidecol",
          type: "Column",
          props: {},
          children: [
            {
              id: "tplsvclinks1",
              type: "LinkBar",
              props: { title: "Links úteis", items: [] },
            },
          ],
        },
      ],
    },
    {
      id: "tplsvccontsec",
      type: "Section",
      props: { layout: "1", width: "contained", gap: "4", stackOn: "mobile", label: "Contatos" },
      children: [
        {
          id: "tplsvccontcol",
          type: "Column",
          props: {},
          children: [
            {
              id: "tplsvccontact",
              type: "FooterContacts",
              props: { title: "Contatos", phones: [], emails: [] },
            },
          ],
        },
      ],
    },
  ],
};

export const SEED_TEMPLATE_DESCRIPTION =
  "Seção de título, conteúdo com barra lateral de links e seção de contatos.";

/** Globais da semente, na ordem de criação. */
export const SEED_GLOBALS = [
  ["nav", SEED_NAV_DOC],
  ["header", SEED_HEADER_DOC],
  ["footer", SEED_FOOTER_DOC],
  ["theme", SEED_THEME_DOC],
] as const;

/** Página inicial com a versão 1 publicada; nada se já existir uma inicial ou o endereço. */
function seedHome(db: DatabaseSync, at: string): void {
  const doc = JSON.stringify(SEED_HOME_DOC);
  const page = db
    .prepare(
      `INSERT INTO site_pages (slug, is_home, owner_id, draft_title, draft_login_only, draft_doc,
         draft_rev, version, created_at, updated_at)
       SELECT ?, 1, NULL, ?, 0, ?, 1, 1, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM site_pages WHERE is_home = 1 OR slug = ?)
       RETURNING id`,
    )
    .get(SEED_HOME_SLUG, SEED_HOME_TITLE, doc, at, at, SEED_HOME_SLUG) as { id: number } | undefined;
  if (!page) return;
  const version = db
    .prepare(
      `INSERT INTO site_page_versions (page_id, number, title, login_only, doc, rev, created_by, created_at)
       SELECT ?, 1, ?, 0, ?, 1, NULL, ?
       WHERE NOT EXISTS (SELECT 1 FROM site_page_versions WHERE page_id = ?)
       RETURNING id`,
    )
    .get(page.id, SEED_HOME_TITLE, doc, at, page.id) as { id: number };
  db.prepare(
    `UPDATE site_pages SET live_version_id = ?, live_rev = 1, first_published_at = ?, published_at = ?
     WHERE id = ?`,
  ).run(version.id, at, at, page.id);
}

/** Um global com a versão 1 publicada; nada se a linha já existir. */
function seedGlobal(db: DatabaseSync, key: string, value: unknown, at: string): void {
  const doc = JSON.stringify(value);
  const inserted = db
    .prepare(
      `INSERT INTO site_globals (key, draft_doc, draft_rev, version, updated_at)
       SELECT ?, ?, 1, 1, ?
       WHERE NOT EXISTS (SELECT 1 FROM site_globals WHERE key = ?)
       RETURNING key`,
    )
    .get(key, doc, at, key);
  if (!inserted) return;
  const version = db
    .prepare(
      `INSERT INTO site_global_versions (key, number, doc, rev, created_by, created_at)
       SELECT ?, 1, ?, 1, NULL, ?
       WHERE NOT EXISTS (SELECT 1 FROM site_global_versions WHERE key = ?)
       RETURNING id`,
    )
    .get(key, doc, at, key) as { id: number };
  db.prepare("UPDATE site_globals SET live_version_id = ?, live_rev = 1, published_at = ? WHERE key = ?").run(
    version.id,
    at,
    key,
  );
}

/** Modelo "Página de serviço" na posição 0; nada se já existir um com o mesmo nome. */
function seedTemplate(db: DatabaseSync, at: string): void {
  db.prepare(
    `INSERT INTO site_templates (name, description, doc, position, version, created_by, created_at, updated_at)
     SELECT ?, ?, ?, 0, 1, NULL, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM site_templates WHERE name = ? COLLATE NOCASE)`,
  ).run(
    SEED_TEMPLATE_NAME,
    SEED_TEMPLATE_DESCRIPTION,
    JSON.stringify(SEED_TEMPLATE_DOC),
    at,
    at,
    SEED_TEMPLATE_NAME,
  );
}

/** Aplica a semente; pode rodar de novo sem efeito. */
export function applySiteSeed(db: DatabaseSync, at: string = new Date().toISOString()): void {
  seedHome(db, at);
  for (const [key, value] of SEED_GLOBALS) seedGlobal(db, key, value, at);
  seedTemplate(db, at);
}

export const m002: Migration = {
  version: 2,
  up(db) {
    applySiteSeed(db);
  },
};
