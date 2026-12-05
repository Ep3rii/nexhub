// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Rollup } from "vite";

type OutputAsset = Rollup.OutputAsset;
type OutputBundle = Rollup.OutputBundle;
type OutputChunk = Rollup.OutputChunk;
type RollupOutput = Rollup.RollupOutput;

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publicShell, SW_FILE } from "../pwa/plugin.ts";

// T103 (FR-061) e T107b (PWA): build real do Vite numa pasta temporária.

const webRoot = join(import.meta.dirname, "..");
let outDir: string;
let bundle: OutputBundle;

const isAdmin = (id: string) => id.replaceAll("\\", "/").includes("/src/admin/");
const norm = (id: string) => id.replaceAll("\\", "/");

/**
 * Fecho do site público (T005, research R4 item a): a entrada, os `imports` e os
 * `dynamicImports` que não levam a chunks com módulos de `src/admin/`. Mais largo que
 * `publicShell` (só estáticos): pega também o que o casco baixa sob demanda fora do painel.
 */
function publicReachable(b: OutputBundle): OutputChunk[] {
  const chunks = Object.values(b).filter((f): f is OutputChunk => f.type === "chunk");
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const entry = chunks.find((c) => c.isEntry);
  if (!entry) throw new Error("chunk de entrada não encontrado");
  const seen = new Map<string, OutputChunk>();
  const visit = (c: OutputChunk) => {
    if (seen.has(c.fileName)) return;
    seen.set(c.fileName, c);
    for (const imp of c.imports) {
      const next = byName.get(imp);
      if (next) visit(next);
    }
    for (const imp of c.dynamicImports) {
      const next = byName.get(imp);
      if (next && !next.moduleIds.some(isAdmin)) visit(next);
    }
  };
  visit(entry);
  return [...seen.values()];
}

/** Bibliotecas só do construtor e do painel (R4): nenhuma pode entrar no fecho público. */
const FORBIDDEN_VENDOR =
  /node_modules\/(@dnd-kit|prosemirror-|orderedmap|rope-sequence|w3c-keyname|@preact\/signals-core|@radix-ui|radix-ui|lucide-react|zod)/;
/** Módulos do `shared` só do servidor e do editor (inclusive tudo o que importa Zod). */
const FORBIDDEN_SHARED =
  /packages\/shared\/src\/(site\/(style\/(generate|contrast)|migrations|tree|richtext-convert|nodes\/|doc|richtext\.ts)|schemas\/|i18n\/pt-BR)/;

/** Módulos do construtor: o código do editor e as bibliotecas só dele (R2, R6). */
const BUILDER_MODULE =
  /\/src\/admin\/modules\/site\/editor\/|node_modules\/(@dnd-kit|prosemirror-|orderedmap|rope-sequence|w3c-keyname|@preact\/signals-core)\//;

/** Fecho estático (`imports`) a partir de alguns chunks. */
function staticClosure(b: OutputBundle, roots: OutputChunk[]): Map<string, OutputChunk> {
  const byName = new Map(
    Object.values(b)
      .filter((f): f is OutputChunk => f.type === "chunk")
      .map((c) => [c.fileName, c]),
  );
  const seen = new Map<string, OutputChunk>();
  const visit = (c: OutputChunk) => {
    if (seen.has(c.fileName)) return;
    seen.set(c.fileName, c);
    for (const imp of c.imports) {
      const next = byName.get(imp);
      if (next) visit(next);
    }
  };
  for (const r of roots) visit(r);
  return seen;
}

/**
 * Chunks do construtor (T065, R4 item c): o fecho estático dos chunks com código do editor ou
 * bibliotecas só dele, **menos** o que já foi baixado antes de abrir o editor (o fecho público e
 * o fecho estático do chunk de entrada do painel). É o que o painel baixa a mais para o editor.
 */
function builderChunks(b: OutputBundle): OutputChunk[] {
  const chunks = Object.values(b).filter((f): f is OutputChunk => f.type === "chunk");
  const roots = chunks.filter((c) => c.moduleIds.some((id) => BUILDER_MODULE.test(norm(id))));
  const adminEntry = chunks.filter((c) =>
    c.moduleIds.some((id) => norm(id).endsWith("/src/admin/index.tsx")),
  );
  const before = new Set([
    ...publicReachable(b).map((c) => c.fileName),
    ...staticClosure(b, adminEntry).keys(),
  ]);
  return [...staticClosure(b, roots).values()].filter((c) => !before.has(c.fileName));
}

const KB = 1000;
/** Orçamento do casco público: JS + CSS gzip, sem fontes (FR-039, SC-005, R4 item b). */
const SHELL_BUDGET = 150 * KB;
/** Orçamento do construtor: chunks somados, JS + CSS gzip (R4 item c, plan.md "Construtor"). */
const BUILDER_BUDGET = 250 * KB;
/** Orçamento das fontes `woff2` que um texto em pt-BR baixa (R4 item b). */
const FONT_BUDGET = 60 * KB;
/** Caracteres de um texto em pt-BR: o navegador só baixa as faces cujo `unicode-range` os cobre. */
const PT_BR_SAMPLE = "Aa Zz 09 áàâãéêíóôõúüç ÁÀÂÃÉÊÍÓÔÕÚÜÇ ªº §° “”‘’ – — … •";

const gzipSize = (code: string | Uint8Array) => gzipSync(code).byteLength;

function cssAssetsOf(chunks: OutputChunk[]): OutputAsset[] {
  const names = new Set(chunks.flatMap((c) => [...(c.viteMetadata?.importedCss ?? [])]));
  return [...names].map((n) => bundle[n]).filter((f): f is OutputAsset => f?.type === "asset");
}

const assetText = (a: OutputAsset) =>
  typeof a.source === "string" ? a.source : new TextDecoder().decode(a.source);

/** `U+0000-00FF, U+0131, U+04??` → intervalos numéricos. */
function parseUnicodeRange(value: string): [number, number][] {
  return value.split(",").map((part) => {
    const r = part.trim().replace(/^U\+/i, "");
    if (r.includes("?")) {
      return [Number.parseInt(r.replaceAll("?", "0"), 16), Number.parseInt(r.replaceAll("?", "F"), 16)];
    }
    const [a = "", b = a] = r.split("-");
    return [Number.parseInt(a, 16), Number.parseInt(b, 16)];
  });
}

/** Arquivos `woff2` das faces `@font-face` do CSS público que um texto em pt-BR faz baixar. */
function ptBrFontFiles(css: OutputAsset[]): string[] {
  const codepoints = [...PT_BR_SAMPLE].map((ch) => ch.codePointAt(0) as number);
  const files = new Set<string>();
  for (const sheet of css) {
    const dir = posix.dirname(sheet.fileName);
    for (const face of assetText(sheet).matchAll(/@font-face\s*{([^}]*)}/g)) {
      const body = face[1] ?? "";
      const range = /unicode-range:([^;}]*)/.exec(body)?.[1];
      const ranges: [number, number][] = range ? parseUnicodeRange(range) : [[0, 0x10ffff]];
      if (!codepoints.some((cp) => ranges.some(([a, b]) => cp >= a && cp <= b))) continue;
      for (const url of body.matchAll(/url\(\s*["']?([^"')]+\.woff2)["']?\s*\)/g)) {
        const ref = url[1] ?? "";
        files.add(ref.startsWith("/") ? ref.slice(1) : posix.normalize(posix.join(dir, ref)));
      }
    }
  }
  return [...files].sort();
}

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "nexhub-web-build-"));
  // o Vitest roda com NODE_ENV=test: o build aqui tem de ser o de produção, como no pacote
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  const result = (await build({
    root: webRoot,
    configFile: join(webRoot, "vite.config.ts"),
    mode: "production",
    logLevel: "silent",
    build: { outDir, emptyOutDir: true },
  })) as RollupOutput | RollupOutput[];
  process.env.NODE_ENV = previousEnv;
  const output = Array.isArray(result) ? result[0] : result;
  bundle = Object.fromEntries((output as RollupOutput).output.map((f) => [f.fileName, f])) as OutputBundle;
}, 120_000);

afterAll(() => rmSync(outDir, { recursive: true, force: true }));

describe("bundle do site público (FR-061)", () => {
  it("nada carregado por #/ vem de src/admin; o painel é um chunk carregado sob demanda", () => {
    const shell = publicShell(bundle);
    expect(shell.flatMap((c) => c.moduleIds.filter(isAdmin))).toEqual([]);
    const chunks = Object.values(bundle).filter((f): f is OutputChunk => f.type === "chunk");
    const adminChunks = chunks.filter((c) => c.moduleIds.some(isAdmin));
    expect(adminChunks.length).toBeGreaterThan(0);
    const entry = shell.find((c) => c.isEntry) as OutputChunk;
    expect(adminChunks.some((c) => entry.dynamicImports.includes(c.fileName))).toBe(true);
  });

  it("as bibliotecas só do painel (Radix, ícones) ficam fora do site público", () => {
    const ids = publicShell(bundle)
      .flatMap((c) => c.moduleIds)
      .map((id) => id.replaceAll("\\", "/"));
    expect(ids.filter((id) => /radix-ui|lucide-react/.test(id))).toEqual([]);
  });

  it("build de produção: sem JSX de desenvolvimento nem caminhos da máquina de build", () => {
    const code = Object.values(bundle)
      .filter((f): f is OutputChunk => f.type === "chunk")
      .map((c) => c.code)
      .join("\n");
    expect(code).not.toContain("jsxDEV");
    expect(code).not.toContain(webRoot.replaceAll("\\", "/"));
  });

  it("o HTML público não tem link para o painel", () => {
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).not.toMatch(/#\/admin/);
    expect(html).toContain('lang="pt-BR"');
  });
});

describe("fecho e orçamento do site público (T005, R4, FR-039, SC-005)", () => {
  it("o fecho público não traz bibliotecas do construtor, módulos do editor no shared nem src/admin", () => {
    const reach = publicReachable(bundle);
    for (const c of publicShell(bundle)) expect(reach).toContain(c);
    const ids = reach.flatMap((c) => c.moduleIds).map(norm);
    expect(ids.filter((id) => FORBIDDEN_VENDOR.test(id))).toEqual([]);
    expect(ids.filter((id) => FORBIDDEN_SHARED.test(id))).toEqual([]);
    expect(ids.filter((id) => id.includes("/src/admin/"))).toEqual([]);
  });

  it("o fecho não segue os dynamicImports que levam ao painel", () => {
    const reach = publicReachable(bundle);
    const entry = reach.find((c) => c.isEntry) as OutputChunk;
    const targets = entry.dynamicImports
      .map((n) => bundle[n])
      .filter((f): f is OutputChunk => f?.type === "chunk");
    expect(targets.some((c) => c.moduleIds.some(isAdmin))).toBe(true);
    expect(reach.filter((c) => c.moduleIds.some(isAdmin))).toEqual([]);
  });

  it(`JS + CSS gzip do casco ≤ ${SHELL_BUDGET / KB} KB, sem as fontes`, () => {
    const reach = publicReachable(bundle);
    const js = reach.reduce((n, c) => n + gzipSize(c.code), 0);
    const css = cssAssetsOf(reach).reduce((n, a) => n + gzipSize(a.source), 0);
    expect(css).toBeGreaterThan(0);
    expect(js + css).toBeLessThanOrEqual(SHELL_BUDGET);
  });

  it(`fontes woff2 que um texto em pt-BR baixa ≤ ${FONT_BUDGET / KB} KB`, () => {
    const files = ptBrFontFiles(cssAssetsOf(publicReachable(bundle)));
    expect(files.length).toBeGreaterThan(0);
    let total = 0;
    for (const f of files) {
      const asset = bundle[f];
      expect(asset?.type, `fonte ${f} citada pelo CSS e ausente do build`).toBe("asset");
      total += (asset as OutputAsset).source.length;
    }
    expect(total).toBeLessThanOrEqual(FONT_BUDGET);
  });
});

describe("orçamento do construtor (T065, R4 item c)", () => {
  it("o editor é um chunk sob demanda, fora do fecho público e do chunk de entrada do painel", () => {
    const builder = builderChunks(bundle);
    const ids = builder.flatMap((c) => c.moduleIds).map(norm);
    // o spike (T065) e depois o editor real trazem o dnd-kit e o ProseMirror
    expect(ids.some((id) => id.includes("/src/admin/modules/site/editor/"))).toBe(true);
    expect(ids.some((id) => /node_modules\/@dnd-kit\//.test(id))).toBe(true);
    expect(ids.some((id) => /node_modules\/prosemirror-view\//.test(id))).toBe(true);
    const reach = new Set(publicReachable(bundle).map((c) => c.fileName));
    expect(builder.filter((c) => reach.has(c.fileName))).toEqual([]);
  });

  it(`chunks do construtor somados ≤ ${BUILDER_BUDGET / KB} KB gzip (JS + CSS)`, () => {
    const builder = builderChunks(bundle);
    const js = builder.reduce((n, c) => n + gzipSize(c.code), 0);
    const baseCss = new Set(cssAssetsOf(publicReachable(bundle)).map((a) => a.fileName));
    const css = cssAssetsOf(builder)
      .filter((a) => !baseCss.has(a.fileName))
      .reduce((n, a) => n + gzipSize(a.source), 0);
    expect(js + css).toBeLessThanOrEqual(BUILDER_BUDGET);
  });
});

describe("PWA (T107a/T107b)", () => {
  const sw = () => readFileSync(join(outDir, SW_FILE), "utf8");
  const precache = () => JSON.parse(/const PRECACHE = (\[.*\]);/.exec(sw())?.[1] ?? "null") as string[];

  it("o HTML aponta o manifest servido pelo servidor, os ícones e a cor do tema", () => {
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toContain('<link rel="manifest" href="/api/v1/public/manifest.webmanifest"');
    expect(html).toContain('href="/icons/favicon.svg"');
    expect(html).toContain('<meta name="theme-color" content="#1B1D5C"');
  });

  it("o service worker é gerado e o pré-cache tem só o casco público e os ícones", () => {
    const list = precache();
    expect(list.length).toBeGreaterThan(0);
    expect(list.filter((u) => u.startsWith("/api"))).toEqual([]);
    const adminFiles = Object.values(bundle)
      .filter((f): f is OutputChunk => f.type === "chunk" && f.moduleIds.some(isAdmin))
      .map((c) => `/${c.fileName}`);
    expect(list.filter((u) => adminFiles.includes(u))).toEqual([]);
    for (const icon of ["/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon.svg"])
      expect(list).toContain(icon);
    // todo arquivo do pré-cache existe no build
    for (const u of list) expect(() => readFileSync(join(outDir, u))).not.toThrow();
  });

  it("o service worker nunca responde /api pelo cache e a versão muda com o conteúdo", () => {
    const code = sw();
    expect(code).toContain('const BYPASS = ["/api/","/media/","/site-css/"];');
    expect(code).toContain("if (bypassed(url.pathname)) return;");
    expect(code).toMatch(/const VERSION = "[0-9a-f]{16}";/);
    expect(code).not.toContain("__NEXHUB_");
  });

  it("o registro do service worker está no casco público", () => {
    const entry = publicShell(bundle).find((c) => c.isEntry) as OutputChunk;
    expect(entry.code).toContain("/sw.js");
  });
});
