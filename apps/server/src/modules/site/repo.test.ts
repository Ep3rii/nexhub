import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { migrate } from "../../core/db/migrator.ts";
import { m001 } from "./migrations/001.ts";
import { m002 } from "./migrations/002.ts";
import { createSiteRepo, pageStatus, VERSION_RETENTION } from "./repo.ts";

/**
 * T036: repositório do `site`. Situação derivada, histórico, publicação (ordem `rev_mismatch` →
 * `version_mismatch`, poda), página inicial, exclusão e `site_refs` gravado na mesma transação.
 */

const AT = "2026-12-04T10:00:00.000Z";
const DOC = JSON.stringify({ format: 1, scope: "page", types: {}, nodes: [] });

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db, [{ module: "site", migrations: [m001, m002] }]);
  const repo = createSiteRepo(() => db);
  return { db, repo };
}

function newPage(
  repo: ReturnType<typeof setup>["repo"],
  slug: string,
  refs = [] as { kind: "page" | "image"; id: number }[],
) {
  return repo.insertPage(
    {
      slug,
      ownerId: 7,
      areaId: 3,
      title: `Título ${slug}`,
      loginOnly: false,
      doc: DOC,
      createdFromTemplate: null,
    },
    7,
    AT,
    refs,
  );
}

describe("site repo", () => {
  it("deriva a situação pelas colunas e filtra a lista por ela", () => {
    const { repo } = setup();
    const id = newPage(repo, "servicos");
    let p = repo.page(id);
    expect(p && pageStatus(p)).toBe("draft");
    expect(repo.listPages({ status: "draft", limit: 10, offset: 0 }).rows.map((r) => r.id)).toEqual([id]);

    const pub = repo.publishPage(id, { version: 1, draftRev: 1 }, 7, AT, []);
    expect(pub).toMatchObject({ ok: true, number: 1 });
    p = repo.page(id);
    expect(p && pageStatus(p)).toBe("published");

    expect(repo.updatePageDraft(id, 2, { title: "Novo", loginOnly: false, doc: DOC }, 7, AT, [])).toBe(true);
    p = repo.page(id);
    expect(p && pageStatus(p)).toBe("changed");
    expect(repo.listPages({ status: "changed", limit: 10, offset: 0 }).total).toBe(1);

    expect(repo.unpublishPage(id, 3)).toBe(true);
    p = repo.page(id);
    expect(p && pageStatus(p)).toBe("unpublished");
    expect(repo.listPages({ status: "unpublished", limit: 10, offset: 0 }).rows[0]?.id).toBe(id);
    // a semente é a página inicial publicada
    expect(repo.listPages({ status: "published", limit: 10, offset: 0 }).rows.map((r) => r.slug)).toEqual([
      "pagina-inicial",
    ]);
  });

  it("aplica o alcance (dono e áreas) e a busca com curingas escapados", () => {
    const { repo } = setup();
    newPage(repo, "a-pagina");
    expect(repo.listPages({ scope: { areaIds: [3] }, limit: 10, offset: 0 }).total).toBe(1);
    expect(repo.listPages({ scope: { areaIds: [9] }, limit: 10, offset: 0 }).total).toBe(0);
    expect(repo.listPages({ scope: { areaIds: [] }, limit: 10, offset: 0 }).total).toBe(0);
    expect(repo.listPages({ scope: { ownerId: 8 }, limit: 10, offset: 0 }).total).toBe(0);
    expect(repo.listPages({ q: "%", limit: 10, offset: 0 }).total).toBe(0);
    expect(repo.listPages({ q: "a-pag", limit: 10, offset: 0 }).total).toBe(1);
  });

  it("publica conferindo draftRev antes de version e poda acima de 50 versões", () => {
    const { db, repo } = setup();
    const id = newPage(repo, "noticias", [{ kind: "image", id: 5 }]);
    expect(repo.publishPage(id, { version: 99, draftRev: 2 }, 7, AT, [])).toEqual({
      ok: false,
      reason: "rev_mismatch",
    });
    expect(repo.publishPage(id, { version: 99, draftRev: 1 }, 7, AT, [])).toEqual({
      ok: false,
      reason: "version_mismatch",
    });
    expect(repo.publishPage(999, { version: 1, draftRev: 1 }, 7, AT, [])).toEqual({
      ok: false,
      reason: "not_found",
    });

    let version = 1;
    let draftRev = 1;
    for (let i = 0; i < VERSION_RETENTION + 2; i++) {
      const r = repo.publishPage(id, { version, draftRev }, 7, AT, [{ kind: "image", id: 5 }]);
      expect(r.ok).toBe(true);
      version++;
      expect(repo.updatePageDraft(id, version, { title: "x", loginOnly: false, doc: DOC }, 7, AT, [])).toBe(
        true,
      );
      version++;
      draftRev++;
    }
    const versions = repo.pageVersions(id);
    expect(versions).toHaveLength(VERSION_RETENTION);
    expect(versions[0]?.number).toBe(VERSION_RETENTION + 2);
    expect(versions.at(-1)?.number).toBe(3);
    const pageVersionRefs = db
      .prepare("SELECT count(*) AS n FROM site_refs WHERE source_kind = 'page_version' AND target_id = 5")
      .get() as { n: number };
    expect(pageVersionRefs.n).toBe(VERSION_RETENTION);
    expect(repo.pageVersion(id, 1)).toBeUndefined();
    const live = repo.livePageBySlug("noticias");
    expect(live?.number).toBe(VERSION_RETENTION + 2);
    expect(repo.pageVersionById(live?.version_id ?? 0)?.number).toBe(VERSION_RETENTION + 2);
  });

  it("grava site_refs na mesma transação e desfaz tudo se a gravação falha", () => {
    const { repo } = setup();
    const target = newPage(repo, "destino");
    const id = newPage(repo, "origem", [
      { kind: "page", id: target },
      { kind: "page", id: target },
      { kind: "image", id: 4 },
    ]);
    expect(repo.refsFrom({ kind: "page_draft", id })).toEqual([
      { kind: "image", id: 4 },
      { kind: "page", id: target },
    ]);
    // slug inválido pelo CHECK: nada é gravado, nem as referências novas
    expect(() =>
      repo.updatePageDraft(id, 1, { title: "t", slug: "--", loginOnly: false, doc: DOC }, 7, AT, []),
    ).toThrow();
    expect(repo.refsFrom({ kind: "page_draft", id })).toHaveLength(2);
    expect(repo.page(id)?.version).toBe(1);
    expect(() =>
      repo.insertPage(
        {
          slug: "outra",
          ownerId: 1,
          areaId: null,
          title: "t",
          loginOnly: false,
          doc: DOC,
          createdFromTemplate: null,
        },
        1,
        AT,
        [{ kind: "image", id: 0 }],
      ),
    ).toThrow();
    expect(repo.pageBySlug("outra")).toBeUndefined();

    expect(repo.incomingPageRefs(target)).toEqual([
      { kind: "page", where: "draft", page_id: id, title: "Título origem", owner_id: 7, area_id: 3 },
    ]);
    repo.publishPage(id, { version: 1, draftRev: 1 }, 7, AT, [{ kind: "page", id: target }]);
    const nav = repo.global("nav");
    expect(nav).toBeDefined();
    repo.updateGlobalDraft("nav", nav?.version ?? 0, JSON.stringify({ v: 1, items: [] }), 1, AT, [
      { kind: "page", id: target },
    ]);
    const kinds = repo.incomingPageRefs(target).map((r) => `${r.kind}:${r.where}`);
    expect(kinds).toEqual(["nav:draft", "page:draft", "page:live"]);
    expect(repo.isReferenced({ kind: "image", id: 4 })).toBe(true);
    expect(() => repo.updateGlobalDraft("theme", 1, "{}", 1, AT, [{ kind: "image", id: 1 }])).toThrow();
  });

  it("classifica a imagem pelo uso", () => {
    const { repo } = setup();
    const id = newPage(repo, "galeria", [{ kind: "image", id: 11 }]);
    expect(repo.imageAccessClass(11)).toBe("internal");
    repo.updatePageDraft(id, 1, { title: "t", loginOnly: true, doc: DOC }, 7, AT, [
      { kind: "image", id: 11 },
    ]);
    repo.publishPage(id, { version: 2, draftRev: 2 }, 7, AT, [{ kind: "image", id: 11 }]);
    expect(repo.imageAccessClass(11)).toBe("restricted");
    expect(repo.hasLoginOnlyLivePage()).toBe(true);
    const footer = repo.global("footer");
    repo.updateGlobalDraft("footer", footer?.version ?? 0, footer?.draft_doc ?? "{}", 1, AT, [
      { kind: "image", id: 11 },
    ]);
    const f2 = repo.global("footer");
    const r = repo.publishGlobal(
      "footer",
      { version: f2?.version ?? 0, draftRev: f2?.draft_rev ?? 0 },
      1,
      AT,
      [{ kind: "image", id: 11 }],
    );
    expect(r).toMatchObject({ ok: true, number: 2 });
    expect(repo.imageAccessClass(11)).toBe("public");
    expect(repo.liveGlobal("footer")?.number).toBe(2);
    expect(repo.liveGlobals()).toHaveLength(4);
  });

  it("revisão, página inicial e exclusão", () => {
    const { db, repo } = setup();
    const id = newPage(repo, "sobre", [{ kind: "image", id: 2 }]);
    expect(repo.submitPage(id, 1, 7, AT)).toBe(true);
    expect(repo.countPending()).toBe(1);
    expect(repo.countPending({ areaIds: [4] })).toBe(0);
    expect(repo.returnPage(id, 2, "Revise o texto", 8, AT)).toBe(true);
    expect(repo.page(id)).toMatchObject({ review_state: "returned", review_comment: "Revise o texto" });
    expect(repo.submitPage(id, 3, 7, AT)).toBe(true);
    expect(repo.updatePageDraft(id, 4, { title: "t", loginOnly: false, doc: DOC }, 7, AT, [])).toBe(true);
    expect(repo.page(id)?.review_state).toBe("none");

    const home = repo.homePage();
    expect(repo.setHome(id, 5)).toBe(false); // não publicada
    const pub = repo.publishPage(id, { version: 5, draftRev: 2 }, 7, AT, [{ kind: "image", id: 2 }]);
    expect(pub.ok).toBe(true);
    expect(repo.setHome(id, 6)).toBe(true);
    expect(repo.homePage()?.id).toBe(id);
    expect(repo.liveHomePage()?.slug).toBe("sobre");
    expect(repo.unpublishPage(id, 7)).toBe(false); // é a inicial
    expect(repo.deletePage(id, 7)).toBe(false);
    const oldHome = repo.page(home?.id ?? 0);
    expect(oldHome?.version).toBe((home?.version ?? 0) + 1); // desmarcada conta como alteração
    expect(repo.setHome(oldHome?.id ?? 0, oldHome?.version ?? 0)).toBe(true);

    db.prepare(
      `INSERT INTO site_edit_sessions (token, target_kind, target_id, user_id, started_at, last_save_at, first_rev, last_rev)
       VALUES ('abcdefghijkl', 'page', ?, 7, ?, ?, 1, 1)`,
    ).run(id, AT, AT);
    expect(repo.deletePage(id, 7)).toBe(false); // version divergente
    expect(repo.deletePage(id, 8)).toBe(true);
    expect(repo.page(id)).toBeUndefined();
    expect(repo.pageVersions(id)).toEqual([]);
    expect(repo.refsTo({ kind: "image", id: 2 })).toEqual([]);
    expect((db.prepare("SELECT count(*) AS n FROM site_edit_sessions").get() as { n: number }).n).toBe(0);
  });

  it("poda as versões de global acima de 50 com as referências delas", () => {
    const { db, repo } = setup();
    const doc = repo.global("header")?.draft_doc ?? "{}";
    for (let i = 0; i < VERSION_RETENTION + 1; i++) {
      const g = repo.global("header");
      expect(repo.updateGlobalDraft("header", g?.version ?? 0, doc, 1, AT, [{ kind: "image", id: 9 }])).toBe(
        true,
      );
      const g2 = repo.global("header");
      const r = repo.publishGlobal(
        "header",
        { version: g2?.version ?? 0, draftRev: g2?.draft_rev ?? 0 },
        1,
        AT,
        [{ kind: "image", id: 9 }],
      );
      expect(r.ok).toBe(true);
    }
    const versions = repo.globalVersions("header");
    expect(versions).toHaveLength(VERSION_RETENTION);
    expect(versions[0]?.number).toBe(VERSION_RETENTION + 2);
    expect(repo.globalVersion("header", 2)).toBeUndefined();
    const n = db
      .prepare(
        "SELECT count(*) AS n FROM site_refs WHERE source_kind = 'global_version' AND source_key = 'header'",
      )
      .get() as { n: number };
    expect(n.n).toBe(VERSION_RETENTION);
    expect(repo.refsFrom({ kind: "global_draft", key: "header" })).toEqual([{ kind: "image", id: 9 }]);
  });

  it("dentro de uma transação externa desfaz documento e referências juntos", () => {
    const { db, repo } = setup();
    const id = newPage(repo, "aninhada", [{ kind: "image", id: 1 }]);
    db.exec("BEGIN");
    expect(repo.updatePageDraft(id, 1, { title: "t", loginOnly: false, doc: DOC }, 7, AT, [])).toBe(true);
    expect(repo.refsFrom({ kind: "page_draft", id })).toEqual([]);
    db.exec("ROLLBACK");
    expect(repo.page(id)?.version).toBe(1);
    expect(repo.refsFrom({ kind: "page_draft", id })).toEqual([{ kind: "image", id: 1 }]);
  });

  it("seções salvas e modelos gravam e apagam as referências", () => {
    const { repo } = setup();
    const s = repo.insertSection(
      { name: "Contatos", description: null, ownerId: 7, shared: false, doc: DOC },
      7,
      AT,
      [{ kind: "image", id: 3 }],
    );
    expect(repo.countSections(7)).toEqual({ own: 1, personal: 1, shared: 0 });
    expect(repo.listSections(8)).toEqual([]);
    expect(() => repo.updateSection(s, 1, { doc: DOC }, 7, AT)).toThrow();
    expect(repo.updateSection(s, 1, { shared: true }, 7, AT)).toBe(true);
    expect(repo.listSections(8).map((x) => x.id)).toEqual([s]);
    expect(repo.deleteSection(s, 2)).toBe(true);
    expect(repo.isReferenced({ kind: "image", id: 3 })).toBe(false);

    expect(repo.templateNameTaken("Página DE serviço")).toBe(true);
    const t = repo.insertTemplate({ name: "Outro", description: null, doc: DOC, position: 1 }, 1, AT, [
      { kind: "image", id: 6 },
    ]);
    expect(repo.listTemplates().map((x) => x.name)).toEqual(["Página de serviço", "Outro"]);
    expect(repo.updateTemplate(t, 1, { doc: DOC }, 1, AT, [])).toBe(true);
    expect(repo.isReferenced({ kind: "image", id: 6 })).toBe(false);
    expect(repo.deleteTemplate(t, 2)).toBe(true);
    expect(repo.countTemplates()).toBe(1);
  });
});
