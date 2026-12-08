import { pageReturnSchema, previewSchema } from "@nexhub/shared/schemas/site";
import { unresolveDoc } from "@nexhub/shared/site/unresolve";
import { describe, expect, it } from "vitest";
import { createTestApp, type GrantSpec, type TestApp } from "../../../test/helpers/app.ts";
import {
  buttonNode,
  imageNode,
  pageDoc,
  pageLink,
  sectionNode,
  textNode,
} from "../../../test/helpers/site-docs.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AuthUser } from "../../core/modules/types.ts";
import { SiteContentError } from "./errors.ts";
import { siteInternals } from "./index.ts";
import { SEED_HOME_SLUG } from "./migrations/002.ts";
import { type Actor, createPagesService, type PagesService } from "./pages.service.ts";

/**
 * T052: serviço de páginas (data-model.md, "Transições", "Situação da página" e "Auditoria";
 * contracts/api.md, "Páginas"). Os testes chamam o serviço direto, com usuários e perfis reais.
 */

const R = "site.pages";
const ALL_ACTIONS = ["view", "create", "edit", "delete", "publish"] as const;

const editorGrants = (areaIds?: number[]): GrantSpec[] =>
  ALL_ACTIONS.map((action) => ({
    resource: R,
    action,
    scope: "all" as const,
    ...(areaIds ? { areaIds } : {}),
  }));

const authorGrants: GrantSpec[] = [
  { resource: R, action: "view", scope: "all" },
  { resource: R, action: "create", scope: "all" },
  { resource: R, action: "edit", scope: "own" },
];

async function setup() {
  const t = await createTestApp();
  const pages = createPagesService(t.ctx);
  const { repo } = siteInternals(t.ctx);
  const admin = await t.createUser({ role: "admin" });
  const as = (user: AuthUser): Actor => ({ user, ip: "127.0.0.1" });
  return { t, pages, repo, admin: as(admin), as };
}

/** Erro lançado pela promessa (falha o teste se ela resolver). */
async function failure(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("esperava um erro");
}

function auditCount(t: TestApp, action: string, outcome = "success"): number {
  return (
    t.db
      .get()
      .prepare("SELECT count(*) AS n FROM audit_events WHERE action = ? AND outcome = ?")
      .get(action, outcome) as { n: number }
  ).n;
}

function lastAudit(t: TestApp, action: string): Record<string, unknown> {
  const row = t.db
    .get()
    .prepare("SELECT summary FROM audit_events WHERE action = ? ORDER BY id DESC LIMIT 1")
    .get(action) as { summary: string } | undefined;
  if (!row) throw new Error(`sem evento ${action}`);
  return JSON.parse(row.summary) as Record<string, unknown>;
}

/** Documento com texto em `#dddddd` sobre branco (abaixo de 4,5:1). */
const lowContrastDoc = () =>
  pageDoc([textNode("Ilegível", { style: { text: { color: { hex: "#dddddd" } } } })]);

/** Cria a página e devolve o id e a `version` atual. */
async function newPage(pages: PagesService, actor: Actor, slug: string, areaId?: number) {
  const { id } = await pages.create(actor, { title: `Página ${slug}`, slug, ...(areaId ? { areaId } : {}) });
  return id;
}

async function save(
  pages: PagesService,
  actor: Actor,
  id: number,
  patch: Partial<Parameters<PagesService["saveDraft"]>[2]> = {},
) {
  const cur = await pages.get(actor, id);
  return pages.saveDraft(actor, id, {
    title: cur.draft.title,
    loginOnly: cur.draft.loginOnly,
    doc: pageDoc(),
    version: cur.version,
    ...patch,
  });
}

async function publish(pages: PagesService, actor: Actor, id: number) {
  const cur = await pages.get(actor, id);
  return pages.publish(actor, id, { version: cur.version, draftRev: cur.draft.rev });
}

/** Página nova com conteúdo, publicada (opcionalmente "somente com login"). */
async function publishedPage(
  pages: PagesService,
  actor: Actor,
  slug: string,
  loginOnly = false,
  areaId?: number,
) {
  const id = await newPage(pages, actor, slug, areaId);
  await save(pages, actor, id, { loginOnly });
  await publish(pages, actor, id);
  return id;
}

describe("páginas: criar", () => {
  it("cria em branco com draft_rev 1, dono, autoria e evento site.page.create", async () => {
    const { t, pages, repo, admin } = await setup();
    const res = await pages.create(admin, { title: "Benefícios", slug: "beneficios" });
    expect(res.version).toBe(1);
    const row = repo.page(res.id);
    expect(row).toMatchObject({
      slug: "beneficios",
      draft_title: "Benefícios",
      draft_rev: 1,
      owner_id: admin.user.id,
      created_by: admin.user.id,
      is_home: 0,
      review_state: "none",
    });
    expect(JSON.parse(row?.draft_doc ?? "{}")).toMatchObject({ scope: "page", nodes: [] });
    expect(lastAudit(t, "site.page.create")).toEqual({ slug: "beneficios" });
  });

  it("endereço em uso → 409 slug_taken; palavra reservada → 400 slug_reserved", async () => {
    const { pages, admin } = await setup();
    await newPage(pages, admin, "beneficios");
    const taken = await failure(pages.create(admin, { title: "X", slug: "beneficios" }));
    expect([taken.code, taken.reason]).toEqual(["conflict", "slug_taken"]);
    for (const slug of ["admin", "home", "site-css"]) {
      const e = await failure(pages.create(admin, { title: "X", slug }));
      expect([e.code, e.reason], slug).toEqual(["validation", "slug_reserved"]);
    }
  });

  it("perfil restrito a área precisa informar uma das suas áreas", async () => {
    const { t, pages, repo, as } = await setup();
    const rh = t.createArea("RH");
    const ti = t.createArea("TI");
    const editor = as(await t.createUser({ role: editorGrants([rh]) }));
    const none = await failure(pages.create(editor, { title: "X", slug: "sem-area" }));
    expect(none.code).toBe("validation");
    expect(none.fields?.areaId).toBeDefined();
    const other = await failure(pages.create(editor, { title: "X", slug: "outra-area", areaId: ti }));
    expect(other.code).toBe("forbidden");
    expect(auditCount(t, "site.pages.create", "denied")).toBe(1);
    const ok = await pages.create(editor, { title: "X", slug: "minha-area", areaId: rh });
    expect(repo.page(ok.id)?.area_id).toBe(rh);
  });

  it("por modelo: copia o documento com ids novos; modelo inexistente → 404 template_not_found", async () => {
    const { t, pages, repo, admin } = await setup();
    const tpl = repo.listTemplates()[0];
    if (!tpl) throw new Error("semente sem modelo");
    const { id } = await pages.create(admin, { title: "Serviço", slug: "servico", templateId: tpl.id });
    const ids = (doc: string) => [...doc.matchAll(/"id":"([a-z0-9]{8,16})"/g)].map((m) => m[1]);
    const copied = ids(repo.page(id)?.draft_doc ?? "");
    const original = ids(repo.template(tpl.id)?.doc ?? "");
    expect(copied.length).toBe(original.length);
    expect(copied.some((x) => original.includes(x))).toBe(false);
    expect(lastAudit(t, "site.page.create")).toEqual({ slug: "servico", modelo: tpl.name });
    const e = await failure(pages.create(admin, { title: "X", slug: "sem-modelo", templateId: 9999 }));
    expect([e.code, e.reason]).toEqual(["not_found", "template_not_found"]);
  });
});

describe("páginas: salvar", () => {
  it("version desatualizado → 409 version_mismatch", async () => {
    const { pages, admin } = await setup();
    const id = await newPage(pages, admin, "beneficios");
    await save(pages, admin, id);
    const e = await failure(
      pages.saveDraft(admin, id, { title: "X", loginOnly: false, doc: pageDoc(), version: 1 }),
    );
    expect([e.code, e.reason]).toEqual(["conflict", "version_mismatch"]);
  });

  it("grava título, endereço, área e documento; draft_rev + 1 e evento manual com campos", async () => {
    const { t, pages, repo, admin } = await setup();
    const rh = t.createArea("RH");
    const id = await newPage(pages, admin, "beneficios");
    const res = await save(pages, admin, id, { title: "Benefícios 2", slug: "beneficios-2", areaId: rh });
    expect(res).toMatchObject({ version: 2, rev: 2 });
    expect(repo.page(id)).toMatchObject({
      draft_title: "Benefícios 2",
      slug: "beneficios-2",
      area_id: rh,
      draft_rev: 2,
      updated_by: admin.user.id,
    });
    expect(lastAudit(t, "site.page.update")).toMatchObject({
      slug: "beneficios-2",
      rev: 2,
      origem: "manual",
      campos: {
        area: { de: null, para: rh },
        slug: { de: "beneficios", para: "beneficios-2" },
        titulo: { de: "Página beneficios", para: "Benefícios 2" },
      },
    });
  });

  it("salvamento automático: um evento por sessão; Salvar manual encerra; área abre sessão nova com campos", async () => {
    const { t, pages, admin } = await setup();
    const rh = t.createArea("RH");
    const id = await newPage(pages, admin, "beneficios");
    const before = auditCount(t, "site.page.update");
    await save(pages, admin, id, { autosave: true });
    await save(pages, admin, id, { autosave: true, title: "Benefícios 2" });
    expect(auditCount(t, "site.page.update") - before).toBe(1);
    const first = lastAudit(t, "site.page.update");
    expect(first).toMatchObject({ origem: "auto", rev: 2 });
    expect(first.sessao).toMatch(/^[a-z0-9]{12}$/);
    expect(first.campos).toBeUndefined();

    // mudança de área no automático: encerra a aberta (`metadata`) e o evento novo traz os campos
    await save(pages, admin, id, { autosave: true, areaId: rh, title: "Benefícios 3" });
    expect(auditCount(t, "site.page.update") - before).toBe(2);
    const byArea = lastAudit(t, "site.page.update");
    expect(byArea).toMatchObject({
      origem: "auto",
      campos: { area: { de: null, para: rh }, titulo: { de: "Benefícios 2", para: "Benefícios 3" } },
    });
    expect(byArea.sessao).not.toBe(first.sessao);
    expect(sessionState(t, first.sessao as string)).toEqual({ closed: true, reason: "metadata" });

    // Salvar manual: evento próprio, sem `sessao`, e encerra a sessão
    await save(pages, admin, id);
    expect(lastAudit(t, "site.page.update")).not.toHaveProperty("sessao");
    expect(sessionState(t, byArea.sessao as string)).toEqual({ closed: true, reason: "manual_save" });
    await save(pages, admin, id, { autosave: true });
    expect(auditCount(t, "site.page.update") - before).toBe(4);
    expect(lastAudit(t, "site.page.update").sessao).not.toBe(byArea.sessao);
  });

  it("troca de endereço depois da primeira publicação → 409 slug_locked", async () => {
    const { pages, admin } = await setup();
    const id = await publishedPage(pages, admin, "beneficios");
    const e = await failure(save(pages, admin, id, { slug: "outro-endereco" }));
    expect([e.code, e.reason]).toEqual(["conflict", "slug_locked"]);
  });

  it("página inicial somente com login → 409 home_login_only", async () => {
    const { pages, repo, admin } = await setup();
    const home = repo.pageBySlug(SEED_HOME_SLUG);
    if (!home) throw new Error("sem inicial");
    const e = await failure(save(pages, admin, home.id, { loginOnly: true }));
    expect([e.code, e.reason]).toEqual(["conflict", "home_login_only"]);
  });

  it("contraste insuficiente → 400 contrast_insufficient com a medição; tema antigo devolve o atual", async () => {
    const { pages, admin } = await setup();
    const id = await newPage(pages, admin, "beneficios");
    const e = await failure(save(pages, admin, id, { doc: lowContrastDoc(), themeVersionId: 999_999 }));
    expect(e).toBeInstanceOf(SiteContentError);
    expect([e.code, e.reason]).toEqual(["validation", "contrast_insufficient"]);
    const err = e as SiteContentError;
    expect(err.issues[0]).toMatchObject({ path: "nodes[0]", minimum: 4.5, foreground: "#dddddd" });
    expect(err.theme?.versionId).toBeGreaterThan(0);
    const body = err.toBody("ref") as unknown as { error: { fields: unknown[]; theme?: unknown } };
    expect(Array.isArray(body.error.fields)).toBe(true);
    expect(body.error.theme).toBeDefined();
    const ok = await save(pages, admin, id, { themeVersionId: 999_999 });
    expect(ok.theme?.versionId).toBe(err.theme?.versionId);
  });

  it("imagem inexistente no rascunho só gera aviso image_missing", async () => {
    const { pages, admin } = await setup();
    const id = await newPage(pages, admin, "beneficios");
    const res = await save(pages, admin, id, { doc: pageDoc([sectionNode([[imageNode(4242)]])]) });
    expect(res.warnings.map((w) => w.kind)).toContain("image_missing");
  });

  it("rascunho com link para página despublicada, excluída ou nunca publicada é lido e salvo de novo", async () => {
    const { pages, repo, admin } = await setup();
    const open = await publishedPage(pages, admin, "aberta");
    const off = await publishedPage(pages, admin, "despublicada");
    const gone = await publishedPage(pages, admin, "excluida");
    const never = await newPage(pages, admin, "nunca-publicada");
    const id = await newPage(pages, admin, "origem");
    const richLink = textNode();
    richLink.props = {
      content: {
        v: 1,
        blocks: [{ t: "p", c: [{ t: "link", link: pageLink(gone), c: [{ t: "text", text: "no texto" }] }] }],
      },
    };
    const doc = pageDoc([
      ...[open, off, gone, never].map((target) => buttonNode(`Página ${target}`, pageLink(target))),
      richLink,
    ]);
    await save(pages, admin, id, { doc });
    await pages.unpublish(admin, off, repo.page(off)?.version ?? 0);
    await pages.delete(admin, gone, repo.page(gone)?.version ?? 0);

    // o que o painel envia de volta é o documento gravado, com os mesmos destinos e avisos
    const got = await pages.get(admin, id);
    const back = unresolveDoc(got.draft.doc);
    const saved = await save(pages, admin, id, { doc: back });
    expect(back).toEqual(doc);
    const broken = ["nodes[1]", "nodes[2]", "nodes[3]", "nodes[4]"].map((path) => [path, "broken_link"]);
    expect(got.warnings.map((w) => [w.path, w.kind])).toEqual(broken);
    expect(saved.warnings.map((w) => [w.path, w.kind])).toEqual(broken);
    expect(got.draft.doc.nodes.slice(0, 4).map((n) => n.props.link)).toEqual([
      { kind: "page", pageId: open, slug: "aberta" },
      { kind: "page", pageId: off },
      { kind: "page", pageId: gone },
      { kind: "page", pageId: never },
    ]);
    expect(repo.refsFrom({ kind: "page_draft", id }).map((r) => r.id)).toEqual([open, off, gone, never]);
  });
});

describe("páginas: revisão", () => {
  it("enviar e devolver (review_state), comentário 1–500 e nova edição tira da revisão", async () => {
    const { t, pages, repo, admin } = await setup();
    const id = await newPage(pages, admin, "beneficios");
    await pages.submit(admin, id, 1);
    expect(repo.page(id)).toMatchObject({ review_state: "pending", submitted_by: admin.user.id });
    expect(lastAudit(t, "site.page.submit")).toEqual({ slug: "beneficios", rev: 1 });
    const again = await failure(pages.submit(admin, id, 2));
    expect([again.code, again.reason]).toEqual(["conflict", "review_state"]);

    await pages.return(admin, id, "Ajuste o título.", 2);
    expect(repo.page(id)).toMatchObject({ review_state: "returned", review_comment: "Ajuste o título." });
    expect((await pages.get(admin, id)).review).toMatchObject({
      state: "returned",
      comment: "Ajuste o título.",
    });
    const notPending = await failure(pages.return(admin, id, "De novo", 3));
    expect([notPending.code, notPending.reason]).toEqual(["conflict", "review_state"]);

    expect(pageReturnSchema.safeParse({ comment: "", version: 1 }).success).toBe(false);
    expect(pageReturnSchema.safeParse({ comment: "x".repeat(501), version: 1 }).success).toBe(false);
    expect(pageReturnSchema.safeParse({ comment: "x".repeat(500), version: 1 }).success).toBe(true);

    await pages.submit(admin, id, 3);
    expect(repo.page(id)?.review_state).toBe("pending");
    await save(pages, admin, id);
    expect(repo.page(id)?.review_state).toBe("none");
  });

  it("enviar e devolver encerram as sessões de edição abertas", async () => {
    const { t, pages, admin } = await setup();
    const id = await newPage(pages, admin, "beneficios");
    insertSession(t, id, admin.user.id, "aaaaaaaaaaaa");
    await pages.submit(admin, id, 1);
    expect(sessionState(t, "aaaaaaaaaaaa")).toEqual({ closed: true, reason: "submit" });
    insertSession(t, id, admin.user.id, "bbbbbbbbbbbb");
    await pages.return(admin, id, "Revise.", 2);
    expect(sessionState(t, "bbbbbbbbbbbb")).toEqual({ closed: true, reason: "return" });
  });
});

function insertSession(t: TestApp, pageId: number, userId: number, token: string) {
  const at = t.clock.now().toISOString();
  t.db
    .get()
    .prepare(
      `INSERT INTO site_edit_sessions (token, target_kind, target_id, target_key, user_id, started_at,
         last_save_at, first_rev, last_rev, saves) VALUES (?, 'page', ?, '', ?, ?, ?, 1, 1, 1)`,
    )
    .run(token, pageId, userId, at, at);
}

function sessionState(t: TestApp, token: string) {
  const row = t.db
    .get()
    .prepare("SELECT closed_at, close_reason FROM site_edit_sessions WHERE token = ?")
    .get(token) as { closed_at: string | null; close_reason: string | null } | undefined;
  return row ? { closed: row.closed_at !== null, reason: row.close_reason } : null;
}

describe("páginas: publicar", () => {
  it("ordem: rev_mismatch → version_mismatch → validação de publicação → contraste", async () => {
    const { pages, repo, admin } = await setup();
    const id = await newPage(pages, admin, "beneficios");
    await save(pages, admin, id); // rev 2, version 2

    const both = await failure(pages.publish(admin, id, { version: 1, draftRev: 1 }));
    expect(both.reason).toBe("rev_mismatch");
    const version = await failure(pages.publish(admin, id, { version: 1, draftRev: 2 }));
    expect(version.reason).toBe("version_mismatch");

    // rascunho gravado sem passar pelo serviço: imagem inexistente e contraste ruim juntos
    const badBoth = pageDoc([
      sectionNode([[imageNode(4242)]]),
      textNode("Ilegível", { style: { text: { color: { hex: "#dddddd" } } } }),
    ]);
    repo.updatePageDraft(
      id,
      2,
      { title: "X", loginOnly: false, doc: JSON.stringify(badBoth) },
      null,
      "2026-12-02T12:00:00Z",
      [],
    );
    const invalid = await failure(pages.publish(admin, id, { version: 3, draftRev: 3 }));
    expect([invalid.code, invalid.reason]).toEqual(["validation", "content_invalid"]);

    repo.updatePageDraft(
      id,
      3,
      { title: "X", loginOnly: false, doc: JSON.stringify(lowContrastDoc()) },
      null,
      "2026-12-02T12:00:00Z",
      [],
    );
    const contrast = await failure(pages.publish(admin, id, { version: 4, draftRev: 4 }));
    expect([contrast.code, contrast.reason]).toEqual(["validation", "contrast_insufficient"]);
    expect(repo.page(id)?.live_version_id).toBeNull();
  });

  it("publica a versão n+1, trava o endereço, limpa a revisão, encerra as sessões e audita", async () => {
    const { t, pages, repo, admin } = await setup();
    const id = await newPage(pages, admin, "beneficios");
    await save(pages, admin, id);
    await pages.submit(admin, id, 2);
    insertSession(t, id, admin.user.id, "cccccccccccc");
    const res = await pages.publish(admin, id, { version: 3, draftRev: 2 });
    expect(res).toEqual({ version: 4, liveVersion: 1 });
    expect(repo.page(id)).toMatchObject({
      live_rev: 2,
      review_state: "none",
      published_by: admin.user.id,
    });
    expect(repo.page(id)?.first_published_at).not.toBeNull();
    expect(sessionState(t, "cccccccccccc")).toEqual({ closed: true, reason: "publish" });
    expect(lastAudit(t, "site.page.publish")).toEqual({ slug: "beneficios", versao: 1, rev: 2 });
  });

  it("poda: mantém só as 50 versões mais novas", async () => {
    const { pages, repo, admin } = await setup();
    const id = await newPage(pages, admin, "beneficios");
    await save(pages, admin, id);
    for (let i = 0; i < 52; i++) await publish(pages, admin, id);
    const list = repo.pageVersions(id);
    expect(list).toHaveLength(50);
    expect(list[0]?.number).toBe(52);
    expect(list.at(-1)?.number).toBe(3);
  });
});

describe("páginas: inicial, despublicar e excluir", () => {
  it("despublicar ou excluir a inicial → 409 is_home", async () => {
    const { pages, repo, admin } = await setup();
    const home = repo.pageBySlug(SEED_HOME_SLUG);
    if (!home) throw new Error("sem inicial");
    const un = await failure(pages.unpublish(admin, home.id, home.version));
    expect([un.code, un.reason]).toEqual(["conflict", "is_home"]);
    const del = await failure(pages.delete(admin, home.id, home.version));
    expect([del.code, del.reason]).toEqual(["conflict", "is_home"]);
  });

  it("despublicar: sai do ar, o endereço continua travado e audita a versão", async () => {
    const { t, pages, repo, admin } = await setup();
    const id = await publishedPage(pages, admin, "beneficios");
    const row = repo.page(id);
    await pages.unpublish(admin, id, row?.version ?? 0);
    expect(repo.livePageBySlug("beneficios")).toBeUndefined();
    expect((await pages.get(admin, id)).status).toBe("unpublished");
    expect(lastAudit(t, "site.page.unpublish")).toEqual({ slug: "beneficios", versao: 1 });
    const e = await failure(save(pages, admin, id, { slug: "novo-endereco" }));
    expect(e.reason).toBe("slug_locked");
  });

  it("trocar a inicial: exige publish nas duas; alvo nunca publicado, despublicado ou restrito → 409", async () => {
    const { t, pages, repo, admin, as } = await setup();
    const rh = t.createArea("RH");
    const target = await publishedPage(pages, admin, "nova-inicial", false, rh);

    const restricted = as(await t.createUser({ role: editorGrants([rh]) }));
    const denied = await failure(pages.setHome(restricted, target, repo.page(target)?.version ?? 0));
    expect(denied.code).toBe("forbidden");
    expect(auditCount(t, "site.pages.publish", "denied")).toBe(1);

    const draftOnly = await newPage(pages, admin, "rascunho");
    const e1 = await failure(pages.setHome(admin, draftOnly, 1));
    expect(e1.reason).toBe("home_login_only");

    const gone = await publishedPage(pages, admin, "despublicada");
    await pages.unpublish(admin, gone, repo.page(gone)?.version ?? 0);
    const e2 = await failure(pages.setHome(admin, gone, repo.page(gone)?.version ?? 0));
    expect(e2.reason).toBe("home_login_only");

    const loginOnly = await publishedPage(pages, admin, "restrita", true);
    const e3 = await failure(pages.setHome(admin, loginOnly, repo.page(loginOnly)?.version ?? 0));
    expect(e3.reason).toBe("home_login_only");

    await pages.setHome(admin, target, repo.page(target)?.version ?? 0);
    expect(repo.homePage()?.id).toBe(target);
    expect(lastAudit(t, "site.page.sethome")).toEqual({ slug: "nova-inicial", anterior: SEED_HOME_SLUG });
  });

  it("excluir apaga versões, site_refs de origem e sessões; as de destino ficam", async () => {
    const { t, pages, repo, admin } = await setup();
    const target = await publishedPage(pages, admin, "destino");
    const id = await newPage(pages, admin, "origem");
    await save(pages, admin, id, { doc: pageDoc([sectionNode([[buttonNode("Ir", pageLink(target))]])]) });
    await publish(pages, admin, id);
    // outra página aponta para a que será excluída
    const other = await newPage(pages, admin, "vizinha");
    await save(pages, admin, other, { doc: pageDoc([sectionNode([[buttonNode("Ir", pageLink(id))]])]) });
    insertSession(t, id, admin.user.id, "dddddddddddd");

    const count = (sql: string, ...p: number[]) =>
      (
        t.db
          .get()
          .prepare(sql)
          .get(...p) as { n: number }
      ).n;
    const versionIds = repo.pageVersions(id).map((v) => v.id);
    expect(versionIds.length).toBe(1);

    await pages.delete(admin, id, repo.page(id)?.version ?? 0);
    expect(repo.page(id)).toBeUndefined();
    expect(count("SELECT count(*) AS n FROM site_page_versions WHERE page_id = ?", id)).toBe(0);
    expect(
      count("SELECT count(*) AS n FROM site_refs WHERE source_kind = 'page_draft' AND source_id = ?", id),
    ).toBe(0);
    expect(
      count(
        "SELECT count(*) AS n FROM site_refs WHERE source_kind = 'page_version' AND source_id = ?",
        versionIds[0] ?? 0,
      ),
    ).toBe(0);
    expect(
      count("SELECT count(*) AS n FROM site_edit_sessions WHERE target_kind = 'page' AND target_id = ?", id),
    ).toBe(0);
    expect(
      count("SELECT count(*) AS n FROM site_refs WHERE target_kind = 'page' AND target_id = ?", id),
    ).toBe(1);
    expect(lastAudit(t, "site.page.delete")).toEqual({ slug: "origem", referencias: 1 });
  });
});

describe("páginas: situação derivada", () => {
  it("rascunho → publicada → com alterações → despublicada", async () => {
    const { pages, repo, admin } = await setup();
    const id = await newPage(pages, admin, "beneficios");
    expect((await pages.get(admin, id)).status).toBe("draft");
    await publish(pages, admin, id);
    expect((await pages.get(admin, id)).status).toBe("published");
    await save(pages, admin, id);
    expect((await pages.get(admin, id)).status).toBe("changed");
    await pages.unpublish(admin, id, repo.page(id)?.version ?? 0);
    expect((await pages.get(admin, id)).status).toBe("unpublished");
    const listed = await pages.list(admin, { page: 1, pageSize: 25, status: "unpublished" });
    expect(listed.items.map((i) => i.id)).toEqual([id]);
  });
});

describe("páginas: pré-visualização (FR-018)", () => {
  it("sem `as` vale como visitante sem login; link para página restrita só resolve com login", async () => {
    const { t, pages, admin } = await setup();
    const restricted = await publishedPage(pages, admin, "restrita", true);
    const open = await publishedPage(pages, admin, "aberta");
    const doc = pageDoc([
      sectionNode([[buttonNode("Restrita", pageLink(restricted)), buttonNode("Aberta", pageLink(open))]]),
    ]);
    const parsed = previewSchema.parse({ target: "page", doc, globals: "live" });
    expect(parsed.as).toBe("anonymous");

    const session = t.loginAs(admin.user);
    const actor = { ...admin, session };
    const links = (d: { nodes: unknown[] }) => JSON.stringify(d.nodes).match(/"link":\{[^}]*\}/g) ?? [];

    const anon = await pages.previewPage(actor, { doc: parsed.doc, globals: parsed.globals });
    expect(links(anon.doc)).toEqual([
      '"link":{"kind":"unavailable"}',
      `"link":{"kind":"page","pageId":${open},"slug":"aberta"}`,
    ]);
    const logged = await pages.previewPage(actor, { doc, globals: "live", as: "login" });
    expect(links(logged.doc)).toEqual([
      `"link":{"kind":"page","pageId":${restricted},"slug":"restrita"}`,
      `"link":{"kind":"page","pageId":${open},"slug":"aberta"}`,
    ]);
    expect(anon.header.scope).toBe("header");
    expect(anon.footer.scope).toBe("footer");
  });

  it("globais em rascunho sem view nos recursos deles → publicados com o aviso globals_live_only", async () => {
    const { t, pages, as } = await setup();
    const author = as(await t.createUser({ role: authorGrants }));
    const session = t.loginAs(author.user);
    const res = await pages.previewPage({ ...author, session }, { doc: pageDoc(), globals: "draft" });
    expect(res.warnings.map((w) => w.kind)).toContain("globals_live_only");
  });
});

describe("páginas: alcance own/all e áreas", () => {
  it("Autor (edit own): salvar página alheia → 403 auditado; ler é permitido (view all)", async () => {
    const { t, pages, admin, as } = await setup();
    const id = await newPage(pages, admin, "do-admin");
    const author = as(await t.createUser({ role: authorGrants }));
    expect((await pages.get(author, id)).slug).toBe("do-admin");
    const e = await failure(
      pages.saveDraft(author, id, { title: "X", loginOnly: false, doc: pageDoc(), version: 1 }),
    );
    expect(e.code).toBe("forbidden");
    expect(auditCount(t, "site.pages.edit", "denied")).toBe(1);
    const mine = await newPage(pages, author, "do-autor");
    await save(pages, author, mine);
  });

  it("view own: página alheia responde 404 na leitura e na escrita", async () => {
    const { t, pages, admin, as } = await setup();
    const id = await newPage(pages, admin, "do-admin");
    const own = as(
      await t.createUser({
        role: [
          { resource: R, action: "view", scope: "own" },
          { resource: R, action: "edit", scope: "own" },
        ],
      }),
    );
    expect((await failure(pages.get(own, id))).code).toBe("not_found");
    expect((await failure(pages.versions(own, id))).code).toBe("not_found");
    expect((await failure(pages.submit(own, id, 1))).code).toBe("not_found");
    expect((await pages.list(own, { page: 1, pageSize: 25 })).items).toEqual([]);
  });

  it("áreas: leitura fora da área → 404; escrita fora da área de edição → 403 auditado", async () => {
    const { t, pages, admin, as } = await setup();
    const rh = t.createArea("RH");
    const ti = t.createArea("TI");
    const inTi = await newPage(pages, admin, "da-ti", ti);
    const inRh = await newPage(pages, admin, "do-rh", rh);
    const reader = as(await t.createUser({ role: editorGrants([rh]) }));
    expect((await failure(pages.get(reader, inTi))).code).toBe("not_found");
    expect((await pages.list(reader, { page: 1, pageSize: 25 })).items.map((i) => i.id)).toEqual([inRh]);

    const viewAll = as(
      await t.createUser({
        role: [
          { resource: R, action: "view", scope: "all" },
          { resource: R, action: "edit", scope: "all", areaIds: [rh] },
          { resource: R, action: "delete", scope: "all", areaIds: [rh] },
        ],
      }),
    );
    const e = await failure(pages.delete(viewAll, inTi, 1));
    expect(e.code).toBe("forbidden");
    expect(auditCount(t, "site.pages.delete", "denied")).toBe(1);
    // mover para uma área fora do alcance também é recusado
    const move = await failure(save(pages, viewAll, inRh, { areaId: ti }));
    expect(move.code).toBe("forbidden");
  });
});
