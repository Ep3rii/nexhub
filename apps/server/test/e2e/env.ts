// Valores compartilhados entre o lançador (serve.mjs), as configurações e os testes do Playwright.
// `.ts` executado direto pelo Node 26 (remoção de tipos) no serve.mjs: só sintaxe apagável.

import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PlaywrightTestConfig } from "@playwright/test";

export const E2E_ADMIN = {
  username: "admin",
  displayName: "Ana Admin",
  password: "girassol-azul-na-janela-9",
};

/** Senha de backup definida na instalação de teste. */
export const E2E_BACKUP_PASSWORD = "backup-e2e-frase-longa-31";

/** Raiz da instalação temporária e porta de cada suíte (cada uma tem a sua, com estado limpo). */
export const SUITES: Record<"e2e" | "a11y", { root: string; port: number }> = {
  e2e: { root: join(tmpdir(), "nexhub-e2e"), port: 8091 },
  a11y: { root: join(tmpdir(), "nexhub-a11y"), port: 8092 },
};

/** Configuração do Playwright para uma suíte: um worker, porque os testes mudam o mesmo servidor. */
export function suiteConfig(name: keyof typeof SUITES, testDir: string): PlaywrightTestConfig {
  const { root, port } = SUITES[name];
  const serve = join(import.meta.dirname, "serve.mjs");
  const repo = resolve(import.meta.dirname, "../../../..");
  return {
    testDir,
    outputDir: join(repo, "test-results", name),
    workers: 1,
    fullyParallel: false,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI
      ? [["list"], ["html", { open: "never", outputFolder: join(repo, "playwright-report", name) }]]
      : "list",
    timeout: 60_000,
    use: {
      baseURL: `http://localhost:${port}`,
      locale: "pt-BR",
      trace: "retain-on-failure",
    },
    projects: [{ name: "chromium", use: { browserName: "chromium" } }],
    webServer: {
      command: `node "${serve}" "${root}" ${port}`,
      url: `http://localhost:${port}/api/v1/health`,
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: "ignore",
      stderr: "pipe",
    },
  };
}
