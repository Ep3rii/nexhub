import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import baseline from "./fixtures/clean-code-baseline.json" with { type: "json" };

/**
 * Trava da política de Clean Code (CLAUDE.md, regras 1 e 2). O que já passava do limite quando a
 * política entrou está em `clean-code-baseline.json` e só pode diminuir: aumentar um número ou
 * acrescentar um arquivo ali é exceção à política e precisa de aprovação.
 */

const REPO_ROOT = join(import.meta.dirname, "..", "..", "..");
const SOURCE_FOLDERS = ["apps", "packages", "scripts"];
const IGNORED_FOLDERS = new Set(["node_modules", "dist", "test-results"]);
const SOURCE_FILE = /\.(ts|tsx|mjs|js)$/;
/** Listas geradas (senhas comuns, por exemplo): dados, não código. */
const GENERATED_LIST = /\.data\.ts$/;
/** Declaração em qualquer nível ou expressão (`= class`, `(class`, `return class`, `new class`). */
const CLASS_DEFINITION =
  /(?:^|=>?|[(]|\breturn\b|\bnew\b)\s*(?:(?:export|default|declare|abstract) )*class [\w${]/gm;
const MAX_FILE_LINES = 300;

const linesAllowed: Record<string, number> = baseline.fileLines;
const classesAllowed: Record<string, number> = baseline.classesPerFile;

function listSourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry): string[] => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return IGNORED_FOLDERS.has(entry.name) ? [] : listSourceFiles(path);
    return SOURCE_FILE.test(entry.name) && !GENERATED_LIST.test(entry.name) ? [path] : [];
  });
}

const measuredFiles = SOURCE_FOLDERS.flatMap((folder) => listSourceFiles(join(REPO_ROOT, folder))).map(
  (path) => {
    const source = readFileSync(path, "utf8");
    return {
      path: relative(REPO_ROOT, path).split(sep).join("/"),
      lines: source.trimEnd().split("\n").length,
      classes: source.match(CLASS_DEFINITION)?.length ?? 0,
    };
  },
);

describe("política de Clean Code", () => {
  it(`nenhum arquivo passa de ${MAX_FILE_LINES} linhas, nem cresce se já passava`, () => {
    const tooLong = measuredFiles
      .filter(({ path, lines }) => lines > (linesAllowed[path] ?? MAX_FILE_LINES))
      .map(({ path, lines }) => `${path}: ${lines} linhas (limite ${linesAllowed[path] ?? MAX_FILE_LINES})`);
    expect(tooLong, "divida por responsabilidade").toEqual([]);
  });

  it("nenhum arquivo tem mais de uma classe, fora os que já tinham", () => {
    const tooManyClasses = measuredFiles
      .filter(({ path, classes }) => classes > (classesAllowed[path] ?? 1))
      .map(({ path, classes }) => `${path}: ${classes} classes (limite ${classesAllowed[path] ?? 1})`);
    expect(tooManyClasses, "ponha cada classe no próprio arquivo").toEqual([]);
  });

  it("a lista de exceções só tem arquivos que ainda precisam dela", () => {
    const byPath = new Map(measuredFiles.map((file) => [file.path, file]));
    const resolved = [
      ...Object.keys(linesAllowed).filter((path) => (byPath.get(path)?.lines ?? 0) <= MAX_FILE_LINES),
      ...Object.keys(classesAllowed).filter((path) => (byPath.get(path)?.classes ?? 0) <= 1),
    ];
    expect(resolved, "já cumpre o limite: retire de clean-code-baseline.json").toEqual([]);
  });
});
