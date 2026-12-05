import { createHash } from "node:crypto";
import { GENERATOR_VERSION, generateNodeCss } from "@nexhub/shared/site/style/generate";
import { describe, expect, it, vi } from "vitest";
import type { Logger } from "../../core/log/index.ts";
import type { SessionInfo } from "../../core/modules/types.ts";
import { createSiteContent, type ImageInfo } from "./content.ts";
import type { SiteRepo } from "./repo.ts";
import {
  createStylesheets,
  STYLESHEET_CACHE_MAX,
  STYLESHEET_MOUNT,
  STYLESHEET_NAME_RE,
} from "./stylesheets.ts";

/**
 * T041: unidade de `stylesheets.ts` com repositório falso (o HTTP e os cabeçalhos ficam em
 * `apps/server/test/stylesheets.test.ts`, T040). Cobre o que o HTTP não enxerga: o LRU de 256
 * folhas, a chave de entrada com `GENERATOR_VERSION`, a reconferência das imagens a cada acerto,
 * o id canônico e o registro `generated`.
 */

/** Versão do gerador trocável no teste (o resto do módulo é o real). */
const gen = vi.hoisted(() => ({ version: null as number | null }));
vi.mock("@nexhub/shared/site/style/generate", async (importOriginal) => {
  const real = await importOriginal<typeof import("@nexhub/shared/site/style/generate")>();
  return {
    ...real,
    get GENERATOR_VERSION() {
      return gen.version ?? real.GENERATOR_VERSION;
    },
  };
});

const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet };

const sha16 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const text = (s: string) => ({ v: 1, blocks: [{ t: "p", c: [{ t: "text", text: s }] }] });

function doc(hex: string, imageId?: number): string {
  const bg: Record<string, unknown> = { color: { hex } };
  if (imageId !== undefined) bg.image = { imageId, fit: "cover", position: "top" };
  return JSON.stringify({
    format: 1,
    scope: "page",
    types: { Text: 1 },
    nodes: [{ id: "txtunit1a2b", type: "Text", props: { content: text("x") }, style: { bg } }],
  });
}

interface Fixture {
  pages: Map<number, { live_version_id: number | null }>;
  versions: Map<number, { id: number; page_id: number; login_only: number; doc: string }>;
  globals: Map<number, { id: number; key: string; doc: string }>;
  images: Map<number, ImageInfo>;
}

function setup() {
  const f: Fixture = { pages: new Map(), versions: new Map(), globals: new Map(), images: new Map() };
  const repo = {
    page: (id: number) => f.pages.get(id),
    pageVersionById: (id: number) => f.versions.get(id),
    globalVersionById: (id: number) => f.globals.get(id),
  } as unknown as SiteRepo;
  const content = createSiteContent({ log: quiet });
  const read = vi.spyOn(content, "readForDisplay");
  const sheets = createStylesheets({ repo, content, log: quiet, image: (id) => f.images.get(id) ?? null });
  /** Página publicada com uma versão ao vivo. */
  const publish = (versionId: number, raw: string, loginOnly = false) => {
    f.pages.set(versionId, { live_version_id: versionId });
    f.versions.set(versionId, { id: versionId, page_id: versionId, login_only: loginOnly ? 1 : 0, doc: raw });
  };
  return { f, sheets, read, publish };
}

const session = (mustChangePassword = false) =>
  ({
    sessionId: "s",
    csrfToken: "c",
    channel: "site",
    user: { id: 1, mustChangePassword },
  }) as unknown as SessionInfo;

describe("stylesheets: nome e registro", () => {
  it("mount generated com o padrão do contrato; urlFor/nameFor com id da versão e hash da folha", () => {
    const { sheets, publish } = setup();
    const m = sheets.mount();
    expect(m.mount).toBe("/site-css");
    expect(m.kind).toBe("generated");
    expect(m.namePattern).toBe(STYLESHEET_NAME_RE);
    const raw = doc("#12ab34");
    publish(7, raw);
    const name = sheets.nameFor("page", 7, raw);
    expect(name).toMatch(STYLESHEET_NAME_RE);
    expect(sheets.urlFor("page", 7, raw)).toBe(`${STYLESHEET_MOUNT}/${name}`);
    const res = m.kind === "generated" ? m.produce(name as string, null) : null;
    expect(res?.cache).toBe("immutable");
    expect(res?.contentType).toBe("text/css; charset=utf-8");
    expect(sha16(String(res?.body))).toBe((name as string).slice(-20, -4));
  });

  it("id não canônico (zero à esquerda) ou zero → null", () => {
    const { sheets, publish } = setup();
    const raw = doc("#12ab34");
    publish(7, raw);
    const name = sheets.nameFor("page", 7, raw) as string;
    const hash = name.slice(-20);
    expect(sheets.produce(`page-7-${hash}`, null)).not.toBeNull();
    expect(sheets.produce(`page-07-${hash}`, null)).toBeNull();
    expect(sheets.produce(`page-0-${hash}`, null)).toBeNull();
    expect(sheets.produce(`page-7-${hash}.map`, null)).toBeNull();
  });

  it("restrita: null sem sessão e com troca pendente; no-store com sessão", () => {
    const { sheets, publish } = setup();
    const raw = doc("#12ab34");
    publish(9, raw, true);
    const name = sheets.nameFor("page", 9, raw) as string;
    expect(sheets.produce(name, null)).toBeNull();
    expect(sheets.produce(name, session(true))).toBeNull();
    expect(sheets.produce(name, session())?.cache).toBe("no-store");
  });
});

describe("stylesheets: cache LRU", () => {
  it("acerto não regenera; a chave é o conteúdo de entrada (mesmo texto em outra versão reaproveita)", () => {
    const { sheets, read, publish } = setup();
    const raw = doc("#12ab34");
    publish(1, raw);
    publish(2, raw);
    const a = sheets.nameFor("page", 1, raw);
    expect(read).toHaveBeenCalledTimes(1);
    sheets.produce(a as string, null);
    sheets.produce(a as string, null);
    expect(read).toHaveBeenCalledTimes(1);
    // mesmo texto guardado e mesmo escopo: mesma folha, sem gerar de novo
    expect(sheets.nameFor("page", 2, raw)?.slice(-20)).toBe(a?.slice(-20));
    expect(read).toHaveBeenCalledTimes(1);
    expect(sheets.cacheSize()).toBe(1);
    // escopo diferente é outra entrada
    sheets.nameFor("header", 3, raw);
    expect(sheets.cacheSize()).toBe(2);
  });

  it(`guarda no máximo ${STYLESHEET_CACHE_MAX} folhas e descarta a menos usada`, () => {
    expect(STYLESHEET_CACHE_MAX).toBe(256);
    const { sheets, read } = setup();
    const raws = Array.from({ length: STYLESHEET_CACHE_MAX + 1 }, (_, i) =>
      doc(`#${i.toString(16).padStart(6, "0")}`),
    );
    // enche o cache com 256 folhas
    for (let i = 0; i < STYLESHEET_CACHE_MAX; i++) sheets.nameFor("page", i + 1, raws[i] as string);
    expect(sheets.cacheSize()).toBe(STYLESHEET_CACHE_MAX);
    // usa a primeira de novo (vira a mais recente)
    sheets.nameFor("page", 1, raws[0] as string);
    expect(read).toHaveBeenCalledTimes(STYLESHEET_CACHE_MAX);
    // a 257ª expulsa a segunda (a menos usada), não a primeira
    sheets.nameFor("page", 999, raws[STYLESHEET_CACHE_MAX] as string);
    expect(sheets.cacheSize()).toBe(STYLESHEET_CACHE_MAX);
    read.mockClear();
    sheets.nameFor("page", 1, raws[0] as string);
    expect(read).not.toHaveBeenCalled();
    sheets.nameFor("page", 2, raws[1] as string);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("imagem de fundo: reconferida a cada acerto; se o arquivo mudou, a folha é gerada de novo", () => {
    const { f, sheets, read, publish } = setup();
    const raw = doc("#12ab34", 5);
    publish(4, raw);
    f.images.set(5, { sha256: SHA_A, ext: "png", width: 10, height: 10 });
    const first = sheets.nameFor("page", 4, raw) as string;
    const body1 = String(sheets.produce(first, null)?.body);
    expect(body1).toContain(`url("/media/site/${SHA_A}.png")`);
    expect(read).toHaveBeenCalledTimes(1);

    // restauração de backup trocou a imagem 5: o nome antigo deixa de valer
    f.images.set(5, { sha256: SHA_B, ext: "webp", width: 10, height: 10 });
    expect(sheets.produce(first, null)).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    const second = sheets.nameFor("page", 4, raw) as string;
    expect(second).not.toBe(first);
    expect(String(sheets.produce(second, null)?.body)).toContain(`url("/media/site/${SHA_B}.webp")`);

    // imagem apagada: sem background-image
    f.images.delete(5);
    const third = sheets.nameFor("page", 4, raw) as string;
    expect(String(sheets.produce(third, null)?.body)).not.toContain("url(");
  });

  it("a saída é a do gerador do shared para o documento lido", () => {
    expect(Number.isInteger(GENERATOR_VERSION)).toBe(true);
    const { sheets, publish } = setup();
    const raw = doc("#3a3fb8");
    publish(11, raw);
    const name = sheets.nameFor("page", 11, raw) as string;
    const content = createSiteContent({ log: quiet });
    const expected = generateNodeCss(content.readForDisplay(raw, { kind: "page", id: 11 }), "page");
    expect(sheets.produce(name, null)?.body).toBe(expected);
  });

  it("mudar GENERATOR_VERSION muda a chave: a folha é gerada de novo", () => {
    const { sheets, read, publish } = setup();
    const raw = doc("#12ab34");
    publish(12, raw);
    sheets.nameFor("page", 12, raw);
    sheets.nameFor("page", 12, raw);
    expect(read).toHaveBeenCalledTimes(1);
    gen.version = GENERATOR_VERSION + 1;
    try {
      sheets.nameFor("page", 12, raw);
      expect(read).toHaveBeenCalledTimes(2);
      expect(sheets.cacheSize()).toBe(2);
    } finally {
      gen.version = null;
    }
  });
});
