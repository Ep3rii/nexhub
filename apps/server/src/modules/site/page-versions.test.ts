import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../../../test/helpers/app.ts";
import { pageDoc, sectionNode, textNode } from "../../../test/helpers/site-docs.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AuthUser } from "../../core/modules/types.ts";
import { siteInternals } from "./index.ts";
import { SEED_HOME_SLUG } from "./migrations/002.ts";
import { type Actor, createPagesService, type PagesService } from "./pages.service.ts";

/**
 * T062: lista de versões e restauração de páginas (mínimo da US5; data-model.md, "Transições",
 * `restore(n)`; contracts/api.md, `GET /site/pages/:id/versions` e
 * `POST /site/pages/:id/versions/:n/restore`).
 */

const R = "site.pages";

async function setup() {
  const t = await createTestApp();
  const pages = createPagesService(t.ctx);
  const { repo } = siteInternals(t.ctx);
  const as = (user: AuthUser): Actor => ({ user, ip: "127.0.0.1" });
  const admin = as(await t.createUser({ role: "admin" }));
  return { t, pages, repo, admin, as };
}

async function failure(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("esperava um erro");
}

const docWith = (text: string) => pageDoc([sectionNode([[textNode(text)]])]);

/** Página com três versões publicadas ("Versão 1".."Versão 3"), a terceira "somente com login". */
async function pageWithVersions(t: TestApp, pages: PagesService, actor: Actor) {
  const { id } = await pages.create(actor, { title: "Benefícios", slug: "beneficios" });
  for (let n = 1; n <= 3; n++) {
    t.clock.advance(60_000);
    const cur = await pages.get(actor, id);
    await pages.saveDraft(actor, id, {
      title: `Versão ${n}`,
      loginOnly: n === 3,
      doc: docWith(`Conteúdo ${n}`),
      version: cur.version,
    });
    const after = await pages.get(actor, id);
    await pages.publish(actor, id, { version: after.version, draftRev: after.draft.rev });
  }
  return id;
}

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

/** Versão gravada direto na tabela (o gatilho só barra UPDATE), para casos que a publicação não gera. */
function insertVersion(t: TestApp, pageId: number, number: number, doc: unknown, loginOnly = false) {
  t.db
    .get()
    .prepare(
      `INSERT INTO site_page_versions (page_id, number, title, login_only, doc, rev, created_by, created_at)
       VALUES (?, ?, 'Antiga', ?, ?, 1, NULL, ?)`,
    )
    .run(pageId, number, loginOnly ? 1 : 0, JSON.stringify(doc), t.clock.now().toISOString());
}

describe("versões de página: lista", () => {
  it("da mais nova para a mais antiga, com autor, data, número e a publicada marcada", async () => {
    const { t, pages, admin } = await setup();
    const id = await pageWithVersions(t, pages, admin);
    const { items } = await pages.versions(admin, id);
    expect(items.map((v) => v.number)).toEqual([3, 2, 1]);
    expect(items.map((v) => v.live)).toEqual([true, false, false]);
    expect(items[0]).toMatchObject({
      title: "Versão 3",
      loginOnly: true,
      createdBy: { id: admin.user.id, displayName: admin.user.displayName },
    });
    const dates = items.map((v) => v.createdAt);
    expect([...dates].sort().reverse()).toEqual(dates);
  });
});

describe("versões de página: restaurar", () => {
  it("a versão n vira rascunho (título, login, documento), draft_rev + 1, sai da revisão e encerra sessões", async () => {
    const { t, pages, repo, admin } = await setup();
    const id = await pageWithVersions(t, pages, admin);
    const v1 = repo.pageVersion(id, 1);
    await pages.submit(admin, id, repo.page(id)?.version ?? 0);
    insertSession(t, id, admin.user.id, "aaaaaaaaaaaa");
    const before = repo.page(id);
    if (!before || !v1) throw new Error("sem dados");

    const res = await pages.restore(admin, id, 1, before.version);
    expect(res).toEqual({ version: before.version + 1, rev: before.draft_rev + 1 });
    const after = repo.page(id);
    expect(after).toMatchObject({
      draft_title: "Versão 1",
      draft_login_only: 0,
      draft_doc: v1.doc,
      draft_rev: before.draft_rev + 1,
      review_state: "none",
    });
    // a versão nunca é reescrita e o público não muda até publicar
    expect(repo.pageVersion(id, 1)).toEqual(v1);
    expect(repo.livePageBySlug("beneficios")?.number).toBe(3);
    expect((await pages.get(admin, id)).status).toBe("changed");
    const session = t.db
      .get()
      .prepare("SELECT close_reason FROM site_edit_sessions WHERE token = 'aaaaaaaaaaaa'")
      .get() as { close_reason: string | null };
    expect(session.close_reason).toBe("restore");
    const audit = t.db
      .get()
      .prepare("SELECT summary FROM audit_events WHERE action = 'site.page.restore' ORDER BY id DESC LIMIT 1")
      .get() as { summary: string };
    expect(JSON.parse(audit.summary)).toEqual({ slug: "beneficios", versaoRestaurada: 1, rev: res.rev });
  });

  it("contraste da versão com o tema publicado atual → 400 contrast_insufficient", async () => {
    const { t, pages, repo, admin } = await setup();
    const id = await pageWithVersions(t, pages, admin);
    insertVersion(
      t,
      id,
      4,
      pageDoc([textNode("Ilegível", { style: { text: { color: { hex: "#dddddd" } } } })]),
    );
    const e = await failure(pages.restore(admin, id, 4, repo.page(id)?.version ?? 0));
    expect([e.code, e.reason]).toEqual(["validation", "contrast_insufficient"]);
    expect(repo.page(id)?.draft_title).toBe("Versão 3");
  });

  it("na página inicial, versão somente com login → 409 home_login_only", async () => {
    const { t, pages, repo, admin } = await setup();
    const home = repo.pageBySlug(SEED_HOME_SLUG);
    if (!home) throw new Error("sem inicial");
    insertVersion(t, home.id, 2, docWith("Restrita"), true);
    const e = await failure(pages.restore(admin, home.id, 2, home.version));
    expect([e.code, e.reason]).toEqual(["conflict", "home_login_only"]);
  });

  it("version desatualizado → 409 version_mismatch; versão inexistente → 404", async () => {
    const { t, pages, repo, admin } = await setup();
    const id = await pageWithVersions(t, pages, admin);
    const stale = await failure(pages.restore(admin, id, 1, 1));
    expect([stale.code, stale.reason]).toEqual(["conflict", "version_mismatch"]);
    const missing = await failure(pages.restore(admin, id, 99, repo.page(id)?.version ?? 0));
    expect(missing.code).toBe("not_found");
  });

  it("alcance: view own lê 404; Autor (edit own) restaurando página alheia → 403 auditado", async () => {
    const { t, pages, repo, admin, as } = await setup();
    const id = await pageWithVersions(t, pages, admin);
    const own = as(await t.createUser({ role: [{ resource: R, action: "view", scope: "own" }] }));
    expect((await failure(pages.versions(own, id))).code).toBe("not_found");
    const author = as(
      await t.createUser({
        role: [
          { resource: R, action: "view", scope: "all" },
          { resource: R, action: "edit", scope: "own" },
        ],
      }),
    );
    expect((await pages.versions(author, id)).items).toHaveLength(3);
    const e = await failure(pages.restore(author, id, 1, repo.page(id)?.version ?? 0));
    expect(e.code).toBe("forbidden");
    const denied = t.db
      .get()
      .prepare(
        "SELECT count(*) AS n FROM audit_events WHERE action = 'site.pages.edit' AND outcome = 'denied'",
      )
      .get() as { n: number };
    expect(denied.n).toBe(1);
  });

  it("áreas: fora da área de leitura → 404 na lista e na restauração", async () => {
    const { t, pages, repo, admin, as } = await setup();
    const rh = t.createArea("RH");
    const ti = t.createArea("TI");
    const { id } = await pages.create(admin, { title: "TI", slug: "da-ti", areaId: ti });
    const cur = await pages.get(admin, id);
    await pages.publish(admin, id, { version: cur.version, draftRev: cur.draft.rev });
    const editor = as(
      await t.createUser({
        role: [
          { resource: R, action: "view", scope: "all", areaIds: [rh] },
          { resource: R, action: "edit", scope: "all", areaIds: [rh] },
        ],
      }),
    );
    expect((await failure(pages.versions(editor, id))).code).toBe("not_found");
    expect((await failure(pages.restore(editor, id, 1, repo.page(id)?.version ?? 0))).code).toBe("not_found");
  });

  it("áreas: vê a página (view all) mas edita só outra área → restaurar dá 403 auditado e nada muda", async () => {
    const { t, pages, repo, admin, as } = await setup();
    const rh = t.createArea("RH");
    const ti = t.createArea("TI");
    const { id } = await pages.create(admin, { title: "TI", slug: "da-ti", areaId: ti });
    const cur = await pages.get(admin, id);
    await pages.publish(admin, id, { version: cur.version, draftRev: cur.draft.rev });
    const editor = as(
      await t.createUser({
        role: [
          { resource: R, action: "view", scope: "all" },
          { resource: R, action: "edit", scope: "all", areaIds: [rh] },
        ],
      }),
    );
    expect((await pages.versions(editor, id)).items.map((v) => v.number)).toEqual([1]);
    const before = repo.page(id);
    const e = await failure(pages.restore(editor, id, 1, before?.version ?? 0));
    expect(e.code).toBe("forbidden");
    const denied = t.db
      .get()
      .prepare(
        "SELECT item_id AS itemId FROM audit_events WHERE action = 'site.pages.edit' AND outcome = 'denied'",
      )
      .all() as Array<{ itemId: string }>;
    expect(denied).toEqual([{ itemId: String(id) }]);
    expect(repo.page(id)).toEqual(before);
  });
});

describe("versões de página: rotas", () => {
  it("GET /site/pages/:id/versions e POST …/versions/:n/restore", async () => {
    const t = await createTestApp();
    const { repo } = siteInternals(t.ctx);
    const admin = await t.userSession({ role: "admin" });
    const home = repo.pageBySlug(SEED_HOME_SLUG);
    if (!home) throw new Error("sem inicial");

    const list = await t.request("GET", `/site/pages/${home.id}/versions`, { session: admin });
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      items: Array<{ number: number; live: boolean; createdBy: unknown }>;
    };
    expect(body.items).toEqual([expect.objectContaining({ number: 1, live: true, createdBy: null })]);

    const restored = await t.request("POST", `/site/pages/${home.id}/versions/1/restore`, {
      session: admin,
      body: { version: home.version },
    });
    expect(restored.status).toBe(200);
    expect(await restored.json()).toEqual({ version: home.version + 1, rev: home.draft_rev + 1 });

    const bad = await t.request("POST", `/site/pages/${home.id}/versions/abc/restore`, {
      session: admin,
      body: { version: home.version + 1 },
    });
    expect(bad.status).toBe(404);

    const noPerm = await t.userSession({ role: [{ resource: R, action: "view", scope: "all" }] });
    const denied = await t.request("POST", `/site/pages/${home.id}/versions/1/restore`, {
      session: noPerm,
      body: { version: home.version + 1 },
    });
    expect(denied.status).toBe(403);
  });
});
