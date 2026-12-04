import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin, Rollup } from "vite";

type OutputBundle = Rollup.OutputBundle;
type OutputChunk = Rollup.OutputChunk;

/**
 * Gera `sw.js` no build (US6, T107a) sem dependências: pré-cache do que o site público carrega
 * de forma estática a partir da entrada (JS + CSS) e dos ícones. Imports dinâmicos (o painel)
 * ficam de fora; se algum módulo de `src/admin` aparecer no casco público, o build falha (FR-061).
 */

export const SW_FILE = "sw.js";

/** Chunks alcançáveis por imports estáticos a partir da entrada. */
export function publicShell(bundle: OutputBundle): OutputChunk[] {
  const chunks = Object.values(bundle).filter((f): f is OutputChunk => f.type === "chunk");
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const entry = chunks.find((c) => c.isEntry);
  if (!entry) throw new Error("PWA: chunk de entrada não encontrado");
  const seen = new Map<string, OutputChunk>();
  const visit = (c: OutputChunk) => {
    if (seen.has(c.fileName)) return;
    seen.set(c.fileName, c);
    for (const imp of c.imports) {
      const next = byName.get(imp);
      if (next) visit(next);
    }
  };
  visit(entry);
  return [...seen.values()];
}

const isAdminModule = (id: string) => id.replaceAll("\\", "/").includes("/src/admin/");

export function pwaPlugin(opts: { iconsDir: string }): Plugin {
  return {
    name: "nexhub-pwa",
    apply: "build",
    generateBundle(_options, bundle) {
      const shell = publicShell(bundle);
      const leaked = shell.flatMap((c) => c.moduleIds.filter(isAdminModule));
      if (leaked.length) {
        this.error(`O site público carrega módulos do painel (FR-061): ${leaked.slice(0, 5).join(", ")}`);
      }
      const files = new Set<string>();
      for (const c of shell) {
        files.add(`/${c.fileName}`);
        for (const css of c.viteMetadata?.importedCss ?? []) files.add(`/${css}`);
      }
      for (const name of readdirSync(opts.iconsDir).sort()) files.add(`/icons/${name}`);
      const list = [...files].sort();
      const version = createHash("sha256").update(list.join("\n")).digest("hex").slice(0, 16);
      const template = readFileSync(join(import.meta.dirname, "service-worker.js"), "utf8");
      const source = template
        .replace("__NEXHUB_SW_VERSION__", version)
        .replace("/* __NEXHUB_PRECACHE__ */ []", JSON.stringify(list));
      this.emitFile({ type: "asset", fileName: SW_FILE, source });
    },
  };
}
