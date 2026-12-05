import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { IMAGE_GC_JOB_ID } from "../src/modules/site/images/gc.ts";
import { IMAGE_DIR } from "../src/modules/site/images/store.ts";
import { siteInternals } from "../src/modules/site/index.ts";
import { createTestApp, type TestApp, type TestSession } from "./helpers/app.ts";

/**
 * T056: acesso às imagens do site (research R12, R14; contracts/api.md, "Arquivos públicos fora de
 * `/api`" e "Imagens"; quickstart 23). Pelo HTTP e pelo banco:
 *
 * - classes pública, restrita e interna com a matriz de sessões (anônimo, `site`, `panel` sem
 *   permissão, `panel` com `site.pages: view`, `panel` só com `site.layout: view` para imagem de
 *   cabeçalho/rodapé em rascunho ou histórico, troca de senha pendente);
 * - `404` idêntico ao de imagem inexistente para quem não tem acesso; cabeçalhos exatos;
 * - envio acima de `NEXHUB_IMAGE_MAX_BYTES` → `413` sem sobra em `data/tmp`; `maxBytes` na lista;
 * - `409 image_in_use` com a lista de usos filtrada para perfil restrito a área;
 * - job `site.images.gc`: 30 dias sem referência, arquivo sem linha com mais de 1 h, um evento
 *   `site.image.delete` `sem_uso` gravado como sistema.
 */

const FIXTURES = resolve(fileURLToPath(import.meta.url), "../fixtures/images");
const BASE = "http://127.0.0.1:8020";
const DOC = JSON.stringify({ format: 1, scope: "page", types: {}, nodes: [] });
const DAY = 86_400_000;
const HOUR = 3_600_000;

const CSP = "default-src 'none'; frame-ancestors 'none'; sandbox";
const IMMUTABLE = "private, max-age=31536000, immutable";

const PAGES_VIEW = { resource: "site.pages", action: "view", scope: "all" } as const;
const LAYOUT_VIEW = { resource: "site.layout", action: "view", scope: "all" } as const;

interface Uploaded {
  id: number;
  sha256: string;
  src: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  altDefault: string | null;
  duplicate: boolean;
}

const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));

/** PNG RGB 4×4 de uma cor só: conteúdo distinto por `seed` (cada um vira uma imagem nova). */
function png(seed: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0);
  ihdr.writeUInt32BE(4, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.from([
    0,
    ...Array.from({ length: 4 }, () => [seed & 255, (seed >> 8) & 255, 99]).flat(),
  ]);
  const raw = Buffer.concat([row, row, row, row]);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

async function setup(config: Parameters<typeof createTestApp>[0] = {}) {
  const t = await createTestApp(config);
  const { repo } = siteInternals(t.ctx);
  const admin = t.loginAs(await t.createUser({ role: "admin", username: "chefe" }));
  const now = () => t.clock.now().toISOString();

  async function upload(name: string | Uint8Array, session: TestSession = admin): Promise<Uploaded> {
    const rawBody = typeof name === "string" ? fixture(name) : name;
    const res = await t.request("POST", "/site/images", { session, rawBody });
    expect([200, 201]).toContain(res.status);
    return (await res.json()) as Uploaded;
  }

  /** Página com a imagem no rascunho; `publish` também a publica. */
  function page(
    slug: string,
    imageId: number,
    o: { loginOnly?: boolean; publish?: boolean; areaId?: number | null } = {},
  ): number {
    const refs = [{ kind: "image" as const, id: imageId }];
    const id = repo.insertPage(
      {
        slug,
        ownerId: null,
        areaId: o.areaId ?? null,
        title: `Título ${slug}`,
        loginOnly: o.loginOnly ?? false,
        doc: DOC,
        createdFromTemplate: null,
      },
      null,
      now(),
      refs,
    );
    if (o.publish) {
      expect(repo.publishPage(id, { version: 1, draftRev: 1 }, null, now(), refs)).toMatchObject({
        ok: true,
      });
    }
    return id;
  }

  /** Publica o global com as referências dadas. */
  function publishGlobal(key: "header" | "footer", refs: Array<{ kind: "image"; id: number }>): void {
    const g = repo.global(key)!;
    expect(
      repo.publishGlobal(key, { version: g.version, draftRev: g.draft_rev }, null, now(), refs),
    ).toMatchObject({ ok: true });
  }

  const media = (img: { sha256: string; src?: string }, s?: TestSession) => {
    const headers = new Headers();
    if (s) headers.set("cookie", `nexhub_session=${s.token}`);
    return t.app.request(`${BASE}${img.src ?? `/media/site/${img.sha256}.png`}`, { headers });
  };

  return { t, repo, admin, upload, page, publishGlobal, media };
}

async function sessions(t: TestApp) {
  return {
    site: await t.userSession({ role: [], channel: "site" }),
    panelNone: await t.userSession({ role: [] }),
    panelPages: await t.userSession({ role: [PAGES_VIEW] }),
    panelLayout: await t.userSession({ role: [LAYOUT_VIEW] }),
    pending: await t.userSession({ role: [PAGES_VIEW], mustChangePassword: true }),
  };
}

type Sessions = Awaited<ReturnType<typeof sessions>>;
type Who = "anon" | keyof Sessions;

/** Cabeçalhos fixos de toda resposta de `/media/site/*` (research R12). */
function expectFixedHeaders(res: Response): void {
  expect(res.headers.get("content-security-policy")).toBe(CSP);
  expect(res.headers.get("content-disposition")).toBe("inline");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  expect(res.headers.get("referrer-policy")).toBe("same-origin");
}

/** Cabeçalhos que distinguem uma resposta (o `404` sem acesso tem de ser igual ao inexistente). */
function headerSnapshot(res: Response): Record<string, string | null> {
  const keys = [
    "content-type",
    "content-length",
    "cache-control",
    "vary",
    "content-security-policy",
    "content-disposition",
    "x-content-type-options",
    "cross-origin-resource-policy",
    "referrer-policy",
  ];
  return Object.fromEntries(keys.map((k) => [k, res.headers.get(k)]));
}

async function expectGranted(res: Response, img: Uploaded, cache: "immutable" | "no-store") {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe(img.mime);
  expectFixedHeaders(res);
  if (cache === "immutable") {
    expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
    expect(res.headers.get("vary")).toBeNull();
  } else {
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("vary")).toBe("Cookie");
  }
  expect(new Uint8Array(await res.arrayBuffer()).length).toBe(img.bytes);
}

/** O mesmo `404` de uma imagem inexistente: status, cabeçalhos e corpo vazio. */
async function expectSameAsMissing(res: Response, missing: Response) {
  expect(res.status).toBe(404);
  expect(headerSnapshot(res)).toEqual(headerSnapshot(missing.clone()));
  expect(await res.text()).toBe("");
}

describe("acesso às imagens /media/site (matriz completa)", () => {
  it("pública, restrita e interna, com o mesmo 404 para quem não tem acesso", async () => {
    const { t, upload, page, publishGlobal, media } = await setup();
    const s = await sessions(t);
    const missingRes = await media({ sha256: "0".repeat(64) });
    expect(missingRes.status).toBe(404);
    expectFixedHeaders(missingRes);
    expect(missingRes.headers.get("cache-control")).toBe("no-store");

    const publicImg = await upload("base.png");
    page("publica", publicImg.id, { publish: true });
    const restrictedImg = await upload("base.jpg");
    page("restrita", restrictedImg.id, { publish: true, loginOnly: true });
    const draftImg = await upload(png(3));
    page("rascunho", draftImg.id);
    // cabeçalho: uma publicada (pública) e uma só no histórico (interna)
    const headerLive = await upload(png(4));
    const headerHistory = await upload(png(1));
    publishGlobal("header", [{ kind: "image", id: headerHistory.id }]);
    publishGlobal("header", [{ kind: "image", id: headerLive.id }]);
    // rodapé: só no rascunho (interna)
    const footerDraft = await upload(png(2));
    siteInternals(t.ctx).repo.replaceRefs({ kind: "global_draft", key: "footer" }, [
      { kind: "image", id: footerDraft.id },
    ]);

    type Row = [Uploaded, "public" | "restricted" | "internal" | "layout", string];
    const rows: Row[] = [
      [publicImg, "public", "página publicada"],
      [headerLive, "public", "cabeçalho publicado"],
      [restrictedImg, "restricted", "página somente com login"],
      [draftImg, "internal", "rascunho de página"],
      [headerHistory, "layout", "histórico do cabeçalho"],
      [footerDraft, "layout", "rascunho do rodapé"],
    ];
    const allowed: Record<Row[1], Who[]> = {
      public: ["anon", "site", "panelNone", "panelPages", "panelLayout", "pending"],
      restricted: ["site", "panelNone", "panelPages", "panelLayout"],
      internal: ["panelPages"],
      layout: ["panelPages", "panelLayout"],
    };
    const who: Who[] = ["anon", "site", "panelNone", "panelPages", "panelLayout", "pending"];
    for (const [img, cls, what] of rows) {
      for (const w of who) {
        const res = await media(img, w === "anon" ? undefined : s[w]);
        if (allowed[cls].includes(w)) {
          await expectGranted(res, img, cls === "public" ? "immutable" : "no-store").catch((err: unknown) => {
            throw new Error(`${what} / ${w}: ${String(err)}`);
          });
        } else {
          await expectSameAsMissing(res, missingRes).catch((err: unknown) => {
            throw new Error(`${what} / ${w}: ${String(err)}`);
          });
        }
      }
    }
  });

  it("nome fora do padrão ou extensão trocada: o mesmo 404", async () => {
    const { upload, page, media } = await setup();
    const img = await upload("base.png");
    page("publica", img.id, { publish: true });
    const missing = await media({ sha256: "0".repeat(64) });
    for (const src of [
      `/media/site/${img.sha256}.jpg`,
      `/media/site/${img.sha256.toUpperCase()}.png`,
      `/media/site/${img.sha256}.png.html`,
      `/media/site/${img.sha256}.svg`,
    ]) {
      await expectSameAsMissing(await media({ sha256: img.sha256, src }), missing);
    }
  });
});

describe("envio e lista de imagens", () => {
  it("POST /site/images: 201 com os dados da imagem, 200 duplicada, src servido", async () => {
    const { t, admin, upload, media } = await setup();
    const first = await upload("base.png");
    expect(first).toMatchObject({ mime: "image/png", duplicate: false, altDefault: null });
    expect(first.src).toBe(`/media/site/${first.sha256}.png`);
    const again = await t.request("POST", "/site/images", { session: admin, rawBody: fixture("base.png") });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ id: first.id, duplicate: true });
    // sem referência: interna, só para quem tem `site.pages: view` no painel
    expect((await media(first, admin)).status).toBe(200);
    expect((await media(first)).status).toBe(404);
    // `own` basta para enviar (research R14)
    const author = await t.userSession({ role: [{ resource: "site.pages", action: "edit", scope: "own" }] });
    expect(
      (await t.request("POST", "/site/images", { session: author, rawBody: fixture("base.jpg") })).status,
    ).toBe(201);
  });

  it("acima de NEXHUB_IMAGE_MAX_BYTES: 413 e nenhum parcial em data/tmp nem em uploads/site", async () => {
    const max = 2048;
    const { t, admin } = await setup({ config: { imageMaxBytes: max } });
    const tmp = join(t.config.dataDir, "tmp");
    const leftovers = () => (existsSync(tmp) ? readdirSync(tmp) : []);
    const stored = () =>
      existsSync(join(t.config.dataDir, IMAGE_DIR)) ? readdirSync(join(t.config.dataDir, IMAGE_DIR)) : [];

    // corpo em stream, sem Content-Length: a recusa vem do contador durante a gravação
    const chunk = new Uint8Array(1024).fill(7);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 8) return controller.close();
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const res = await t.app.request(`${BASE}/api/v1/site/images`, {
      method: "POST",
      headers: {
        cookie: `nexhub_session=${admin.token}`,
        origin: t.config.publicOrigin,
        "x-csrf-token": admin.csrfToken,
        "content-type": "application/octet-stream",
      },
      body,
      duplex: "half",
    } as RequestInit);
    expect(res.status).toBe(413);
    const err = (await res.json()) as { error: { code: string; message: string } };
    expect(err.error.code).toBe("payload_too_large");
    expect(err.error.message).toBe("A imagem passa do limite de 0,0 MB.");
    expect(leftovers()).toEqual([]);
    expect(stored()).toEqual([]);

    // pelo helper (corpo inteiro de uma vez): mesma recusa, nada gravado
    const big = await t.request("POST", "/site/images", { session: admin, rawBody: new Uint8Array(max + 1) });
    expect(big.status).toBe(413);
    expect(leftovers()).toEqual([]);
    expect(stored()).toEqual([]);
    expect(t.db.get().prepare("SELECT COUNT(*) AS n FROM site_images").get()).toEqual({ n: 0 });
  });

  it("GET /site/images devolve maxBytes igual ao configurado, usageCount e quem enviou", async () => {
    const max = 3 * 1024 ** 2 + 123;
    const { t, admin, upload, page } = await setup({ config: { imageMaxBytes: max } });
    const a = await upload("base.png");
    const b = await upload("base.jpg");
    page("usa-a", a.id, { publish: true });
    const res = await t.request("GET", "/site/images", { session: admin });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{
        id: number;
        usageCount: number;
        uploadedBy: { displayName: string } | null;
        src: string;
      }>;
      maxBytes: number;
      total: number;
      page: number;
      pageSize: number;
    };
    expect(body.maxBytes).toBe(max);
    expect(body).toMatchObject({ total: 2, page: 1, pageSize: 25 });
    const byId = new Map(body.items.map((i) => [i.id, i]));
    // rascunho e versão publicada: duas referências
    expect(byId.get(a.id)?.usageCount).toBe(2);
    expect(byId.get(b.id)?.usageCount).toBe(0);
    expect(byId.get(a.id)?.uploadedBy?.displayName).toBe(admin.user.displayName);
    const paged = (await (
      await t.request("GET", "/site/images", { session: admin, query: { pageSize: "1", page: "2" } })
    ).json()) as { items: unknown[]; total: number };
    expect(paged.items).toHaveLength(1);
    expect(paged.total).toBe(2);
  });

  it("PATCH altera o texto alternativo com version e audita de/para", async () => {
    const { t, admin, upload } = await setup();
    const img = await upload("base.png");
    const ok = await t.request("PATCH", `/site/images/${img.id}`, {
      session: admin,
      body: { altDefault: "Logotipo", version: 1 },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ version: 2 });
    const stale = await t.request("PATCH", `/site/images/${img.id}`, {
      session: admin,
      body: { altDefault: "Outro", version: 1 },
    });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: { reason: string } }).error.reason).toBe("version_mismatch");
    const ev = t.db
      .get()
      .prepare("SELECT summary FROM audit_events WHERE action = 'site.image.update'")
      .all() as Array<{ summary: string }>;
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0]!.summary)).toEqual({
      sha256: img.sha256,
      alteracoes: { altDefault: { de: null, para: "Logotipo" } },
    });
  });
});

describe("exclusão manual e onde é usada", () => {
  it("409 image_in_use: perfil restrito a área vê os usos de outra área só agregados", async () => {
    const { t, admin, upload, page, repo } = await setup();
    const areaA = t.createArea("Comunicação");
    const areaB = t.createArea("Financeiro");
    const img = await upload("base.png");
    const otherPage = page("financeiro", img.id, { areaId: areaB, publish: true });
    // seção pessoal do administrador: para outra pessoa, só a contagem
    repo.insertSection(
      { name: "Minha seção", description: null, ownerId: admin.user.id, shared: false, doc: DOC },
      admin.user.id,
      t.clock.now().toISOString(),
      [{ kind: "image", id: img.id }],
    );
    const restricted = await t.userSession({
      role: (["view", "edit", "delete"] as const).map((action) => ({
        resource: "site.pages",
        action,
        scope: "all" as const,
        areaIds: [areaA],
      })),
    });

    const del = await t.request("DELETE", `/site/images/${img.id}`, {
      session: restricted,
      query: { version: "1" },
    });
    expect(del.status).toBe(409);
    const text = await del.text();
    const body = JSON.parse(text) as {
      error: {
        code: string;
        reason: string;
        usage: Array<Record<string, unknown>>;
        hidden: Record<string, number>;
      };
    };
    expect(body.error).toMatchObject({ code: "conflict", reason: "image_in_use" });
    expect(body.error.hidden).toEqual({ pages: 1, personalSections: 1 });
    expect(body.error.usage.filter((u) => u.kind === "page" || u.kind === "section")).toEqual([]);
    expect(text).not.toContain("Título financeiro");
    expect(text).not.toContain("Minha seção");

    // o mesmo filtro no "onde é usada"
    const where = (await (
      await t.request("GET", `/site/images/${img.id}`, { session: restricted })
    ).json()) as {
      usage: unknown[];
      hidden: Record<string, number>;
      version: number;
    };
    expect(where).toMatchObject({ usage: [], hidden: { pages: 1, personalSections: 1 }, version: 1 });

    // quem vê tudo recebe id e título (rascunho e publicada) e a própria seção
    const full = (await (await t.request("GET", `/site/images/${img.id}`, { session: admin })).json()) as {
      usage: Array<Record<string, unknown>>;
      hidden: Record<string, number>;
    };
    expect(full.hidden).toEqual({ pages: 0, personalSections: 0 });
    expect(full.usage).toEqual(
      expect.arrayContaining([
        { kind: "page", id: otherPage, title: "Título financeiro", where: "draft" },
        { kind: "page", id: otherPage, title: "Título financeiro", where: "live" },
        expect.objectContaining({ kind: "section", title: "Minha seção", where: "saved" }),
      ]),
    );
    // nada foi apagado
    expect(t.db.get().prepare("SELECT COUNT(*) AS n FROM site_images").get()).toEqual({ n: 1 });
  });

  it("sem referência: 204, linha e arquivo apagados e evento manual; version antiga dá 409", async () => {
    const { t, admin, upload } = await setup();
    const img = await upload("base.png");
    const file = join(t.config.dataDir, IMAGE_DIR, `${img.sha256}.png`);
    expect(existsSync(file)).toBe(true);
    const stale = await t.request("DELETE", `/site/images/${img.id}`, {
      session: admin,
      query: { version: "9" },
    });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: { reason: string } }).error.reason).toBe("version_mismatch");
    const ok = await t.request("DELETE", `/site/images/${img.id}`, {
      session: admin,
      query: { version: "1" },
    });
    expect(ok.status).toBe(204);
    expect(existsSync(file)).toBe(false);
    expect((await t.request("GET", `/site/images/${img.id}`, { session: admin })).status).toBe(404);
    const ev = t.db
      .get()
      .prepare("SELECT username, item_id, summary FROM audit_events WHERE action = 'site.image.delete'")
      .all() as Array<{ username: string; item_id: string; summary: string }>;
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ username: "chefe", item_id: String(img.id) });
    expect(JSON.parse(ev[0]!.summary)).toEqual({ sha256: img.sha256, motivo: "manual" });
  });
});

describe("job site.images.gc", () => {
  it("apaga a imagem sem referência há mais de 30 dias e o arquivo sem linha com mais de 1 h", async () => {
    const { t, upload, page } = await setup();
    const job = t.core.jobs.find((j) => j.id === IMAGE_GC_JOB_ID);
    expect(job).toBeDefined();
    const run = () => job!.run(new AbortController().signal);

    const unused = await upload("base.png");
    const used = await upload("base.jpg");
    page("usa", used.id, { publish: true });
    await run(); // marca `unused_since` na sem referência

    const dir = join(t.config.dataDir, IMAGE_DIR);
    mkdirSync(dir, { recursive: true });
    const orphan = (name: string, ageMs: number) => {
      const file = join(dir, name);
      writeFileSync(file, "x");
      // idade medida na próxima passada, um dia depois do relógio atual
      const when = new Date(t.clock.now().getTime() + DAY - ageMs);
      utimesSync(file, when, when);
      return file;
    };

    t.clock.advance(30 * DAY);
    await run(); // exatamente 30 dias: ainda não
    expect(existsSync(join(dir, `${unused.sha256}.png`))).toBe(true);

    const oldOrphan = orphan(`${"a".repeat(64)}.png`, 2 * HOUR);
    const newOrphan = orphan(`${"b".repeat(64)}.png`, 30 * 60_000);
    t.clock.advance(DAY);
    await run();

    expect(existsSync(join(dir, `${unused.sha256}.png`))).toBe(false);
    expect(t.db.get().prepare("SELECT id FROM site_images ORDER BY id").all()).toEqual([{ id: used.id }]);
    expect(existsSync(join(dir, `${used.sha256}.jpg`))).toBe(true);
    expect(existsSync(oldOrphan)).toBe(false);
    expect(existsSync(newOrphan)).toBe(true);

    const ev = t.db
      .get()
      .prepare(
        "SELECT user_id, username, item_id, summary FROM audit_events WHERE action = 'site.image.delete'",
      )
      .all() as Array<{ user_id: number | null; username: string; item_id: string; summary: string }>;
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ user_id: null, username: "sistema", item_id: String(unused.id) });
    expect(JSON.parse(ev[0]!.summary)).toEqual({ sha256: unused.sha256, motivo: "sem_uso" });
  });
});
