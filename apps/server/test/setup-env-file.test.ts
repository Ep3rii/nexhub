import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error: módulo .mjs do instalador, sem tipos
import { permsFor, readEnvFile, writeEnvFile } from "../../../scripts/setup/env-file.mjs";

// Revisão T114: o .env grava e lê de volta exatamente o mesmo valor, inclusive caminhos do
// Windows com apóstrofo e barras invertidas (entre aspas duplas, "\n" viraria quebra de linha).

const dir = mkdtempSync(join(tmpdir(), "nexhub-env-"));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe(".env: ida e volta", () => {
  it.each([
    ["simples", "abc123"],
    ["espaço", "Intranet da Prefeitura"],
    ["caminho Windows", String.raw`C:\Nexhub\certs\novo.pfx`],
    ["apóstrofo e barras", String.raw`C:\Users\O'Neil\certs\new.pfx`],
    ["aspas duplas", 'Nome "entre aspas"'],
    ["cifrão", "a$b"],
  ])("%s", (_label, value) => {
    const path = join(dir, `${Math.random().toString(36).slice(2)}.env`);
    writeEnvFile(path, { NEXHUB_VALOR: value }, permsFor(true));
    expect((readEnvFile(path) as Record<string, string>).NEXHUB_VALOR).toBe(value);
  });

  it("recusa quebra de linha", () => {
    expect(() => writeEnvFile(join(dir, "x.env"), { NEXHUB_VALOR: "a\nb" }, permsFor(true))).toThrow(
      "quebra de linha",
    );
  });
});
