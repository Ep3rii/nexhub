// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, type Rollup } from "vite";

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
    expect(code).toContain('if (url.pathname.startsWith("/api/")) return;');
    expect(code).toMatch(/const VERSION = "[0-9a-f]{16}";/);
    expect(code).not.toContain("__NEXHUB_");
  });

  it("o registro do service worker está no casco público", () => {
    const entry = publicShell(bundle).find((c) => c.isEntry) as OutputChunk;
    expect(entry.code).toContain("/sw.js");
  });
});
