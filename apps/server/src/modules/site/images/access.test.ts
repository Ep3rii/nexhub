import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp, type TestSession } from "../../../../test/helpers/app.ts";
import type { SessionInfo } from "../../../core/modules/types.ts";
import { siteInternals } from "../index.ts";
import { IMAGE_MOUNT, IMAGE_NAME_RE } from "./access.ts";
import { storeImage } from "./store.ts";

/**
 * T073: `lookup` de `/media/site/*` (research R12) pela classe derivada de `site_refs`. A matriz
 * completa pelo HTTP, com os cabeçalhos exatos, fica em `apps/server/test/media-access.test.ts`
 * (T056); aqui, a decisão do módulo e o registro do `publicFiles` `dir`.
 */

const FIXTURES = resolve(fileURLToPath(import.meta.url), "../../../../../test/fixtures/images");
const DOC = JSON.stringify({ format: 1, scope: "page", types: {}, nodes: [] });

async function setup() {
  const t = await createTestApp();
  const { repo, images } = siteInternals(t.ctx);
  const now = () => t.clock.now().toISOString();
  const store = async (name: string) =>
    (
      await storeImage(
        {
          db: () => t.db.get(),
          dataDir: t.config.dataDir,
          maxBytes: t.config.imageMaxBytes,
          clock: t.clock.now,
        },
        [new Uint8Array(readFileSync(join(FIXTURES, name)))],
        null,
      )
    ).image;
  /** Página publicada que referencia a imagem. */
  const publishPage = (slug: string, imageId: number, loginOnly: boolean) => {
    const id = repo.insertPage(
      { slug, ownerId: null, areaId: null, title: slug, loginOnly, doc: DOC, createdFromTemplate: null },
      null,
      now(),
      [{ kind: "image", id: imageId }],
    );
    expect(
      repo.publishPage(id, { version: 1, draftRev: 1 }, null, now(), [{ kind: "image", id: imageId }]),
    ).toMatchObject({ ok: true });
  };
  const info = async (s: TestSession | null): Promise<SessionInfo | null> =>
    s ? await t.ctx.providers.sessionResolver.resolve(s.token, t.clock.now()) : null;
  const lookup = async (img: { sha256: string; ext: string }, s: TestSession | null) =>
    images.lookup(`${img.sha256}.${img.ext}`, await info(s));
  return { t, repo, store, publishPage, lookup };
}

const PAGES_VIEW = [{ resource: "site.pages", action: "view", scope: "all" }] as const;
const LAYOUT_VIEW = [{ resource: "site.layout", action: "view", scope: "all" }] as const;

async function sessions(t: TestApp) {
  return {
    site: await t.userSession({ role: [], channel: "site" }),
    panelNone: await t.userSession({ role: [] }),
    panelPages: await t.userSession({ role: [...PAGES_VIEW] }),
    panelLayout: await t.userSession({ role: [...LAYOUT_VIEW] }),
    sitePages: await t.userSession({ role: [...PAGES_VIEW], channel: "site" }),
    pending: await t.userSession({ role: [...PAGES_VIEW], mustChangePassword: true }),
    admin: await t.userSession({ role: "admin" }),
  };
}

describe("lookup das imagens do site", () => {
  it("pública: sem sessão, cache imutável e Content-Type do banco", async () => {
    const { store, publishPage, lookup } = await setup();
    const img = await store("base.png");
    publishPage("publica", img.id, false);
    expect(await lookup(img, null)).toEqual({ contentType: "image/png", cache: "immutable" });
  });

  it("pública também pela versão publicada do cabeçalho", async () => {
    const { repo, store, lookup } = await setup();
    const img = await store("base.webp");
    const live = repo.liveGlobal("header")!;
    repo.replaceRefs({ kind: "global_version", id: live.id, key: "header" }, [{ kind: "image", id: img.id }]);
    expect(await lookup(img, null)).toEqual({ contentType: "image/webp", cache: "immutable" });
  });

  it("restrita: sessão válida de qualquer canal, sem troca de senha pendente, no-store", async () => {
    const { t, store, publishPage, lookup } = await setup();
    const s = await sessions(t);
    const img = await store("base.jpg");
    publishPage("restrita", img.id, true);
    expect(await lookup(img, null)).toBeNull();
    expect(await lookup(img, s.pending)).toBeNull();
    for (const ok of [s.site, s.panelNone, s.panelPages]) {
      expect(await lookup(img, ok)).toEqual({ contentType: "image/jpeg", cache: "no-store" });
    }
  });

  it("interna: só sessão panel com site.pages: view (ou Administrador)", async () => {
    const { t, repo, store, lookup } = await setup();
    const s = await sessions(t);
    const img = await store("base.png");
    repo.insertSection({ name: "S", description: null, ownerId: null, shared: true, doc: DOC }, null, "x", [
      { kind: "image", id: img.id },
    ]);
    for (const denied of [null, s.site, s.sitePages, s.panelNone, s.panelLayout, s.pending]) {
      expect(await lookup(img, denied)).toBeNull();
    }
    for (const ok of [s.panelPages, s.admin]) {
      expect(await lookup(img, ok)).toEqual({ contentType: "image/png", cache: "no-store" });
    }
  });

  it("interna de header/footer (rascunho ou histórico): site.layout: view também vale", async () => {
    const { t, repo, store, lookup } = await setup();
    const s = await sessions(t);
    const img = await store("base.png");
    repo.replaceRefs({ kind: "global_draft", key: "footer" }, [{ kind: "image", id: img.id }]);
    expect(await lookup(img, s.panelLayout)).toEqual({ contentType: "image/png", cache: "no-store" });
    expect(await lookup(img, s.panelPages)).toEqual({ contentType: "image/png", cache: "no-store" });
    expect(await lookup(img, s.panelNone)).toBeNull();
    expect(await lookup(img, s.site)).toBeNull();
  });

  it("sem referência é interna; nome com outra extensão ou SHA inexistente → null", async () => {
    const { t, store, lookup } = await setup();
    const s = await sessions(t);
    const img = await store("base.png");
    expect(await lookup(img, null)).toBeNull();
    expect(await lookup(img, s.panelPages)).toEqual({ contentType: "image/png", cache: "no-store" });
    expect(await lookup({ sha256: img.sha256, ext: "jpg" }, s.admin)).toBeNull();
    expect(await lookup({ sha256: "0".repeat(64), ext: "png" }, s.admin)).toBeNull();
  });
});

describe("registro de /media/site", () => {
  it("nome estrito: SHA-256 minúsculo e extensão gravada", () => {
    expect(IMAGE_NAME_RE.test(`${"a".repeat(64)}.png`)).toBe(true);
    for (const bad of [
      `${"A".repeat(64)}.png`,
      `${"a".repeat(63)}.png`,
      `${"a".repeat(64)}.svg`,
      `${"a".repeat(64)}.png.html`,
    ]) {
      expect(IMAGE_NAME_RE.test(bad)).toBe(false);
    }
  });

  it("o módulo monta o publicFiles dir e o núcleo serve a imagem pública", async () => {
    const { t, store, publishPage } = await setup();
    const img = await store("base.png");
    publishPage("http", img.id, false);
    const ok = await t.app.request(`http://127.0.0.1:8020${IMAGE_MOUNT}/${img.sha256}.png`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(ok.headers.get("content-security-policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'; sandbox",
    );
    expect(ok.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(new Uint8Array(await ok.arrayBuffer()).length).toBe(img.bytes);
    const internal = await store("base.webp");
    const denied = await t.app.request(`http://127.0.0.1:8020${IMAGE_MOUNT}/${internal.sha256}.webp`);
    const missing = await t.app.request(`http://127.0.0.1:8020${IMAGE_MOUNT}/${"0".repeat(64)}.webp`);
    for (const res of [denied, missing]) {
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
    }
  });
});
