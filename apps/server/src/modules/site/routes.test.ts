import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp, type TestSession } from "../../../test/helpers/app.ts";
import { pageDoc } from "../../../test/helpers/site-docs.ts";
import { DOC_BODY_LIMIT_BYTES } from "./routes.ts";

/**
 * T075: rotas de páginas e pré-visualização pela API (contracts/api.md, "Páginas" e
 * "Pré-visualização"). As regras do serviço ficam em `pages.test.ts`; aqui, o que é da rota:
 * limite de corpo de 1,25 MiB, caminho fixo antes do parâmetro e a pré-visualização com `as`,
 * `globals` e o aviso `globals_live_only`.
 */

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;

const MiB = 1024 * 1024;

async function setup(): Promise<{ t: TestApp; admin: TestSession; author: TestSession }> {
  const t = await createTestApp();
  const admin = t.loginAs(await t.createUser({ role: "admin" }));
  const role = t.db.get().prepare("SELECT id FROM access_roles WHERE seed_key = 'author'").get() as {
    id: number;
  };
  const author = await t.userSession({ username: "autora", role: role.id });
  return { t, admin, author };
}

/** Corpo com `pad` de `bytes` caracteres (o esquema recusa o campo a mais com `400`, não `413`). */
const padded = (base: Json, bytes: number): Json => ({ ...base, pad: "x".repeat(bytes) });

describe("rotas de páginas (T075)", () => {
  it("PUT …/draft e POST /site/preview aceitam até 1,25 MiB (acima de 1 MB) e recusam além com 413", async () => {
    expect(DOC_BODY_LIMIT_BYTES).toBe(1.25 * MiB);
    const { t, admin } = await setup();
    const created = (await (
      await t.request("POST", "/site/pages", { session: admin, body: { title: "Grande", slug: "grande" } })
    ).json()) as Json;
    const draft = { title: "Grande", loginOnly: false, doc: pageDoc(), version: created.version };
    const preview = { target: "page", doc: pageDoc(), globals: "live" };

    for (const [method, path, base] of [
      ["PUT", `/site/pages/${created.id}/draft`, draft],
      ["POST", "/site/preview", preview],
    ] as const) {
      const under = await t.request(method, path, {
        session: admin,
        body: padded(base, Math.floor(1.15 * MiB)),
      });
      expect(under.status, `${path} com 1,15 MiB`).not.toBe(413);
      const over = await t.request(method, path, {
        session: admin,
        body: padded(base, Math.floor(1.3 * MiB)),
      });
      expect(over.status, `${path} com 1,3 MiB`).toBe(413);
      expect(((await over.json()) as Json).error.code).toBe("payload_too_large");
    }

    // as demais rotas de páginas continuam em 1 MB
    const submit = await t.request("POST", `/site/pages/${created.id}/submit`, {
      session: admin,
      body: padded({ version: created.version }, Math.floor(1.15 * MiB)),
    });
    expect(submit.status).toBe(413);
  });

  it("GET /site/pages/review-count não cai em /site/pages/:id", async () => {
    const { t, admin } = await setup();
    const res = await t.request("GET", "/site/pages/review-count", { session: admin });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pending: 0 });
  });

  it("POST /site/preview: Autor com globais em rascunho recebe os publicados e o aviso globals_live_only", async () => {
    const { t, admin, author } = await setup();
    const body = { target: "page", doc: pageDoc(), globals: "draft", as: "login" };

    const asAuthor = await t.request("POST", "/site/preview", { session: author, body });
    expect(asAuthor.status).toBe(200);
    const res = (await asAuthor.json()) as Json;
    expect(res.warnings).toContainEqual(expect.objectContaining({ kind: "globals_live_only" }));
    expect(res.doc.scope).toBe("page");
    expect(res.theme).toBeTruthy();
    expect(Array.isArray(res.nav)).toBe(true);

    const asAdmin = (await (
      await t.request("POST", "/site/preview", { session: admin, body })
    ).json()) as Json;
    expect(asAdmin.warnings).not.toContainEqual(expect.objectContaining({ kind: "globals_live_only" }));
  });

  it("POST /site/preview: alvo de layout exige site.layout: view (Autor → 403 auditado)", async () => {
    const { t, author } = await setup();
    const before = (
      t.db.get().prepare("SELECT count(*) AS n FROM audit_events WHERE outcome = 'denied'").get() as {
        n: number;
      }
    ).n;
    const res = await t.request("POST", "/site/preview", {
      session: author,
      body: { target: "header", doc: pageDoc(), globals: "live" },
    });
    expect(res.status).toBe(403);
    const after = (
      t.db.get().prepare("SELECT count(*) AS n FROM audit_events WHERE outcome = 'denied'").get() as {
        n: number;
      }
    ).n;
    expect(after).toBe(before + 1);
  });

  it("POST /site/preview não grava nada", async () => {
    const { t, admin } = await setup();
    const count = () =>
      (
        t.db
          .get()
          .prepare("SELECT (SELECT count(*) FROM site_pages) + (SELECT count(*) FROM audit_events) AS n")
          .get() as {
          n: number;
        }
      ).n;
    const before = count();
    const res = await t.request("POST", "/site/preview", {
      session: admin,
      body: { target: "page", doc: pageDoc(), globals: "draft" },
    });
    expect(res.status).toBe(200);
    expect(count()).toBe(before);
  });
});
