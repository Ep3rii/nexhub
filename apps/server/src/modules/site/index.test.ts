import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import type { SessionService, SiteService } from "../service-contracts.ts";
import { siteInternals } from "./index.ts";

// T039: registro do módulo `site` (data-model.md, "Permissões"), `areaUsage`, demanda de login e
// `SiteService.registerBlockValidator`.

const EMPTY_DOC = JSON.stringify({ schemaVersion: 1, nodes: [] });

describe("módulo site: registro", () => {
  it("registra site.pages, site.navigation e site.layout como em data-model.md", async () => {
    const t = await createTestApp();
    const pages = t.ctx.resources.get("site.pages");
    expect(pages).toMatchObject({
      label: "Páginas do site",
      actions: ["view", "create", "edit", "delete", "publish"],
      ownable: true,
      areaScoped: true,
    });
    for (const id of ["site.navigation", "site.layout"]) {
      expect(t.ctx.resources.get(id)).toMatchObject({
        actions: ["view", "edit", "publish"],
        ownable: false,
        areaScoped: false,
      });
      expect(t.ctx.resources.get(id)?.adminOnly).toBeFalsy();
    }
  });

  it("aplica os defaultGrants nos perfis da semente (Editor com delete: all nas páginas)", async () => {
    const t = await createTestApp();
    const grants = (seed: string) =>
      t.db
        .get()
        .prepare(
          `SELECT p.resource, p.action, p.scope FROM access_role_permissions p
           JOIN access_roles r ON r.id = p.role_id
           WHERE r.seed_key = ? AND p.resource LIKE 'site.%' AND p.scope <> 'none'
           ORDER BY p.resource, p.action`,
        )
        .all(seed)
        .map((r) => {
          const row = r as { resource: string; action: string; scope: string };
          return `${row.resource}:${row.action}:${row.scope}`;
        });
    expect(grants("editor")).toEqual([
      "site.layout:edit:all",
      "site.layout:publish:all",
      "site.layout:view:all",
      "site.navigation:edit:all",
      "site.navigation:publish:all",
      "site.navigation:view:all",
      "site.pages:create:all",
      "site.pages:delete:all",
      "site.pages:edit:all",
      "site.pages:publish:all",
      "site.pages:view:all",
    ]);
    expect(grants("author")).toEqual(["site.pages:create:all", "site.pages:edit:own", "site.pages:view:all"]);
  });

  it("areaUsage conta as páginas da área e impede excluí-la", async () => {
    const t = await createTestApp();
    const admin = await t.userSession({ role: "admin" });
    const area = (await (
      await t.request("POST", "/areas", { session: admin, body: { name: "RH" } })
    ).json()) as {
      id: number;
    };
    const { repo } = siteInternals(t.ctx);
    const counts = async () => {
      let n = 0;
      for (const p of t.ctx.providers.areaUsage) n += await p.countItemsInArea(area.id);
      return n;
    };
    expect(await counts()).toBe(0);
    repo.insertPage(
      {
        slug: "beneficios",
        ownerId: null,
        areaId: area.id,
        title: "Benefícios",
        loginOnly: false,
        doc: EMPTY_DOC,
        createdFromTemplate: null,
      },
      null,
      "2026-12-02T12:00:00.000Z",
      [],
    );
    expect(await counts()).toBe(1);
    const del = await t.request("DELETE", `/areas/${area.id}`, { session: admin });
    expect(del.status).toBe(409);
  });

  it("demanda de login: só página publicada com a versão somente com login", async () => {
    const t = await createTestApp();
    const sessions = t.ctx.service<SessionService>("auth");
    expect(sessions.publicLoginAvailable()).toBe(false);
    const { repo } = siteInternals(t.ctx);
    const now = "2026-12-02T12:00:00.000Z";
    const id = repo.insertPage(
      {
        slug: "restrita",
        ownerId: null,
        areaId: null,
        title: "Restrita",
        loginOnly: true,
        doc: EMPTY_DOC,
        createdFromTemplate: null,
      },
      null,
      now,
      [],
    );
    // rascunho "somente com login" não publicado não cria demanda
    expect(sessions.publicLoginAvailable()).toBe(false);
    const row = t.db.get().prepare("SELECT draft_rev, version FROM site_pages WHERE id = ?").get(id) as {
      draft_rev: number;
      version: number;
    };
    const res = repo.publishPage(id, { draftRev: row.draft_rev, version: row.version }, null, now, []);
    expect(res.ok).toBe(true);
    expect(sessions.publicLoginAvailable()).toBe(true);
    repo.unpublishPage(id, row.version + 1);
    expect(sessions.publicLoginAvailable()).toBe(false);
  });

  it("SiteService.registerBlockValidator aceita bloco da lista e recusa tipo desconhecido", async () => {
    const t = await createTestApp();
    const site = t.ctx.service<SiteService>("site");
    expect(() => site.registerBlockValidator("Text", () => null)).not.toThrow();
    expect(() => site.registerBlockValidator("NaoExiste", () => null)).toThrow();
  });
});
