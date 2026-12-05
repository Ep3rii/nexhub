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

/**
 * Vaga de execução (`NEXHUB_TEST_SLOT`, 0–49): cópias do repositório rodando ao mesmo tempo (git
 * worktrees de agentes paralelos) usam vagas diferentes, com portas e pastas temporárias próprias.
 * Sem a variável, vale a vaga 0, com as portas de sempre (8091 e 8092).
 */
const slot = (() => {
  const raw = process.env.NEXHUB_TEST_SLOT ?? "0";
  const n = Number(raw);
  if (!/^\d{1,2}$/.test(raw) || n > 49) throw new Error(`NEXHUB_TEST_SLOT inválido: "${raw}" (use 0–49)`);
  return n;
})();
const suffix = slot === 0 ? "" : `-${slot}`;

/** Raiz da instalação temporária e porta de cada suíte (cada uma tem a sua, com estado limpo). */
export const SUITES: Record<"e2e" | "a11y", { root: string; port: number }> = {
  e2e: { root: join(tmpdir(), `nexhub-e2e${suffix}`), port: 8091 + slot * 10 },
  a11y: { root: join(tmpdir(), `nexhub-a11y${suffix}`), port: 8092 + slot * 10 },
};

type Projects = NonNullable<PlaywrightTestConfig["projects"]>;

/**
 * Specs do e2e que também rodam no Firefox (research R21): os riscos que dependem do navegador
 * (CSP, teclado, arrastar e soltar). Os demais e2e e o axe rodam só no Chromium; o Safari fica
 * no roteiro manual (quickstart, cenário 52).
 */
export const FIREFOX_SPECS = /(^|[\\/])editor-(csp|keyboard|dnd)\.spec\.ts$/;

/** Projetos do e2e: todos os specs no Chromium e só os de {@link FIREFOX_SPECS} no Firefox. */
export const E2E_PROJECTS: Projects = [
  { name: "chromium", use: { browserName: "chromium" } },
  { name: "firefox", use: { browserName: "firefox" }, testMatch: FIREFOX_SPECS },
];

/** Larguras do axe (Celular, Tablet e Computador, as mesmas da prévia do construtor). */
export const A11Y_VIEWPORTS = [
  { name: "390", viewport: { width: 390, height: 844 } },
  { name: "768", viewport: { width: 768, height: 1024 } },
  { name: "1280", viewport: { width: 1280, height: 720 } },
] as const;

/**
 * Specs do axe que rodam só na largura de computador: as telas do painel da 001 (admin.spec.ts),
 * cujo roteiro muda o estado do servidor (bloqueio, troca obrigatória) e não pode se repetir na
 * mesma instalação. Os specs da 002 (site e construtor) rodam nas três larguras e precisam
 * tolerar a repetição (dados próprios por largura ou só leitura).
 */
export const A11Y_DESKTOP_ONLY = /(^|[\\/])admin\.spec\.ts$/;

/** Projetos do axe: um por largura, todos no Chromium. */
export const A11Y_PROJECTS: Projects = A11Y_VIEWPORTS.map(({ name, viewport }) => ({
  name: `chromium-${name}`,
  use: { browserName: "chromium" as const, viewport },
  ...(viewport.width === 1280 ? {} : { testIgnore: A11Y_DESKTOP_ONLY }),
}));

/** Configuração do Playwright para uma suíte: um worker, porque os testes mudam o mesmo servidor. */
export function suiteConfig(
  name: keyof typeof SUITES,
  testDir: string,
  projects: Projects = [{ name: "chromium", use: { browserName: "chromium" } }],
): PlaywrightTestConfig {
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
    projects,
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
