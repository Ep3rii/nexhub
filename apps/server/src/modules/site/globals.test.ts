import type { NavDoc, NavItem, NavLeaf } from "@nexhub/shared/site/nav";
import { describe, expect, it } from "vitest";
import { createTestApp, type GrantSpec, type TestSession } from "../../../test/helpers/app.ts";
import { navDoc, nodeId, pageDoc } from "../../../test/helpers/site-docs.ts";
import { EDIT_SESSION_INACTIVITY_MS } from "./edit-sessions.ts";
import { createGlobalsService } from "./globals.service.ts";
import { siteInternals } from "./index.ts";
import { createPagesService } from "./pages.service.ts";
import { DOC_BODY_LIMIT_BYTES } from "./routes.ts";

/**
 * T111 (parte do menu): `GET /site/globals/nav`, `PUT …/draft` e `POST …/publish`
 * (contracts/api.md, "Menu, cabeçalho, rodapé e tema"), pela API. Cabeçalho, rodapé e tema entram
 * com as rotas deles.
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

async function setup() {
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
  const version = () => repo.global("nav")?.version ?? 0;
  const save = (doc: unknown, extra: Json = {}, session?: TestSession) =>
    ok("PUT", `${NAV}/draft`, { doc, version: version(), ...extra }, session);
  const publish = () =>
    ok("POST", `${NAV}/publish`, { version: version(), draftRev: repo.global("nav")?.draft_rev });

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
        "SELECT token, saves, close_reason FROM site_edit_sessions WHERE target_kind = 'global' AND target_key = 'nav' ORDER BY id",
      )
      .all() as Array<{ token: string; saves: number; close_reason: string | null }>;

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

  it("cabeçalho, rodapé, tema e chave desconhecida ainda respondem 404", async () => {
    const { call } = await setup();
    for (const key of ["header", "footer", "theme", "outro"]) {
      const res = [
        await call("GET", `/site/globals/${key}`),
        await call("PUT", `/site/globals/${key}/draft`, { doc: {}, version: 1 }),
        await call("POST", `/site/globals/${key}/publish`, { version: 1, draftRev: 1 }),
      ];
      expect(
        res.map((r) => [r.status, r.body.error.code]),
        key,
      ).toEqual(Array(3).fill([404, "not_found"]));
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
