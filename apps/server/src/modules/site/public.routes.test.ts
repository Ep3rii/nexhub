import type { NavDoc, NavLeaf } from "@nexhub/shared/site/nav";
import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp, type TestSession } from "../../../test/helpers/app.ts";
import {
  buttonNode,
  columnNode,
  footerDoc,
  headerDoc,
  imageNode,
  linkBarNode,
  nodeId,
  pageDoc,
  pageLink,
  sectionNode,
  textNode,
} from "../../../test/helpers/site-docs.ts";
import type { AuthUser } from "../../core/modules/types.ts";
import { siteInternals } from "./index.ts";
import { SEED_HOME_SLUG, SEED_HOME_TITLE } from "./migrations/002.ts";
import { type Actor, createPagesService } from "./pages.service.ts";

/**
 * T096: rotas públicas do site (contracts/api.md, "Site público"): `GET /public/chrome`,
 * `GET /public/pages/home` e `GET /public/pages/:slug`.
 */

const CSS_RE = (scope: string) => new RegExp(`^/site-css/${scope}-[0-9]+-[0-9a-f]{16}\\.css$`);
const SHA = "ab".repeat(32);

async function setup() {
  const t = await createTestApp();
  const pages = createPagesService(t.ctx);
  const { repo, content } = siteInternals(t.ctx);
  const as = (user: AuthUser): Actor => ({ user, ip: "127.0.0.1" });
  const admin = as(await t.createUser({ role: "admin" }));
  return { t, pages, repo, content, admin };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const docWith = (text: string) => pageDoc([sectionNode([[textNode(text)]])]);

/** Cria e (opcionalmente) publica uma página. */
async function makePage(
  s: Setup,
  slug: string,
  o: { title?: string; loginOnly?: boolean; publish?: boolean; text?: string } = {},
): Promise<number> {
  const { pages, admin, t } = s;
  const title = o.title ?? `Página ${slug}`;
  const { id } = await pages.create(admin, { title, slug });
  t.clock.advance(1000);
  const cur = await pages.get(admin, id);
  await pages.saveDraft(admin, id, {
    title,
    loginOnly: o.loginOnly ?? false,
    doc: docWith(o.text ?? `Conteúdo de ${slug}`),
    version: cur.version,
  });
  if (o.publish !== false) {
    const after = await pages.get(admin, id);
    await pages.publish(admin, id, { version: after.version, draftRev: after.draft.rev });
  }
  return id;
}

async function unpublish(s: Setup, id: number) {
  const cur = await s.pages.get(s.admin, id);
  await s.pages.unpublish(s.admin, id, cur.version);
}

async function remove(s: Setup, id: number) {
  const cur = await s.pages.get(s.admin, id);
  await s.pages.delete(s.admin, id, cur.version);
}

/** Publica o menu direto pelo repositório (as rotas do menu são de outra tarefa). */
function publishNav(s: Setup, nav: NavDoc) {
  const { repo, content, t } = s;
  const g = repo.global("nav");
  if (!g) throw new Error("sem nav");
  const now = t.clock.now().toISOString();
  const refs = content.navRefTargets(nav);
  expect(repo.updateGlobalDraft("nav", g.version, JSON.stringify(nav), null, now, refs)).toBe(true);
  const res = repo.publishGlobal(
    "nav",
    { version: g.version + 1, draftRev: g.draft_rev + 1 },
    null,
    now,
    refs,
  );
  expect(res.ok).toBe(true);
}

/** Publica cabeçalho ou rodapé direto pelo repositório (as rotas do layout são de outra tarefa). */
function publishGlobalDoc(s: Setup, key: "header" | "footer", doc: unknown) {
  const { repo, content, t } = s;
  const g = repo.global(key);
  if (!g) throw new Error(`sem ${key}`);
  const now = t.clock.now().toISOString();
  const refs = content.refTargets(doc as Parameters<typeof content.refTargets>[0]);
  expect(repo.updateGlobalDraft(key, g.version, JSON.stringify(doc), null, now, refs)).toBe(true);
  const res = repo.publishGlobal(key, { version: g.version + 1, draftRev: g.draft_rev + 1 }, null, now, refs);
  expect(res.ok).toBe(true);
}

/** Versão gravada direto na tabela e tornada a publicada (documentos que o serviço recusaria). */
function forceLiveVersion(t: TestApp, pageId: number, doc: unknown, loginOnly = false): number {
  const c = t.db.get();
  const n =
    (
      c
        .prepare("SELECT coalesce(max(number), 0) AS n FROM site_page_versions WHERE page_id = ?")
        .get(pageId) as {
        n: number;
      }
    ).n + 1;
  const res = c
    .prepare(
      `INSERT INTO site_page_versions (page_id, number, title, login_only, doc, rev, created_by, created_at)
       VALUES (?, ?, 'Forçada', ?, ?, 1, NULL, ?)`,
    )
    .run(pageId, n, loginOnly ? 1 : 0, JSON.stringify(doc), t.clock.now().toISOString());
  const versionId = Number(res.lastInsertRowid);
  c.prepare("UPDATE site_pages SET live_version_id = ? WHERE id = ?").run(versionId, pageId);
  return versionId;
}

function insertImage(t: TestApp): number {
  const res = t.db
    .get()
    .prepare(
      `INSERT INTO site_images (sha256, mime, ext, bytes, width, height, version, uploaded_by, uploaded_at)
       VALUES (?, 'image/png', 'png', 10, 640, 480, 1, NULL, ?)`,
    )
    .run(SHA, t.clock.now().toISOString());
  return Number(res.lastInsertRowid);
}

async function get(t: TestApp, path: string, session?: TestSession) {
  const res = await t.request("GET", path, { session });
  const body = (await res.json()) as Record<string, unknown>;
  return { res, body };
}

/** Folha servida fora de `/api` (com a sessão, quando dada). */
async function fetchSheet(t: TestApp, url: string, session?: TestSession) {
  const headers = new Headers();
  if (session) headers.set("cookie", `nexhub_session=${session.token}`);
  return t.app.request(`http://127.0.0.1:8020${url}`, { headers });
}

type ShownNode = { id: string; type: string; props: Record<string, unknown>; children?: ShownNode[] };

/** Filhos da primeira coluna da primeira seção do documento exibido. */
function columnItems(doc: unknown): ShownNode[] {
  const nodes = (doc as { nodes: ShownNode[] }).nodes;
  const items = nodes[0]?.children?.[0]?.children;
  if (!items) throw new Error("documento sem coluna");
  return items;
}

const leafPage = (label: string, pageId: number): NavLeaf => ({
  id: nodeId("nav"),
  label,
  link: { kind: "page", pageId },
});

// ------------------------------------------------------------------ /public/chrome

describe("GET /public/chrome", () => {
  it("menu filtrado: sem despublicadas, excluídas e rascunhos; restritas só com sessão; grupos vazios saem", async () => {
    const s = await setup();
    const { t } = s;
    const pub = await makePage(s, "servicos");
    const restricted = await makePage(s, "intranet", { loginOnly: true });
    const draft = await makePage(s, "rascunho", { publish: false });
    const gone = await makePage(s, "antiga");
    const deleted = await makePage(s, "apagada");
    const home = s.repo.homePage()?.id ?? 0;
    publishNav(s, {
      v: 1,
      items: [
        leafPage("Serviços", pub),
        { id: nodeId("nav"), label: "Restrito", children: [leafPage("Intranet", restricted)] },
        {
          id: nodeId("nav"),
          label: "Some",
          children: [leafPage("Rascunho", draft), leafPage("Antiga", gone)],
        },
        leafPage("Apagada", deleted),
        { id: nodeId("nav"), label: "Portal", link: { kind: "url", href: "https://exemplo.gov.br" } },
        leafPage("Início", home),
      ],
    });
    await unpublish(s, gone);
    await remove(s, deleted);

    const anon = await get(t, "/public/chrome");
    expect(anon.res.status).toBe(200);
    expect(anon.res.headers.get("vary")).toMatch(/cookie/i);
    expect(anon.body.nav).toEqual([
      { id: expect.any(String), label: "Serviços", link: { kind: "page", pageId: pub, slug: "servicos" } },
      { id: expect.any(String), label: "Portal", link: { kind: "url", href: "https://exemplo.gov.br" } },
      {
        id: expect.any(String),
        label: "Início",
        link: { kind: "page", pageId: home, slug: SEED_HOME_SLUG, home: true },
      },
    ]);

    const site = await t.userSession({ channel: "site" });
    const withSession = await get(t, "/public/chrome", site);
    const labels = (withSession.body.nav as Array<{ label: string }>).map((i) => i.label);
    expect(labels).toEqual(["Serviços", "Restrito", "Portal", "Início"]);
    expect((withSession.body.nav as Array<Record<string, unknown>>)[1]).toMatchObject({
      label: "Restrito",
      children: [{ label: "Intranet", link: { kind: "page", pageId: restricted, slug: "intranet" } }],
    });

    // sessão do painel também vale; troca de senha pendente conta como visitante
    const panel = await t.userSession();
    expect(((await get(t, "/public/chrome", panel)).body.nav as unknown[]).length).toBe(4);
    const pending = await t.userSession({ channel: "site", mustChangePassword: true });
    expect(((await get(t, "/public/chrome", pending)).body.nav as unknown[]).length).toBe(3);
  });

  it("cabeçalho e rodapé publicados, resolvidos, e styles com os endereços das folhas servidas", async () => {
    const { t } = await setup();
    const { res, body } = await get(t, "/public/chrome");
    expect(res.status).toBe(200);
    expect(body.header).toMatchObject({ format: 1, scope: "header" });
    expect(body.footer).toMatchObject({ format: 1, scope: "footer" });
    expect(JSON.stringify(body.header)).toContain("SiteLogo");
    const styles = body.styles as Record<string, string>;
    expect(styles.theme).toMatch(CSS_RE("theme"));
    expect(styles.header).toMatch(CSS_RE("header"));
    expect(styles.footer).toMatch(CSS_RE("footer"));
    for (const url of Object.values(styles)) expect((await fetchSheet(t, url)).status).toBe(200);
  });

  it("links de cabeçalho e rodapé resolvidos para quem vê; folha do cabeçalho acompanha a versão publicada", async () => {
    const s = await setup();
    const { t } = s;
    const pub = await makePage(s, "servicos");
    const restricted = await makePage(s, "intranet", { loginOnly: true });
    const before = ((await get(t, "/public/chrome")).body.styles as Record<string, string>).header;
    publishGlobalDoc(
      s,
      "header",
      headerDoc([
        sectionNode([
          [
            linkBarNode("Acesso", [
              { label: "Serviços", link: pageLink(pub) },
              { label: "Intranet", link: pageLink(restricted) },
            ]),
          ],
        ]),
      ]),
    );
    publishGlobalDoc(
      s,
      "footer",
      footerDoc([
        sectionNode([[linkBarNode("Rodapé", [{ label: "Intranet", link: pageLink(restricted) }])]]),
      ]),
    );

    const linksOf = (doc: unknown) => {
      const out: unknown[] = [];
      JSON.stringify(doc, (k, v) => {
        if (k === "link") out.push(v);
        return v;
      });
      return out;
    };
    const anon = await get(t, "/public/chrome");
    expect(linksOf(anon.body.header)).toEqual([
      { kind: "page", pageId: pub, slug: "servicos" },
      { kind: "unavailable" },
    ]);
    expect(linksOf(anon.body.footer)).toEqual([{ kind: "unavailable" }]);
    const styles = anon.body.styles as Record<string, string>;
    expect(styles.header).toMatch(CSS_RE("header"));
    expect(styles.header).not.toBe(before);

    const site = await t.userSession({ channel: "site" });
    const withSession = await get(t, "/public/chrome", site);
    expect(linksOf(withSession.body.header)[1]).toEqual({
      kind: "page",
      pageId: restricted,
      slug: "intranet",
    });
    expect(linksOf(withSession.body.footer)).toEqual([
      { kind: "page", pageId: restricted, slug: "intranet" },
    ]);
  });

  it("loginAvailable acompanha a demanda; session vem mesmo com o login desligado", async () => {
    const s = await setup();
    const { t } = s;
    const anon = await get(t, "/public/chrome");
    expect(anon.body.loginAvailable).toBe(false);
    expect(anon.body.session).toBeNull();

    // sessão do painel com o login do site desligado: o botão Sair continua disponível
    const panel = await t.userSession();
    const withPanel = await get(t, "/public/chrome", panel);
    expect(withPanel.body.loginAvailable).toBe(false);
    expect(withPanel.body.session).toEqual({ displayName: panel.user.displayName });

    await makePage(s, "intranet", { loginOnly: true });
    expect((await get(t, "/public/chrome")).body.loginAvailable).toBe(true);

    // nunca permissões, id ou perfil
    const site = await t.userSession({ channel: "site" });
    const withSite = await get(t, "/public/chrome", site);
    expect(withSite.body.session).toEqual({ displayName: site.user.displayName });
    expect(Object.keys(withSite.body).sort()).toEqual(
      ["footer", "header", "loginAvailable", "nav", "session", "styles"].sort(),
    );
  });

  it("fica fora das faixas de IP do painel", async () => {
    const t = await createTestApp({ remoteAddress: "203.0.113.9" });
    expect((await t.request("GET", "/public/chrome")).status).toBe(200);
    // o painel continua sob as faixas
    expect((await t.request("GET", "/auth/csrf")).status).toBe(403);
  });
});

// ------------------------------------------------------------------ /public/pages/home

describe("GET /public/pages/home", () => {
  it("a página inicial publicada, para todos; nunca 401", async () => {
    const { t } = await setup();
    const anon = await get(t, "/public/pages/home");
    expect(anon.res.status).toBe(200);
    expect(anon.res.headers.get("vary")).toMatch(/cookie/i);
    expect(anon.body.page).toMatchObject({
      slug: SEED_HOME_SLUG,
      title: SEED_HOME_TITLE,
      isHome: true,
      loginOnly: false,
      doc: { format: 1, scope: "page" },
    });
    const page = anon.body.page as { styles: { page: string }; publishedAt: unknown };
    expect(page.styles.page).toMatch(CSS_RE("page"));
    expect(page.publishedAt === null || typeof page.publishedAt === "string").toBe(true);

    const pending = await t.userSession({ channel: "site", mustChangePassword: true });
    expect((await get(t, "/public/pages/home", pending)).res.status).toBe(200);
  });

  it("mesmo com a versão publicada restrita (invariante violada), sem login dá 404, não 401", async () => {
    const s = await setup();
    const { t, repo } = s;
    const home = repo.homePage();
    if (!home) throw new Error("sem inicial");
    forceLiveVersion(t, home.id, docWith("Segredo"), true);
    const anon = await get(t, "/public/pages/home");
    expect(anon.res.status).toBe(404);
    expect(JSON.stringify(anon.body)).not.toContain("Segredo");
    const pending = await t.userSession({ channel: "site", mustChangePassword: true });
    expect((await get(t, "/public/pages/home", pending)).res.status).toBe(404);
    const site = await t.userSession({ channel: "site" });
    expect((await get(t, "/public/pages/home", site)).res.status).toBe(200);
  });
});

// ------------------------------------------------------------------ /public/pages/:slug

describe("GET /public/pages/:slug", () => {
  it("publicada: página com doc resolvido, styles e Vary: Cookie", async () => {
    const s = await setup();
    const id = await makePage(s, "servicos", { title: "Serviços" });
    const { res, body } = await get(s.t, "/public/pages/servicos");
    expect(res.status).toBe(200);
    expect(res.headers.get("vary")).toMatch(/cookie/i);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.page).toMatchObject({
      id,
      slug: "servicos",
      title: "Serviços",
      loginOnly: false,
      isHome: false,
      publishedAt: expect.any(String),
    });
    expect(JSON.stringify((body.page as { doc: unknown }).doc)).toContain("Conteúdo de servicos");
    const url = (body.page as { styles: { page: string } }).styles.page;
    expect(url).toMatch(CSS_RE("page"));
    expect((await fetchSheet(s.t, url)).status).toBe(200);
  });

  it("404 idêntico para inexistente, rascunho, despublicada, excluída e endereço inválido, com e sem sessão", async () => {
    const s = await setup();
    const { t } = s;
    await makePage(s, "rascunho", { publish: false });
    await unpublish(s, await makePage(s, "antiga"));
    await remove(s, await makePage(s, "apagada"));
    const panelAdmin = s.t.loginAs(s.admin.user);
    const site = await t.userSession({ channel: "site" });

    const bodies = new Set<string>();
    for (const slug of ["nao-existe", "rascunho", "antiga", "apagada", "Inválido_", "a"]) {
      for (const session of [undefined, panelAdmin, site]) {
        const { res, body } = await get(t, `/public/pages/${encodeURIComponent(slug)}`, session);
        expect(res.status, slug).toBe(404);
        expect(res.headers.get("vary")).toMatch(/cookie/i);
        const { ref: _ref, ...rest } = body.error as Record<string, unknown>;
        bodies.add(JSON.stringify(rest));
      }
    }
    expect(bodies.size).toBe(1);
    expect(JSON.parse([...bodies][0] as string)).toMatchObject({ code: "not_found" });
  });

  it("restrita sem sessão → 401 login_required, sem título nem blocos", async () => {
    const s = await setup();
    await makePage(s, "intranet", { title: "Título Secreto", loginOnly: true, text: "Bloco secreto" });
    const { res, body } = await get(s.t, "/public/pages/intranet");
    expect(res.status).toBe(401);
    expect(res.headers.get("vary")).toMatch(/cookie/i);
    expect(body.error).toMatchObject({ code: "unauthenticated", reason: "login_required" });
    const text = JSON.stringify(body);
    expect(text).not.toContain("Título Secreto");
    expect(text).not.toContain("Bloco secreto");
    expect(body.page).toBeUndefined();
  });

  it("restrita com troca de senha pendente → 401 must_change_password; com sessão válida (site ou painel) → 200", async () => {
    const s = await setup();
    const { t } = s;
    await makePage(s, "intranet", { title: "Intranet", loginOnly: true, text: "Bloco secreto" });

    const pending = await t.userSession({ channel: "site", mustChangePassword: true });
    const refused = await get(t, "/public/pages/intranet", pending);
    expect(refused.res.status).toBe(401);
    expect(refused.body.error).toMatchObject({ code: "unauthenticated", reason: "must_change_password" });
    expect(JSON.stringify(refused.body)).not.toContain("Bloco secreto");

    for (const session of [await t.userSession({ channel: "site" }), await t.userSession()]) {
      const ok = await get(t, "/public/pages/intranet", session);
      expect(ok.res.status).toBe(200);
      expect(ok.body.page).toMatchObject({ title: "Intranet", loginOnly: true });
      const url = (ok.body.page as { styles: { page: string } }).styles.page;
      expect((await fetchSheet(t, url, session)).status).toBe(200);
      expect((await fetchSheet(t, url)).status).toBe(404);
    }
  });

  it("documento migrado, validado e resolvido: nós e estilos inválidos retirados, links e imagens resolvidos", async () => {
    const s = await setup();
    const { t } = s;
    const restricted = await makePage(s, "intranet", { loginOnly: true });
    const draft = await makePage(s, "rascunho", { publish: false });
    const pub = await makePage(s, "servicos");
    const target = await makePage(s, "alvo");
    const imageId = insertImage(t);

    const badStyleId = nodeId();
    const doc = pageDoc([
      sectionNode([
        [
          textNode("Texto bom"),
          textNode("Estilo ruim", { id: badStyleId }),
          buttonNode("Para serviços", pageLink(pub)),
          buttonNode("Para restrita", pageLink(restricted)),
          buttonNode("Para rascunho", pageLink(draft)),
          imageNode(imageId, "Foto"),
        ],
      ]),
    ]);
    // nós inválidos dentro da coluna: tipo desconhecido e chave estranha
    const column = (doc.nodes[0]?.children?.[0] ?? columnNode()) as { children: unknown[] };
    column.children.push({ id: nodeId(), type: "Script", props: { src: "x" } });
    column.children.push({ id: nodeId(), type: "Text", props: {}, onclick: "alert(1)" });
    (doc.types as Record<string, number>).Script = 1;
    // valor de estilo inválido: o nó continua, sem o estilo
    const bad = column.children[1] as Record<string, unknown>;
    bad.style = { text: { color: { hex: "javascript:1" } } };
    forceLiveVersion(t, target, doc);

    const anon = await get(t, "/public/pages/alvo");
    expect(anon.res.status).toBe(200);
    const shown = (anon.body.page as { doc: { nodes: unknown[] } }).doc;
    const items = columnItems(shown);
    expect(items.map((n) => n.type)).toEqual(["Text", "Text", "Button", "Button", "Button", "Image"]);
    expect(JSON.stringify(shown)).not.toContain("Script");
    expect(JSON.stringify(shown)).not.toContain("onclick");
    expect(JSON.stringify(shown.nodes)).not.toContain("javascript");
    expect(items[1]).toMatchObject({ id: badStyleId, type: "Text" });
    expect(items[2]?.props.link).toEqual({ kind: "page", pageId: pub, slug: "servicos" });
    expect(items[3]?.props.link).toEqual({ kind: "unavailable" });
    expect(items[4]?.props.link).toEqual({ kind: "unavailable" });
    expect(items[5]?.props.image).toEqual({
      id: imageId,
      src: `/media/site/${SHA}.png`,
      width: 640,
      height: 480,
    });

    // com sessão válida, o link para a restrita sai resolvido
    const site = await t.userSession({ channel: "site" });
    const withSession = await get(t, "/public/pages/alvo", site);
    const items2 = columnItems((withSession.body.page as { doc: unknown }).doc);
    expect(items2[3]?.props.link).toEqual({ kind: "page", pageId: restricted, slug: "intranet" });
    expect(items2[4]?.props.link).toEqual({ kind: "unavailable" });
  });

  it("documento com tipo gravado numa versão mais nova: a página abre e os nós desse tipo saem", async () => {
    const s = await setup();
    const { t } = s;
    const id = await makePage(s, "futura");
    const doc = pageDoc([sectionNode([[textNode("Texto que fica"), buttonNode("Botão do futuro")]])]);
    // backup de instalação mais nova: Button numa versão que este servidor não conhece
    (doc.types as Record<string, number>).Button = 99;
    forceLiveVersion(t, id, doc);

    const { res, body } = await get(t, "/public/pages/futura");
    expect(res.status).toBe(200);
    const shown = (body.page as { doc: unknown }).doc;
    expect(columnItems(shown).map((n) => n.type)).toEqual(["Text"]);
    expect(JSON.stringify(shown)).toContain("Texto que fica");
    expect(JSON.stringify(shown)).not.toContain("Botão do futuro");
  });

  it("fica fora das faixas de IP do painel", async () => {
    const t = await createTestApp({ remoteAddress: "203.0.113.9" });
    expect((await t.request("GET", "/public/pages/home")).status).toBe(200);
  });
});
