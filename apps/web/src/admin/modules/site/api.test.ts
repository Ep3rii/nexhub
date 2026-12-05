import { THEME_SEED } from "@nexhub/shared/site/theme";
import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "../../api/client.ts";
import { createSiteApi } from "./api.ts";

/** Cliente tipado do site (T077): caminhos, consultas, corpos e validação das respostas. */

function json(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function setup(...responses: Response[]) {
  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error("resposta não simulada");
    return next;
  });
  const api = createApiClient({ fetch: fetch as unknown as typeof globalThis.fetch });
  api.setCsrfToken("csrf-1");
  const site = createSiteApi(api);
  const call = (i = 0) => {
    const [u, init] = fetch.mock.calls[i] ?? [];
    const url = new URL(String(u), "http://localhost");
    const headers = new Headers(init?.headers);
    return { method: init?.method, path: url.pathname, query: url.searchParams, headers, body: init?.body };
  };
  return { site, fetch, call };
}

const person = { id: 7, displayName: "Bia Autora" };
const theme = { versionId: 3, doc: THEME_SEED };
const doc = { format: 1, scope: "page", types: {}, nodes: [] };

const pageItem = {
  id: 1,
  slug: "inicio",
  title: "Início",
  status: "published",
  review: "none",
  isHome: true,
  loginOnly: false,
  areaId: null,
  owner: person,
  updatedAt: "2026-12-04T12:00:00.000Z",
  publishedAt: "2026-12-04T12:00:00.000Z",
  liveVersion: 2,
};

async function catchErr(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error("esperava erro");
}

describe("cliente do site", () => {
  it("lista páginas com os filtros na consulta e valida os itens", async () => {
    const { site, call } = setup(json(200, { items: [pageItem], page: 1, pageSize: 25, total: 1 }));
    const res = await site.pages.list({ q: "rh", status: "changed", review: "pending", page: 2 });
    expect(res.items[0]?.slug).toBe("inicio");
    const c = call();
    expect(c.method).toBe("GET");
    expect(c.path).toBe("/api/v1/site/pages");
    expect(Object.fromEntries(c.query)).toEqual({ q: "rh", status: "changed", review: "pending", page: "2" });
  });

  it("resposta fora do formato vira bad_response (nunca dado meio lido)", async () => {
    const { site } = setup(
      json(200, { items: [{ ...pageItem, status: "rascunho" }], page: 1, pageSize: 25, total: 1 }),
    );
    const e = await catchErr(site.pages.list());
    expect(e).toBeInstanceOf(ApiError);
    expect(e.code).toBe("bad_response");
  });

  it("contador de revisão, endereço livre e opções", async () => {
    const { site, call } = setup(
      json(200, { pending: 3 }),
      json(200, { available: false, reason: "slug_taken" }),
      json(200, { items: [{ id: 2, name: "RH" }] }),
      json(200, {
        items: [{ id: 1, title: "Início", slug: "inicio", status: "published", loginOnly: false }],
      }),
    );
    expect(await site.pages.reviewCount()).toEqual({ pending: 3 });
    expect(call(0).path).toBe("/api/v1/site/pages/review-count");

    expect(await site.slugAvailable("ferias", 9)).toEqual({ available: false, reason: "slug_taken" });
    expect(call(1).path).toBe("/api/v1/site/slug-available");
    expect(Object.fromEntries(call(1).query)).toEqual({ slug: "ferias", exceptId: "9" });

    expect((await site.areaOptions()).items).toEqual([{ id: 2, name: "RH" }]);
    expect((await site.pageOptions()).items[0]?.slug).toBe("inicio");
    expect(call(3).query.has("q")).toBe(false);
  });

  it("cria, lê e salva o rascunho com o token CSRF", async () => {
    const { site, call } = setup(
      json(201, { id: 5, version: 1 }),
      json(200, {
        id: 5,
        slug: "ferias",
        slugLocked: false,
        isHome: false,
        areaId: 2,
        owner: person,
        draft: { title: "Férias", loginOnly: false, doc, rev: 1, savedAt: "2026-12-04T12:00:00.000Z" },
        live: null,
        review: { state: "none" },
        warnings: [],
        theme,
        version: 1,
      }),
      json(200, {
        version: 2,
        rev: 2,
        savedAt: "2026-12-04T12:01:00.000Z",
        warnings: [{ path: "nodes[0]", kind: "incomplete" }],
      }),
    );
    expect(await site.pages.create({ title: "Férias", slug: "ferias", areaId: 2 })).toEqual({
      id: 5,
      version: 1,
    });
    expect(call(0).method).toBe("POST");
    expect(call(0).headers.get("x-csrf-token")).toBe("csrf-1");
    expect(JSON.parse(String(call(0).body))).toEqual({ title: "Férias", slug: "ferias", areaId: 2 });

    const page = await site.pages.get(5);
    expect(page.theme.versionId).toBe(3);
    expect(page.draft.doc).toEqual(doc);

    const saved = await site.pages.saveDraft(5, {
      title: "Férias",
      loginOnly: false,
      doc,
      version: 1,
      autosave: true,
      themeVersionId: 3,
    });
    expect(saved.rev).toBe(2);
    expect(call(2).method).toBe("PUT");
    expect(call(2).path).toBe("/api/v1/site/pages/5/draft");
    expect(JSON.parse(String(call(2).body))).toMatchObject({ autosave: true, themeVersionId: 3 });
  });

  it("revisão, publicação com draftRev, inicial e exclusão com ?version=", async () => {
    const { site, call } = setup(
      json(200, { version: 3 }),
      json(200, { version: 4 }),
      json(200, { version: 5, liveVersion: 1 }),
      json(200, { version: 6 }),
      json(200, { version: 7 }),
      new Response(null, { status: 204 }),
    );
    await site.pages.submit(5, 2);
    await site.pages.return(5, "Ajuste o título", 3);
    expect(await site.pages.publish(5, 4, 9)).toEqual({ version: 5, liveVersion: 1 });
    await site.pages.unpublish(5, 5);
    await site.pages.setHome(5, 6);
    await site.pages.remove(5, 7);

    expect(call(0).path).toBe("/api/v1/site/pages/5/submit");
    expect(JSON.parse(String(call(1).body))).toEqual({ comment: "Ajuste o título", version: 3 });
    expect(JSON.parse(String(call(2).body))).toEqual({ version: 4, draftRev: 9 });
    expect(call(3).path).toBe("/api/v1/site/pages/5/unpublish");
    expect(call(4).path).toBe("/api/v1/site/pages/5/home");
    expect(call(5).method).toBe("DELETE");
    expect(call(5).path).toBe("/api/v1/site/pages/5");
    expect(call(5).query.get("version")).toBe("7");
  });

  it("rev_mismatch chega como ApiError com o reason", async () => {
    const { site } = setup(
      json(409, {
        error: { code: "conflict", reason: "rev_mismatch", message: "O rascunho mudou.", ref: "r-1" },
      }),
    );
    const e = await catchErr(site.pages.publish(5, 4, 9));
    expect(e.code).toBe("conflict");
    expect(e.reason).toBe("rev_mismatch");
  });

  it("referências, versões e restauração", async () => {
    const { site, call } = setup(
      json(200, {
        total: 3,
        incoming: [{ kind: "nav", where: "live", count: 1 }],
        hidden: { pages: 2 },
      }),
      json(200, {
        items: [
          {
            number: 2,
            title: "Férias",
            loginOnly: false,
            createdAt: "2026-12-04T12:00:00.000Z",
            createdBy: person,
            live: true,
          },
        ],
      }),
      json(200, { version: 8, rev: 4 }),
    );
    expect((await site.pages.refs(5)).hidden.pages).toBe(2);
    expect((await site.pages.versions(5)).items[0]?.live).toBe(true);
    expect(await site.pages.restore(5, 2, 7)).toEqual({ version: 8, rev: 4 });
    expect(call(2).path).toBe("/api/v1/site/pages/5/versions/2/restore");
    expect(JSON.parse(String(call(2).body))).toEqual({ version: 7 });
  });

  it("pré-visualização envia alvo, globais e como quem vê", async () => {
    const { site, call } = setup(
      json(200, {
        doc,
        nav: [],
        header: { ...doc, scope: "header" },
        footer: { ...doc, scope: "footer" },
        theme: theme.doc,
        warnings: ["globals_live_only"],
      }),
    );
    const res = await site.preview({ target: "page", doc, globals: "draft", as: "login" });
    expect(res.warnings).toEqual(["globals_live_only"]);
    expect(call().path).toBe("/api/v1/site/preview");
    expect(JSON.parse(String(call().body))).toEqual({ target: "page", doc, globals: "draft", as: "login" });
  });

  it("imagens: lista com maxBytes, envio bruto por POST e exclusão", async () => {
    const image = {
      id: 4,
      src: `/media/site/${"a".repeat(64)}.png`,
      mime: "image/png",
      bytes: 1024,
      width: 10,
      height: 10,
      altDefault: null,
      uploadedAt: "2026-12-04T12:00:00.000Z",
      uploadedBy: person,
      usageCount: 0,
    };
    const { site, call } = setup(
      json(200, { items: [image], page: 1, pageSize: 25, total: 1, maxBytes: 5_242_880 }),
      json(201, { ...image, sha256: "a".repeat(64), duplicate: false }),
      json(200, { version: 2 }),
      new Response(null, { status: 204 }),
    );
    expect((await site.images.list({ q: "logo" })).maxBytes).toBe(5_242_880);
    expect(call(0).query.get("q")).toBe("logo");

    const file = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
    expect((await site.images.upload(file)).duplicate).toBe(false);
    expect(call(1).method).toBe("POST");
    expect(call(1).path).toBe("/api/v1/site/images");
    expect(call(1).headers.get("content-type")).toBe("application/octet-stream");
    expect(call(1).body).toBe(file);

    await site.images.setAlt(4, "Logotipo", 1);
    expect(JSON.parse(String(call(2).body))).toEqual({ altDefault: "Logotipo", version: 1 });
    await site.images.remove(4, 2);
    expect(call(3).query.get("version")).toBe("2");
  });
});
