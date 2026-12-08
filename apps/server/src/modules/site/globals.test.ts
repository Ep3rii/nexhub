import { readFileSync } from "node:fs";
import type { DocNode } from "@nexhub/shared/site/doc";
import type { NavDoc, NavItem, NavLeaf } from "@nexhub/shared/site/nav";
import { unresolveDoc } from "@nexhub/shared/site/unresolve";
import { describe, expect, it } from "vitest";
import { createTestApp, type GrantSpec, type TestSession } from "../../../test/helpers/app.ts";
import {
  buildDoc,
  buttonNode,
  footerContactsNode,
  gridNode,
  imageNode,
  linkBarNode,
  navDoc,
  nodeId,
  pageDoc,
  pageLink,
  sectionNode,
  siteLogoNode,
  tableNode,
  textNode,
  themeDoc,
  typesOf,
} from "../../../test/helpers/site-docs.ts";
import { EDIT_SESSION_INACTIVITY_MS } from "./edit-sessions.ts";
import { createGlobalsService } from "./globals.service.ts";
import { IMAGE_GC_JOB_ID, IMAGE_UNUSED_DAYS } from "./images/gc.ts";
import { siteInternals } from "./index.ts";
import { createPagesService } from "./pages.service.ts";
import { DOC_BODY_LIMIT_BYTES } from "./routes.ts";

/**
 * T111: `GET /site/globals/:key`, `PUT …/draft` e `POST …/publish` do menu, do cabeçalho e do
 * rodapé (contracts/api.md, "Menu, cabeçalho, rodapé e tema"), pela API. O tema entra com as rotas
 * dele.
 */

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;

const NAV = "/site/globals/nav";

const urlLeaf = (label: string): NavLeaf => ({
  id: nodeId("nav"),
  label,
  link: { kind: "url", href: "https://exemplo.gov.br" },
});
const pageLeaf = (label: string, pageId: number): NavLeaf => ({
  id: nodeId("nav"),
  label,
  link: { kind: "page", pageId },
});
const group = (label: string, children: NavLeaf[]): NavItem => ({ id: nodeId("nav"), label, children });
const menu = (...items: NavItem[]): NavDoc => ({ v: 1, items });

async function setup(key: "nav" | "header" | "footer" = "nav") {
  const path = `/site/globals/${key}`;
  const t = await createTestApp();
  const { repo } = siteInternals(t.ctx);
  const pages = createPagesService(t.ctx);
  const user = await t.createUser({ role: "admin", username: "chefe" });
  const admin = t.loginAs(user);
  const actor = { user, ip: "127.0.0.1" };

  async function call(method: string, path: string, body?: unknown, session: TestSession | null = admin) {
    const res = await t.request(method, path, {
      ...(session ? { session } : {}),
      ...(body !== undefined ? { body } : {}),
    });
    return { status: res.status, body: (await res.json()) as Json };
  }
  async function ok(method: string, path: string, body?: unknown, session?: TestSession | null) {
    const res = await call(method, path, body, session);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  }
  const version = () => repo.global(key)?.version ?? 0;
  const save = (doc: unknown, extra: Json = {}, session?: TestSession) =>
    ok("PUT", `${path}/draft`, { doc, version: version(), ...extra }, session);
  const publish = () =>
    ok("POST", `${path}/publish`, { version: version(), draftRev: repo.global(key)?.draft_rev });

  async function page(slug: string, o: { loginOnly?: boolean; publish?: boolean } = {}): Promise<number> {
    const { id } = await pages.create(actor, { title: `Página ${slug}`, slug });
    const loginOnly = o.loginOnly ?? false;
    const s = await pages.saveDraft(actor, id, { title: slug, loginOnly, doc: pageDoc(), version: 1 });
    if (o.publish !== false) await pages.publish(actor, id, { version: s.version, draftRev: s.rev });
    return id;
  }
  async function unpublish(id: number) {
    await pages.unpublish(actor, id, repo.page(id)?.version ?? 0);
  }
  async function remove(id: number) {
    await pages.delete(actor, id, repo.page(id)?.version ?? 0);
  }

  function events(action: string, outcome = "success"): Json[] {
    const rows = t.db
      .get()
      .prepare(
        "SELECT username, resource, item_id, summary FROM audit_events WHERE action = ? AND outcome = ? ORDER BY id",
      )
      .all(action, outcome) as Array<{ summary: string | null }>;
    return rows.map((r) => ({ ...r, summary: r.summary ? JSON.parse(r.summary) : null }));
  }
  const sessions = () =>
    t.db
      .get()
      .prepare(
        "SELECT token, saves, close_reason FROM site_edit_sessions WHERE target_kind = 'global' AND target_key = ? ORDER BY id",
      )
      .all(key) as Array<{ token: string; saves: number; close_reason: string | null }>;

  const globals = createGlobalsService(t.ctx);
  return {
    t,
    repo,
    user,
    actor,
    globals,
    call,
    ok,
    version,
    save,
    publish,
    page,
    unpublish,
    remove,
    events,
    sessions,
  };
}

describe("menu: ler e salvar", () => {
  it("GET devolve o menu vazio da semente, já publicado", async () => {
    const { ok } = await setup();
    expect(await ok("GET", NAV)).toEqual({
      key: "nav",
      draft: { doc: { v: 1, items: [] }, rev: 1 },
      live: {
        number: 1,
        rev: 1,
        doc: { v: 1, items: [] },
        publishedAt: expect.any(String),
        publishedBy: null,
      },
      warnings: [],
      version: 1,
    });
  });

  it("salvar manual grava o rascunho, a autoria e o evento; o publicado não muda", async () => {
    const { t, repo, user, ok, save, events } = await setup();
    t.clock.advance(60_000);
    const doc = navDoc();
    const at = t.clock.now().toISOString();
    expect(await save(doc)).toEqual({ version: 2, rev: 2, savedAt: at, warnings: [] });
    expect(repo.global("nav")).toMatchObject({ updated_by: user.id, updated_at: at, live_rev: 1 });
    const got = await ok("GET", NAV);
    expect(got.draft).toEqual({ doc, rev: 2 });
    expect(got.live.doc).toEqual({ v: 1, items: [] });
    expect(events("site.nav.update")).toEqual([
      {
        username: "chefe",
        resource: "site.navigation",
        item_id: "nav",
        summary: { rev: 2, origem: "manual" },
      },
    ]);
  });

  it("version desatualizado → 409 version_mismatch, sem gravar", async () => {
    const { repo, call, save, events } = await setup();
    await save(navDoc());
    const res = await call("PUT", `${NAV}/draft`, { doc: menu(), version: 1 });
    expect([res.status, res.body.error.reason]).toEqual([409, "version_mismatch"]);
    expect(repo.global("nav")?.draft_rev).toBe(2);
    expect(events("site.nav.update")).toHaveLength(1);
  });

  it("salvamento automático grava um evento por sessão de edição", async () => {
    const { t, save, publish, events, sessions } = await setup();
    const auto = { autosave: true };
    await save(navDoc(), auto);
    t.clock.advance(30_000);
    await save(navDoc(), auto);
    await save(navDoc(), auto);
    expect(sessions()).toMatchObject([{ saves: 3, close_reason: null }]);
    expect(events("site.nav.update").map((e) => e.summary)).toEqual([
      { rev: 2, origem: "auto", sessao: sessions()[0]?.token },
    ]);

    // o Salvar manual encerra a sessão; o automático seguinte abre outra
    await save(navDoc());
    await save(navDoc(), auto);
    // sem salvar por mais de 30 min: sessão vencida, evento novo
    t.clock.advance(EDIT_SESSION_INACTIVITY_MS + 1000);
    await save(navDoc(), auto);
    await publish();
    expect(sessions().map((s) => s.close_reason)).toEqual(["manual_save", "inactivity", "publish"]);
    expect(events("site.nav.update").map((e) => [e.summary.origem, e.summary.rev])).toEqual([
      ["auto", 2],
      ["manual", 5],
      ["auto", 6],
      ["auto", 7],
    ]);
  });

  it("cada pessoa tem a própria sessão de edição", async () => {
    const { t, save, events } = await setup();
    const other = t.loginAs(await t.createUser({ role: "admin", username: "outra" }));
    await save(navDoc(), { autosave: true });
    await save(navDoc(), { autosave: true }, other);
    await save(navDoc(), { autosave: true });
    expect(events("site.nav.update").map((e) => e.username)).toEqual(["chefe", "outra"]);
  });

  it("o Salvar manual encerra só a sessão da própria pessoa; publicar encerra a de todas", async () => {
    const { t, save, publish, sessions } = await setup();
    const other = t.loginAs(await t.createUser({ role: "admin", username: "outra" }));
    await save(navDoc(), { autosave: true });
    await save(navDoc(), { autosave: true }, other);
    await save(navDoc());
    expect(sessions().map((s) => s.close_reason)).toEqual(["manual_save", null]);
    await publish();
    expect(sessions().map((s) => s.close_reason)).toEqual(["manual_save", "publish"]);
  });
});

// As chamadas simultâneas leem a mesma linha antes do primeiro `await`: só a transação as separa.
describe("menu: concorrência e transação", () => {
  const reasons = (results: PromiseSettledResult<unknown>[]) =>
    results.map((r) => (r.status === "fulfilled" ? "ok" : (r.reason as Json).reason));

  it("dois salvamentos com a mesma version: um grava, o outro recebe 409 sem sessão nem evento", async () => {
    const s = await setup();
    const id = await s.page("perdida");
    const first = navDoc();
    const results = await Promise.allSettled([
      s.globals.saveDraft(s.actor, "nav", { doc: first, version: 1 }),
      s.globals.saveDraft(s.actor, "nav", { doc: menu(pageLeaf("X", id)), version: 1, autosave: true }),
    ]);
    expect(reasons(results)).toEqual(["ok", "version_mismatch"]);
    expect(s.repo.global("nav")).toMatchObject({
      draft_doc: JSON.stringify(first),
      draft_rev: 2,
      version: 2,
    });
    expect(s.repo.incomingPageRefs(id)).toEqual([]);
    expect(s.sessions()).toEqual([]);
    expect(s.events("site.nav.update")).toHaveLength(1);
  });

  it("salvamento durante a publicação → 409 rev_mismatch, nada publicado", async () => {
    const s = await setup();
    const results = await Promise.allSettled([
      s.globals.saveDraft(s.actor, "nav", { doc: navDoc(), version: 1 }),
      s.globals.publish(s.actor, "nav", { version: 1, draftRev: 1 }),
    ]);
    expect(reasons(results)).toEqual(["ok", "rev_mismatch"]);
    expect(s.repo.liveGlobal("nav")?.number).toBe(1);
    expect(s.events("site.nav.publish")).toEqual([]);
  });

  it("a leitura durante uma publicação devolve um estado só", async () => {
    const s = await setup();
    const [, got] = await Promise.all([
      s.globals.publish(s.actor, "nav", { version: 1, draftRev: 1 }),
      s.globals.get("nav"),
    ]);
    expect([got.version, got.live?.number]).toEqual([1, 1]);
  });

  it("falha ao gravar a auditoria desfaz o salvamento e a publicação", async () => {
    const s = await setup();
    const id = await s.page("alvo");
    s.t.db.get().exec(
      `CREATE TEMP TRIGGER falha_auditoria BEFORE INSERT ON main.audit_events WHEN NEW.action LIKE 'site.nav.%'
         BEGIN SELECT RAISE(ABORT, 'falha de teste'); END`,
    );
    const before = s.repo.global("nav");
    const doc = menu(pageLeaf("Alvo", id));
    for (const autosave of [false, true]) {
      await expect(s.globals.saveDraft(s.actor, "nav", { doc, version: 1, autosave })).rejects.toThrow(
        "falha de teste",
      );
    }
    await expect(s.globals.publish(s.actor, "nav", { version: 1, draftRev: 1 })).rejects.toThrow(
      "falha de teste",
    );
    expect(s.repo.global("nav")).toEqual(before);
    expect(s.repo.globalVersions("nav")).toHaveLength(1);
    expect(s.repo.incomingPageRefs(id)).toEqual([]);
    expect(s.sessions()).toEqual([]);
  });
});

describe("menu: limites e validação", () => {
  it("aceita 50 itens no total (grupos e subitens contam) e recusa 51", async () => {
    const { call, save, version, repo } = await setup();
    const leaves = (n: number) => Array.from({ length: n }, (_, i) => urlLeaf(`Item ${i}`));
    await save(menu(group("Grupo", leaves(20)), ...leaves(29)));
    const res = await call("PUT", `${NAV}/draft`, {
      doc: menu(group("Grupo", leaves(20)), ...leaves(30)),
      version: version(),
    });
    expect([res.status, res.body.error.reason]).toEqual([400, "content_invalid"]);
    expect(res.body.error.fields).toEqual([
      { path: "items", message: "O menu aceita no máximo 50 itens (há 51)." },
    ]);
    expect(repo.global("nav")?.draft_rev).toBe(2);
  });

  it("recusa o 3º nível e aponta o item", async () => {
    const { call } = await setup();
    const inner = group("Dentro", [urlLeaf("Fundo")]) as unknown as NavLeaf;
    const doc = menu(urlLeaf("Primeiro"), group("Fora", [urlLeaf("Ok"), inner]));
    const res = await call("PUT", `${NAV}/draft`, { doc, version: 1 });
    expect([res.status, res.body.error.reason]).toEqual([400, "content_invalid"]);
    expect(res.body.error.fields).toEqual([
      { path: "items[1].children[1]", message: expect.stringContaining("2 níveis") },
    ]);
  });

  it("o erro aponta o item e o campo, no item e no subitem", async () => {
    const { call } = await setup();
    const bad = { ...urlLeaf("x"), link: { kind: "url", href: "javascript:alert(1)" } } as NavLeaf;
    const noLink = { id: nodeId("nav"), label: "Sem destino" } as unknown as NavLeaf;
    const doc = menu(urlLeaf(""), group("Grupo", [urlLeaf("Ok"), bad]), noLink, group("Vazio", []));
    const res = await call("PUT", `${NAV}/draft`, { doc, version: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([
      { path: "items[0]", field: "label", message: "Preencha este campo." },
      { path: "items[1].children[1]", field: "link.href", message: expect.stringContaining("https://") },
      { path: "items[2]", field: "link", message: "Escolha uma página ou informe um link externo." },
      { path: "items[3]", field: "children", message: "O grupo precisa de ao menos um item." },
    ]);
  });

  it("itens que não são objetos → 400, nunca erro interno", async () => {
    const { call } = await setup();
    for (const doc of [{}, { v: 1, items: "x" }, { v: 1, items: [null, 3] }, { v: 2, items: [] }]) {
      const res = await call("PUT", `${NAV}/draft`, { doc, version: 1 });
      expect([res.status, res.body.error.reason], JSON.stringify(doc)).toEqual([400, "content_invalid"]);
    }
  });

  it("o corpo do rascunho aceita até 1,25 MiB", async () => {
    const { call } = await setup();
    const body = (bytes: number) => ({ doc: menu(), version: 1, pad: "x".repeat(bytes) });
    expect((await call("PUT", `${NAV}/draft`, body(DOC_BODY_LIMIT_BYTES - 1000))).status).toBe(400);
    expect((await call("PUT", `${NAV}/draft`, body(DOC_BODY_LIMIT_BYTES))).status).toBe(413);
  });
});

describe("menu: páginas indisponíveis e referências", () => {
  it("avisa sobre página despublicada, excluída e nunca publicada; a restrita não é indisponível", async () => {
    const s = await setup();
    const open = await s.page("aberta");
    const restricted = await s.page("restrita", { loginOnly: true });
    const off = await s.page("despublicada");
    const gone = await s.page("excluida");
    const draft = await s.page("rascunho", { publish: false });
    await s.unpublish(off);
    await s.remove(gone);
    const saved = await s.save(
      menu(
        pageLeaf("Aberta", open),
        pageLeaf("Fora", off),
        group("Grupo", [pageLeaf("Restrita", restricted), pageLeaf("Excluída", gone)]),
        pageLeaf("Rascunho", draft),
      ),
    );
    const broken = (path: string) => ({
      path,
      kind: "broken_link",
      message: expect.stringContaining("página indisponível"),
    });
    const expected = [broken("items[1]"), broken("items[2].children[1]"), broken("items[3]")];
    expect(saved.warnings).toEqual(expected);
    expect((await s.ok("GET", NAV)).warnings).toEqual(expected);
    // só avisa: o menu pode ser publicado assim
    await s.publish();
  });

  it("as referências do rascunho e da versão publicada acompanham cada gravação", async () => {
    const s = await setup();
    const a = await s.page("pagina-a");
    const b = await s.page("pagina-b");
    const where = (id: number) =>
      s.repo
        .incomingPageRefs(id)
        .filter((r) => r.kind === "nav")
        .map((r) => r.where)
        .sort();

    await s.save(menu(pageLeaf("A", a), group("G", [pageLeaf("A de novo", a)])));
    expect([where(a), where(b)]).toEqual([["draft"], []]);
    await s.publish();
    expect([where(a), where(b)]).toEqual([["draft", "live"], []]);
    await s.save(menu(pageLeaf("B", b)));
    expect([where(a), where(b)]).toEqual([["live"], ["draft"]]);
    await s.publish();
    expect([where(a), where(b)]).toEqual([[], ["draft", "live"]]);

    const live = s.repo.liveGlobal("nav");
    const rows = s.t.db
      .get()
      .prepare(
        `SELECT source_kind, source_id, source_key, target_kind FROM site_refs
         WHERE source_key = 'nav' AND target_id = ? ORDER BY source_kind`,
      )
      .all(b)
      .map((r) => ({ ...r }));
    expect(rows).toEqual([
      { source_kind: "global_draft", source_id: 0, source_key: "nav", target_kind: "page" },
      { source_kind: "global_version", source_id: live?.id, source_key: "nav", target_kind: "page" },
    ]);
  });
});

describe("menu: publicar", () => {
  it("publica o rascunho como versão nova, com autoria e evento", async () => {
    const s = await setup();
    const doc = navDoc();
    await s.save(doc);
    expect(await s.publish()).toEqual({ version: 3, liveVersion: 2 });
    expect((await s.ok("GET", NAV)).live).toEqual({
      number: 2,
      rev: 2,
      doc,
      publishedAt: s.t.clock.now().toISOString(),
      publishedBy: { id: s.user.id, displayName: s.user.displayName },
    });
    expect(s.repo.global("nav")).toMatchObject({ live_rev: 2, published_by: s.user.id });
    expect(s.events("site.nav.publish")).toEqual([
      {
        username: "chefe",
        resource: "site.navigation",
        item_id: "nav",
        summary: { versao: 2, rev: 2 },
      },
    ]);
  });

  it("confere draftRev, depois version, depois o documento", async () => {
    const s = await setup();
    await s.save(navDoc());
    // rascunho inválido gravado por fora: só a última verificação o alcança
    s.t.db
      .get()
      .prepare("UPDATE site_globals SET draft_doc = ? WHERE key = 'nav'")
      .run(JSON.stringify({ v: 1, items: [{ id: "x" }] }));
    const attempt = async (version: number, draftRev: number) => {
      const res = await s.call("POST", `${NAV}/publish`, { version, draftRev });
      return [res.status, res.body.error.reason];
    };
    expect(await attempt(99, 99)).toEqual([409, "rev_mismatch"]);
    expect(await attempt(99, 2)).toEqual([409, "version_mismatch"]);
    expect(await attempt(2, 2)).toEqual([400, "content_invalid"]);
    expect(s.repo.liveGlobal("nav")?.number).toBe(1);
    expect(s.events("site.nav.publish")).toEqual([]);
  });

  it("guarda no máximo 50 versões publicadas e apaga as referências das podadas", async () => {
    const s = await setup();
    const id = await s.page("alvo");
    await s.save(menu(pageLeaf("Alvo", id)));
    for (let n = 2; n <= 52; n++) expect((await s.publish()).liveVersion).toBe(n);
    const numbers = s.repo.globalVersions("nav").map((v) => v.number);
    expect([numbers.length, numbers[0], numbers.at(-1)]).toEqual([50, 52, 3]);
    expect(s.repo.liveGlobal("nav")?.number).toBe(52);
    const refs = s.t.db
      .get()
      .prepare(
        "SELECT count(*) AS n FROM site_refs WHERE source_kind = 'global_version' AND source_key = 'nav'",
      )
      .get() as { n: number };
    expect(refs.n).toBe(50);
  });
});

describe("menu: permissões", () => {
  it("cada ação exige a permissão dela em site.navigation; site.layout não serve", async () => {
    const s = await setup();
    const calls = {
      view: () => ["GET", NAV, undefined] as const,
      edit: () => ["PUT", `${NAV}/draft`, { doc: menu(), version: s.version() }] as const,
      publish: () =>
        [
          "POST",
          `${NAV}/publish`,
          { version: s.version(), draftRev: s.repo.global("nav")?.draft_rev },
        ] as const,
    };
    const actions = ["view", "edit", "publish"] as const;
    const layout: GrantSpec[] = actions.map((action) => ({ resource: "site.layout", action, scope: "all" }));
    const status = async (session: TestSession | null, action: (typeof actions)[number]) => {
      const [method, path, body] = calls[action]();
      return (await s.call(method, path, body, session)).status;
    };
    for (const granted of actions) {
      const session = await s.t.userSession({
        role: [...layout, { resource: "site.navigation", action: granted, scope: "all" }],
      });
      for (const action of actions) {
        expect(await status(session, action), `${granted} → ${action}`).toBe(action === granted ? 200 : 403);
      }
    }
    for (const action of actions) {
      expect(s.events(`site.navigation.${action}`, "denied")).toHaveLength(2);
      expect(await status(null, action)).toBe(401);
    }
  });
});

describe("menu: site público e pré-visualização", () => {
  const labels = (nav: Json[]) =>
    nav.map((i) => (i.children ? [i.label, ...i.children.map((c: Json) => c.label)] : i.label));

  it("o menu publicado chega a GET /public/chrome, sem os itens de página indisponível", async () => {
    const s = await setup();
    const open = await s.page("aberta");
    const restricted = await s.page("restrita", { loginOnly: true });
    const off = await s.page("despublicada");
    const chrome = async (session: TestSession | null) =>
      labels((await s.ok("GET", "/public/chrome", undefined, session)).nav);

    await s.save(
      menu(
        group("Grupo", [pageLeaf("Aberta", open), pageLeaf("Fora", off)]),
        group("Só fora", [pageLeaf("Fora 2", off)]),
        pageLeaf("Restrita", restricted),
        urlLeaf("Externo"),
      ),
    );
    expect(await chrome(null)).toEqual([]);
    await s.publish();
    expect(await chrome(null)).toEqual([["Grupo", "Aberta", "Fora"], ["Só fora", "Fora 2"], "Externo"]);
    await s.unpublish(off);
    expect(await chrome(null)).toEqual([["Grupo", "Aberta"], "Externo"]);
    const reader = await s.t.userSession({ role: [], channel: "site" });
    expect(await chrome(reader)).toEqual([["Grupo", "Aberta"], "Restrita", "Externo"]);
  });

  it("a pré-visualização usa o menu em rascunho só com view em site.navigation", async () => {
    const s = await setup();
    await s.save(menu(urlLeaf("Publicado")));
    await s.publish();
    await s.save(menu(urlLeaf("Rascunho")));
    // rodapé em rascunho diferente do publicado, para separar os dois recursos
    const footer = s.repo.global("footer");
    const draft = { ...JSON.parse(footer?.draft_doc ?? "{}"), nodes: [] };
    const at = s.t.clock.now().toISOString();
    s.repo.updateGlobalDraft("footer", footer?.version ?? 0, JSON.stringify(draft), null, at, []);

    const preview = async (globals: "draft" | "live", session?: TestSession) => {
      const body = { target: "page", doc: pageDoc(), globals };
      const res = await s.ok("POST", "/site/preview", body, session);
      return {
        nav: labels(res.nav),
        footerDraft: res.footer.nodes.length === 0,
        liveOnly: res.warnings.some((w: Json) => w.kind === "globals_live_only"),
      };
    };
    const withView = (...resources: string[]) =>
      s.t.userSession({
        role: ["site.pages", ...resources].map((resource) => ({ resource, action: "view", scope: "all" })),
      });

    expect(await preview("draft")).toEqual({ nav: ["Rascunho"], footerDraft: true, liveOnly: false });
    expect(await preview("live")).toEqual({ nav: ["Publicado"], footerDraft: false, liveOnly: false });
    expect(await preview("draft", await withView("site.navigation"))).toEqual({
      nav: ["Rascunho"],
      footerDraft: false,
      liveOnly: true,
    });
    expect(await preview("draft", await withView("site.layout"))).toEqual({
      nav: ["Publicado"],
      footerDraft: true,
      liveOnly: true,
    });
    expect(await preview("draft", await withView())).toEqual({
      nav: ["Publicado"],
      footerDraft: false,
      liveOnly: true,
    });
  });
});

// ------------------------------------------------------------------ cabeçalho e rodapé

describe.each(["header", "footer"] as const)("%s", (key) => {
  const PATH = `/site/globals/${key}`;
  const doc = (...nodes: DocNode[]) => buildDoc(key, nodes);
  const links = (...ids: number[]) =>
    linkBarNode(
      "Links",
      ids.map((id) => ({ label: `Página ${id}`, link: pageLink(id) })),
    );
  const gray = () => doc(textNode("Claro demais", { style: { text: { color: { hex: "#999999" } } } }));
  const reasons = (results: PromiseSettledResult<unknown>[]) =>
    results.map((r) => (r.status === "fulfilled" ? "ok" : (r.reason as Json).reason));

  type Setup = Awaited<ReturnType<typeof setup>>;
  /** Rascunho gravado por fora do serviço. */
  const forceDraft = (s: Setup, value: unknown) =>
    s.t.db
      .get()
      .prepare("UPDATE site_globals SET draft_doc = ? WHERE key = ?")
      .run(JSON.stringify(value), key);
  const where = (s: Setup, id: number) =>
    s.repo
      .incomingPageRefs(id)
      .filter((r) => r.kind === key)
      .map((r) => r.where)
      .sort();
  function publishTheme(s: Setup, theme = themeDoc()): number {
    const at = s.t.clock.now().toISOString();
    const g = s.repo.global("theme");
    if (!g) throw new Error("sem tema");
    s.repo.updateGlobalDraft("theme", g.version, JSON.stringify(theme), null, at, []);
    const check = { version: g.version + 1, draftRev: g.draft_rev + 1 };
    const r = s.repo.publishGlobal("theme", check, null, at, []);
    if (!r.ok) throw new Error(r.reason);
    return r.versionId;
  }
  async function upload(s: Setup): Promise<Json> {
    const bytes = readFileSync(new URL("../../../test/fixtures/images/base.png", import.meta.url));
    const session = s.t.loginAs(s.user);
    const res = await s.t.request("POST", "/site/images", { session, rawBody: new Uint8Array(bytes) });
    expect(res.status).toBe(201);
    return (await res.json()) as Json;
  }
  /** Arquivo fora de `/api` (imagem ou folha), sem sessão. */
  const file = (s: Setup, url: string) => s.t.app.request(`http://127.0.0.1:8020${url}`);

  describe("ler e salvar", () => {
    it("GET devolve a semente publicada e o tema publicado", async () => {
      const s = await setup(key);
      const seed = JSON.parse(s.repo.global(key)?.draft_doc ?? "");
      expect(await s.ok("GET", PATH)).toEqual({
        key,
        draft: { doc: seed, rev: 1 },
        live: { number: 1, rev: 1, doc: seed, publishedAt: expect.any(String), publishedBy: null },
        warnings: [],
        theme: { versionId: s.repo.liveGlobal("theme")?.id, doc: themeDoc() },
        version: 1,
      });
    });

    it("salvar manual grava o rascunho, a autoria e o evento; o publicado não muda", async () => {
      const s = await setup(key);
      s.t.clock.advance(60_000);
      const at = s.t.clock.now().toISOString();
      const before = (await s.ok("GET", PATH)).live;
      const d = doc(textNode("Novo"));
      expect(await s.save(d)).toEqual({ version: 2, rev: 2, savedAt: at, warnings: [] });
      expect(s.repo.global(key)).toMatchObject({ updated_by: s.user.id, updated_at: at, live_rev: 1 });
      const got = await s.ok("GET", PATH);
      expect(got.draft).toEqual({ doc: d, rev: 2 });
      expect(got.live).toEqual(before);
      expect(s.events(`site.${key}.update`)).toEqual([
        { username: "chefe", resource: "site.layout", item_id: key, summary: { rev: 2, origem: "manual" } },
      ]);
    });

    it("version desatualizado → 409 version_mismatch antes de validar, sem gravar", async () => {
      const s = await setup(key);
      await s.save(doc());
      const res = await s.call("PUT", `${PATH}/draft`, { doc: gray(), version: 1 });
      expect([res.status, res.body.error.reason]).toEqual([409, "version_mismatch"]);
      expect(s.repo.global(key)?.draft_rev).toBe(2);
      expect(s.events(`site.${key}.update`)).toHaveLength(1);
    });

    it("salvamento automático grava um evento por sessão de edição e por pessoa", async () => {
      const s = await setup(key);
      const other = s.t.loginAs(await s.t.createUser({ role: "admin", username: "outra" }));
      const auto = { autosave: true };
      await s.save(doc(), auto);
      await s.save(doc(), auto);
      await s.save(doc(), auto, other);
      expect(s.sessions()).toMatchObject([{ saves: 2 }, { saves: 1 }]);
      // o Salvar manual encerra só a sessão da própria pessoa; o automático seguinte abre outra
      await s.save(doc());
      expect(s.sessions().map((x) => x.close_reason)).toEqual(["manual_save", null]);
      await s.save(doc(), auto);
      // sem salvar por mais de 30 min: sessão vencida, evento novo
      s.t.clock.advance(EDIT_SESSION_INACTIVITY_MS + 1000);
      await s.save(doc(), auto);
      await s.publish();
      const closed = s.sessions().map((x) => x.close_reason);
      expect([closed[0], closed[2], closed[3]]).toEqual(["manual_save", "inactivity", "publish"]);
      expect(closed).not.toContain(null);
      expect(
        s.events(`site.${key}.update`).map((e) => [e.username, e.summary.origem, e.summary.rev]),
      ).toEqual([
        ["chefe", "auto", 2],
        ["outra", "auto", 4],
        ["chefe", "manual", 5],
        ["chefe", "auto", 6],
        ["chefe", "auto", 7],
      ]);
    });

    it("o corpo do rascunho aceita até 1,25 MiB", async () => {
      const s = await setup(key);
      const body = (bytes: number) => ({ doc: doc(), version: 1, pad: "x".repeat(bytes) });
      expect((await s.call("PUT", `${PATH}/draft`, body(DOC_BODY_LIMIT_BYTES - 1000))).status).toBe(400);
      expect((await s.call("PUT", `${PATH}/draft`, body(DOC_BODY_LIMIT_BYTES))).status).toBe(413);
    });
  });

  describe("concorrência e transação", () => {
    it("dois salvamentos com a mesma version: um grava, o outro recebe 409 sem sessão nem evento", async () => {
      const s = await setup(key);
      const id = await s.page("perdida");
      const first = doc(textNode("Primeiro"));
      const results = await Promise.allSettled([
        s.globals.saveDraft(s.actor, key, { doc: first, version: 1 }),
        s.globals.saveDraft(s.actor, key, { doc: doc(links(id)), version: 1, autosave: true }),
      ]);
      expect(reasons(results)).toEqual(["ok", "version_mismatch"]);
      expect(s.repo.global(key)).toMatchObject({
        draft_doc: JSON.stringify(first),
        draft_rev: 2,
        version: 2,
      });
      expect(where(s, id)).toEqual([]);
      expect(s.sessions()).toEqual([]);
      expect(s.events(`site.${key}.update`)).toHaveLength(1);
    });

    it("salvamento durante a publicação → 409 rev_mismatch, nada publicado", async () => {
      const s = await setup(key);
      const results = await Promise.allSettled([
        s.globals.saveDraft(s.actor, key, { doc: doc(), version: 1 }),
        s.globals.publish(s.actor, key, { version: 1, draftRev: 1 }),
      ]);
      expect(reasons(results)).toEqual(["ok", "rev_mismatch"]);
      expect(s.repo.liveGlobal(key)?.number).toBe(1);
      expect(s.events(`site.${key}.publish`)).toEqual([]);
    });

    it("falha ao gravar a auditoria desfaz o salvamento e a publicação", async () => {
      const s = await setup(key);
      const id = await s.page("alvo");
      s.t.db.get().exec(
        `CREATE TEMP TRIGGER falha_auditoria BEFORE INSERT ON main.audit_events WHEN NEW.action LIKE 'site.${key}.%'
           BEGIN SELECT RAISE(ABORT, 'falha de teste'); END`,
      );
      const before = s.repo.global(key);
      for (const autosave of [false, true]) {
        await expect(
          s.globals.saveDraft(s.actor, key, { doc: doc(links(id)), version: 1, autosave }),
        ).rejects.toThrow("falha de teste");
      }
      await expect(s.globals.publish(s.actor, key, { version: 1, draftRev: 1 })).rejects.toThrow(
        "falha de teste",
      );
      expect(s.repo.global(key)).toEqual(before);
      expect(s.repo.globalVersions(key)).toHaveLength(1);
      expect(where(s, id)).toEqual([]);
      expect(s.sessions()).toEqual([]);
    });
  });

  describe("blocos, contraste e tema", () => {
    it("aceita só os blocos da FR-025, na raiz e em colunas", async () => {
      const s = await setup(key);
      const attempt = (n: DocNode) =>
        s.call("PUT", `${PATH}/draft`, {
          doc: { format: 1, scope: key, types: typesOf([n]), nodes: [n] },
          version: s.version(),
        });
      const contacts = [() => footerContactsNode()];
      const allowed: Array<() => DocNode> = [
        () => siteLogoNode(),
        () => linkBarNode(),
        () => textNode(),
        ...(key === "footer" ? contacts : []),
      ];
      const refused: Array<() => DocNode> = [
        () => imageNode(1),
        () => buttonNode(),
        () => tableNode(),
        () => gridNode([textNode()]),
        ...(key === "header" ? contacts : []),
      ];
      for (const make of allowed) {
        for (const n of [make(), sectionNode([[make()], [make()]])]) {
          expect((await attempt(n)).status, make().type).toBe(200);
        }
      }
      const rev = s.repo.global(key)?.draft_rev;
      for (const make of refused) {
        const n = make();
        for (const [root, path] of [
          [n, "nodes[0]"],
          [sectionNode([[n]]), "nodes[0].children[0].children[0]"],
        ] as const) {
          const res = await attempt(root);
          expect([res.status, res.body.error.reason], n.type).toEqual([400, "content_invalid"]);
          expect(res.body.error.fields[0]).toMatchObject({
            path,
            message: expect.stringContaining("não é permitido"),
          });
        }
      }
      expect(s.repo.global(key)?.draft_rev).toBe(rev);
    });

    it("recusa documento de outro escopo ou malformado com 400", async () => {
      const s = await setup(key);
      const other = buildDoc(key === "header" ? "footer" : "header", [textNode()]);
      for (const bad of [other, pageDoc(), navDoc(), {}, { ...doc(), nodes: [null] }]) {
        const res = await s.call("PUT", `${PATH}/draft`, { doc: bad, version: 1 });
        expect([res.status, res.body.error.reason], JSON.stringify(bad)).toEqual([400, "content_invalid"]);
      }
    });

    it("confere o contraste com o tema publicado, não com o rascunho do tema", async () => {
      const s = await setup(key);
      // no rascunho do tema (fundo preto) o cinza-claro seria legível; no publicado (branco), não
      const dark = themeDoc({ colors: { ...themeDoc().colors, surface: "#000000", text: "#ffffff" } });
      const at = s.t.clock.now().toISOString();
      s.repo.updateGlobalDraft("theme", 1, JSON.stringify(dark), null, at, []);
      const res = await s.call("PUT", `${PATH}/draft`, { doc: gray(), version: 1 });
      expect([res.status, res.body.error.reason]).toEqual([400, "contrast_insufficient"]);
      expect(res.body.error.fields).toEqual([
        expect.objectContaining({
          path: "nodes[0]",
          minimum: 4.5,
          foreground: "#999999",
          background: "#ffffff",
        }),
      ]);
      expect(s.repo.global(key)?.draft_rev).toBe(1);

      publishTheme(s, dark);
      await s.save(gray());
    });

    it("themeVersionId antigo traz o tema atual no sucesso e na recusa; o atual ou ausente, não", async () => {
      const s = await setup(key);
      const old = s.repo.liveGlobal("theme")?.id;
      const theme = { versionId: publishTheme(s), doc: themeDoc() };
      const refuse = async (themeVersionId?: number) => {
        const body = { doc: gray(), version: s.version(), themeVersionId };
        return (await s.call("PUT", `${PATH}/draft`, body)).body.error;
      };
      expect((await s.save(doc(), { themeVersionId: old })).theme).toEqual(theme);
      expect(await refuse(old)).toMatchObject({ reason: "contrast_insufficient", theme });
      for (const id of [theme.versionId, undefined]) {
        expect(await s.save(doc(), { themeVersionId: id })).not.toHaveProperty("theme");
        expect(await refuse(id)).not.toHaveProperty("theme");
      }
    });

    it("rascunho sem contraste abre para corrigir, mas não é publicado", async () => {
      const s = await setup(key);
      forceDraft(s, gray());
      expect((await s.ok("GET", PATH)).draft.doc.nodes).toHaveLength(1);
      const res = await s.call("POST", `${PATH}/publish`, { version: 1, draftRev: 1 });
      expect([res.status, res.body.error.reason]).toEqual([400, "contrast_insufficient"]);
      expect(s.repo.liveGlobal(key)?.number).toBe(1);
    });

    it("rascunho gravado com outro escopo não é publicado", async () => {
      const s = await setup(key);
      forceDraft(s, pageDoc());
      const res = await s.call("POST", `${PATH}/publish`, { version: 1, draftRev: 1 });
      expect([res.status, res.body.error.reason]).toEqual([400, "content_invalid"]);
      expect(s.repo.liveGlobal(key)?.number).toBe(1);
    });

    it("rascunho ilegível → 400 content_invalid ao abrir, nunca erro interno", async () => {
      const s = await setup(key);
      for (const bad of [null, {}, { ...doc(), nodes: "x" }]) {
        forceDraft(s, bad);
        const res = await s.call("GET", PATH);
        expect([res.status, res.body.error.reason], JSON.stringify(bad)).toEqual([400, "content_invalid"]);
      }
    });
  });

  describe("páginas indisponíveis e referências", () => {
    it("avisa sobre link quebrado e restrito; o rascunho lido é salvo de novo sem perder o destino", async () => {
      const s = await setup(key);
      const open = await s.page("aberta");
      const restricted = await s.page("restrita", { loginOnly: true });
      const gone = await s.page("excluida");
      const draft = await s.page("rascunho", { publish: false });
      const d = doc(links(open), links(restricted), links(gone), links(draft));
      await s.save(d);
      await s.remove(gone);
      const got = await s.ok("GET", PATH);
      const expected = [
        ["nodes[1]", "restricted_link"],
        ["nodes[2]", "broken_link"],
        ["nodes[3]", "broken_link"],
      ];
      expect(got.warnings.map((w: Json) => [w.path, w.kind])).toEqual(expected);
      expect(got.draft.doc.nodes.map((n: Json) => n.props.items[0].link)).toEqual([
        { kind: "page", pageId: open, slug: "aberta" },
        { kind: "page", pageId: restricted, slug: "restrita" },
        { kind: "page", pageId: gone },
        { kind: "page", pageId: draft },
      ]);
      // o que o painel envia de volta é o documento gravado; só avisa, e pode ser publicado
      const back = unresolveDoc(got.draft.doc);
      expect(back).toEqual(d);
      expect((await s.save(back)).warnings.map((w: Json) => [w.path, w.kind])).toEqual(expected);
      await s.publish();
      expect((await s.ok("GET", PATH)).live.doc).toEqual(got.draft.doc);
    });

    it("as referências do rascunho e da versão publicada acompanham cada gravação e entram em …/refs", async () => {
      const s = await setup(key);
      const a = await s.page("pagina-a");
      const b = await s.page("pagina-b");
      await s.save(doc(links(a, a)));
      expect([where(s, a), where(s, b)]).toEqual([["draft"], []]);
      await s.publish();
      expect(await s.ok("GET", `/site/pages/${a}/refs`)).toEqual({
        total: 2,
        incoming: [
          { kind: key, where: "draft", count: 1 },
          { kind: key, where: "live", count: 1 },
        ],
        hidden: { pages: 0 },
      });
      await s.save(doc(links(b)));
      expect([where(s, a), where(s, b)]).toEqual([["live"], ["draft"]]);
      await s.publish();
      expect([where(s, a), where(s, b)]).toEqual([[], ["draft", "live"]]);
    });

    it("links para página despublicada, excluída ou restrita somem do site (quickstart 21)", async () => {
      const s = await setup(key);
      const off = await s.page("despublicada");
      const gone = await s.page("excluida");
      const restricted = await s.page("restrita", { loginOnly: true });
      await s.save(doc(links(off, gone, restricted)));
      await s.publish();
      const shown = async (session: TestSession | null) =>
        (await s.ok("GET", "/public/chrome", undefined, session))[key].nodes[0].props.items.map(
          (i: Json) => i.link.slug ?? i.link.kind,
        );
      expect(await shown(null)).toEqual(["despublicada", "excluida", "unavailable"]);
      await s.unpublish(off);
      await s.remove(gone);
      expect(await shown(null)).toEqual(["unavailable", "unavailable", "unavailable"]);
      const reader = await s.t.userSession({ role: [], channel: "site" });
      expect(await shown(reader)).toEqual(["unavailable", "unavailable", "restrita"]);
    });
  });

  describe("imagens", () => {
    it("usada só aqui: interna no rascunho, pública ao publicar e poupada da limpeza", async () => {
      const s = await setup(key);
      const logo = await upload(s);
      const image = { id: logo.id, src: logo.src, width: logo.width, height: logo.height };
      /** Duas passadas do job com mais de 30 dias entre elas: apagariam uma imagem sem uso. */
      const keptByGc = async () => {
        const job = s.t.core.jobs.find((j) => j.id === IMAGE_GC_JOB_ID);
        if (!job) throw new Error("job site.images.gc ausente");
        await job.run(new AbortController().signal);
        s.t.clock.advance((IMAGE_UNUSED_DAYS + 1) * 86_400_000);
        await job.run(new AbortController().signal);
        const row = s.t.db.get().prepare("SELECT unused_since FROM site_images WHERE id = ?").get(logo.id);
        return row?.unused_since === null;
      };

      // pelo serviço: o relógio avança além da validade da sessão
      await s.globals.saveDraft(s.actor, key, { doc: doc(siteLogoNode(logo.id)), version: 1 });
      expect((await file(s, logo.src)).status).toBe(404);
      expect((await s.globals.get(key)).draft.doc.nodes[0]?.props.image).toEqual(image);
      expect(await keptByGc()).toBe(true);

      await s.globals.publish(s.actor, key, { version: 2, draftRev: 2 });
      // só a versão publicada continua a usar a imagem
      await s.globals.saveDraft(s.actor, key, { doc: doc(), version: 3 });
      expect((await file(s, logo.src)).status).toBe(200);
      expect(await keptByGc()).toBe(true);
      const chrome = await s.ok("GET", "/public/chrome", undefined, null);
      expect(chrome[key].nodes[0].props.image).toEqual(image);
    });

    it("imagem de fundo conta como uso e entra na folha", async () => {
      const s = await setup(key);
      const img = await upload(s);
      const overlay = { color: { token: "secondary" as const }, opacity: 75 as const };
      const bg = { image: { imageId: img.id, fit: "cover" as const, position: "center" as const, overlay } };
      await s.save(doc(sectionNode([[textNode()]], { style: { bg } })));
      await s.publish();
      expect((await file(s, img.src)).status).toBe(200);
      const { styles } = await s.ok("GET", "/public/chrome", undefined, null);
      expect(await (await file(s, styles[key])).text()).toContain(img.src);
    });

    it("imagem inexistente é aviso no rascunho e 400 com o caminho ao publicar", async () => {
      const s = await setup(key);
      const saved = await s.save(doc(siteLogoNode(999)));
      expect(saved.warnings).toEqual([expect.objectContaining({ path: "nodes[0]", kind: "image_missing" })]);
      expect((await s.ok("GET", PATH)).warnings).toEqual(saved.warnings);
      const res = await s.call("POST", `${PATH}/publish`, { version: 2, draftRev: 2 });
      expect([res.status, res.body.error.reason]).toEqual([400, "content_invalid"]);
      expect(res.body.error.fields[0]).toMatchObject({ path: "nodes[0]" });
    });
  });

  describe("publicar", () => {
    it("publica como versão nova, com autoria e evento; documento e folha nova chegam ao site", async () => {
      const s = await setup(key);
      const chrome = () => s.ok("GET", "/public/chrome", undefined, null);
      const before = await chrome();
      const d = doc(textNode("Publicado", { style: { text: { color: { hex: "#123456" } } } }));
      await s.save(d);
      expect(await chrome()).toEqual(before);
      expect(await s.publish()).toEqual({ version: 3, liveVersion: 2 });
      expect((await s.ok("GET", PATH)).live).toEqual({
        number: 2,
        rev: 2,
        doc: d,
        publishedAt: s.t.clock.now().toISOString(),
        publishedBy: { id: s.user.id, displayName: s.user.displayName },
      });
      expect(s.repo.global(key)).toMatchObject({ live_rev: 2, published_by: s.user.id });
      expect(s.events(`site.${key}.publish`)).toEqual([
        { username: "chefe", resource: "site.layout", item_id: key, summary: { versao: 2, rev: 2 } },
      ]);

      const after = await chrome();
      expect(after[key]).toEqual(d);
      expect(after.styles).toEqual({ ...before.styles, [key]: expect.any(String) });
      expect(after.styles[key]).not.toBe(before.styles[key]);
      const css = await file(s, after.styles[key]);
      expect(css.status).toBe(200);
      expect(await css.text()).toContain("#123456");
    });

    it("confere draftRev, depois version, depois o documento (completude)", async () => {
      const s = await setup(key);
      const empty: DocNode = { ...linkBarNode(), props: { items: [] } };
      const saved = await s.save({ format: 1, scope: key, types: typesOf([empty]), nodes: [empty] });
      expect(saved.warnings).toEqual([expect.objectContaining({ path: "nodes[0]", kind: "incomplete" })]);
      const attempt = async (version: number, draftRev: number) => {
        const res = await s.call("POST", `${PATH}/publish`, { version, draftRev });
        return [res.status, res.body.error.reason];
      };
      expect(await attempt(99, 99)).toEqual([409, "rev_mismatch"]);
      expect(await attempt(99, 2)).toEqual([409, "version_mismatch"]);
      expect(await attempt(2, 2)).toEqual([400, "content_invalid"]);
      expect(s.repo.liveGlobal(key)?.number).toBe(1);
      expect(s.events(`site.${key}.publish`)).toEqual([]);
    });

    it("guarda no máximo 50 versões publicadas e apaga as referências das podadas", async () => {
      const s = await setup(key);
      const id = await s.page("alvo");
      await s.save(doc(links(id)));
      for (let n = 2; n <= 52; n++) expect((await s.publish()).liveVersion).toBe(n);
      const numbers = s.repo.globalVersions(key).map((v) => v.number);
      expect([numbers.length, numbers[0], numbers.at(-1)]).toEqual([50, 52, 3]);
      const refs = s.t.db
        .get()
        .prepare(
          "SELECT count(*) AS n FROM site_refs WHERE source_kind = 'global_version' AND source_key = ?",
        )
        .get(key) as { n: number };
      expect(refs.n).toBe(50);
    });
  });

  it("cada ação exige a permissão dela em site.layout; site.navigation não serve", async () => {
    const s = await setup(key);
    const calls = {
      view: () => ["GET", PATH, undefined] as const,
      edit: () => ["PUT", `${PATH}/draft`, { doc: doc(), version: s.version() }] as const,
      publish: () =>
        [
          "POST",
          `${PATH}/publish`,
          { version: s.version(), draftRev: s.repo.global(key)?.draft_rev },
        ] as const,
    };
    const actions = ["view", "edit", "publish"] as const;
    const nav: GrantSpec[] = actions.map((action) => ({ resource: "site.navigation", action, scope: "all" }));
    const status = async (session: TestSession | null, action: (typeof actions)[number]) => {
      const [method, path, body] = calls[action]();
      return (await s.call(method, path, body, session)).status;
    };
    for (const granted of actions) {
      const session = await s.t.userSession({
        role: [...nav, { resource: "site.layout", action: granted, scope: "all" }],
      });
      for (const action of actions) {
        expect(await status(session, action), `${granted} → ${action}`).toBe(action === granted ? 200 : 403);
      }
    }
    for (const action of actions) {
      expect(s.events(`site.layout.${action}`, "denied")).toHaveLength(2);
      expect(await status(null, action)).toBe(401);
    }
  });

  describe("pré-visualização", () => {
    const other = key === "header" ? "footer" : "header";
    const body = (d: unknown, extra: Json = {}) => ({ target: key, doc: d, globals: "live", ...extra });

    it("mostra o documento enviado em doc e no lugar dele, resolvido para quem vê, sem gravar", async () => {
      const s = await setup(key);
      const open = await s.page("aberta");
      const restricted = await s.page("restrita", { loginOnly: true });
      const before = s.repo.global(key);
      const chrome = await s.ok("GET", "/public/chrome", undefined, null);
      const preview = async (extra: Json) => {
        const res = await s.ok("POST", "/site/preview", body(doc(links(open, restricted)), extra));
        expect(res[key]).toEqual(res.doc);
        expect(res[other]).toEqual(chrome[other]);
        expect(res.theme).toEqual(themeDoc());
        return res.doc.nodes[0].props.items.map((i: Json) => i.link.slug ?? i.link.kind);
      };
      expect(await preview({})).toEqual(["aberta", "unavailable"]);
      // com os globais em rascunho, vale o documento enviado, não o rascunho gravado
      expect(await preview({ as: "login", globals: "draft" })).toEqual(["aberta", "restrita"]);
      expect(s.repo.global(key)).toEqual(before);
      expect(s.events(`site.${key}.update`)).toEqual([]);
    });

    it("o rascunho gravado só entra nas outras pré-visualizações com site.layout: view e globals draft", async () => {
      const s = await setup(key);
      const d = doc(textNode("Segredo do rascunho"));
      await s.save(d);
      const live = (await s.ok("GET", "/public/chrome", undefined, null))[key];
      const sessionFor = (...resources: string[]) =>
        s.t.userSession({
          role: resources.map((resource) => ({ resource, action: "view" as const, scope: "all" as const })),
        });
      const page = { target: "page", doc: pageDoc() };
      const layout = { target: other, doc: buildDoc(other, []) };
      const shown = async (target: Json, globals: string, session: TestSession) =>
        (await s.ok("POST", "/site/preview", { ...target, globals }, session))[key];

      // quem só tem páginas e menu (o Autor) nunca recebe o rascunho do layout
      const author = await sessionFor("site.pages", "site.navigation");
      expect(await shown(page, "draft", author)).toEqual(live);
      const designer = await sessionFor("site.pages", "site.layout");
      for (const target of [page, layout]) {
        expect(await shown(target, "draft", designer)).toEqual(d);
        expect(await shown(target, "live", designer)).toEqual(live);
      }
    });

    it("recusa outro escopo, bloco não permitido e contraste insuficiente", async () => {
      const s = await setup(key);
      const button = buttonNode();
      const cases: Array<[unknown, string]> = [
        [pageDoc(), "content_invalid"],
        [{ format: 1, scope: key, types: typesOf([button]), nodes: [button] }, "content_invalid"],
        [gray(), "contrast_insufficient"],
      ];
      for (const [d, reason] of cases) {
        const res = await s.call("POST", "/site/preview", body(d));
        expect([res.status, res.body.error.reason]).toEqual([400, reason]);
      }
    });

    it("exige site.layout: view; o menu em rascunho ainda depende de site.navigation", async () => {
      const s = await setup(key);
      const at = s.t.clock.now().toISOString();
      s.repo.updateGlobalDraft("nav", 1, JSON.stringify(navDoc()), null, at, []);
      const preview = async (...resources: string[]) => {
        const session = await s.t.userSession({
          role: resources.map((resource) => ({ resource, action: "view", scope: "all" })),
        });
        return s.call("POST", "/site/preview", body(doc(), { globals: "draft" }), session);
      };
      expect((await preview("site.pages", "site.navigation")).status).toBe(403);
      expect(s.events("site.layout.view", "denied")).toHaveLength(1);

      const layoutOnly = await preview("site.layout");
      expect([layoutOnly.status, layoutOnly.body.nav]).toEqual([200, []]);
      expect(layoutOnly.body.warnings).toEqual([expect.objectContaining({ kind: "globals_live_only" })]);
      const both = await preview("site.layout", "site.navigation");
      expect([both.status, both.body.nav.length, both.body.warnings]).toEqual([200, 2, []]);
    });
  });
});

describe("tema, histórico e chave desconhecida", () => {
  it("ainda respondem 404", async () => {
    const { call } = await setup();
    const later: Array<[string, string, unknown?]> = [
      ["POST", "/site/globals/theme/check", { doc: themeDoc() }],
    ];
    for (const key of ["theme", "outro"]) {
      later.push(["GET", `/site/globals/${key}`]);
      later.push(["PUT", `/site/globals/${key}/draft`, { doc: {}, version: 1 }]);
      later.push(["POST", `/site/globals/${key}/publish`, { version: 1, draftRev: 1 }]);
    }
    for (const key of ["nav", "header", "footer", "theme"]) {
      later.push(["GET", `/site/globals/${key}/versions`]);
      later.push(["GET", `/site/globals/${key}/versions/1`]);
      later.push(["POST", `/site/globals/${key}/versions/1/restore`, { version: 1 }]);
    }
    for (const [method, path, body] of later) {
      const res = await call(method, path, body);
      expect([res.status, res.body.error.code], `${method} ${path}`).toEqual([404, "not_found"]);
    }
  });

  it("a pré-visualização do tema ainda responde 400 no campo target", async () => {
    const { call } = await setup();
    const res = await call("POST", "/site/preview", { target: "theme", doc: themeDoc(), globals: "live" });
    expect([res.status, Object.keys(res.body.error.fields)]).toEqual([400, ["target"]]);
  });
});
