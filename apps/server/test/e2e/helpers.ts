import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, type Page } from "@playwright/test";
import { SUITES } from "./env.ts";

/** Ajudantes das suítes Playwright: banco da instalação de teste, `setup.mjs` e login. */

type Suite = keyof typeof SUITES;

/** Abre o banco da instalação (o servidor continua rodando; SQLite em WAL aceita isso). */
export function withDb<T>(suite: Suite, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(SUITES[suite].root, "data", "db", "app.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    return fn(db);
  } finally {
    db.close();
  }
}

/** Roda `node setup.mjs <args>` na instalação de teste, como um operador no servidor. */
export function runSetup(suite: Suite, args: string[]) {
  const { root } = SUITES[suite];
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env))
    if (v !== undefined && !k.startsWith("NEXHUB_")) env[k] = v;
  const r = spawnSync(process.execPath, ["setup.mjs", ...args], {
    cwd: root,
    env: { ...env, NEXHUB_SETUP_ROOT: root },
    encoding: "utf8",
  });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

/** Preenche e envia o formulário de login do painel. */
export async function submitLogin(page: Page, username: string, password: string) {
  await page.getByRole("textbox", { name: "Usuário" }).fill(username);
  await page.getByRole("textbox", { name: "Senha" }).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

/** Abre o painel e entra; termina com a tela inicial visível. */
export async function login(page: Page, username: string, password: string) {
  await page.goto("/#/admin");
  await submitLogin(page, username, password);
  await expect(page.getByRole("heading", { level: 1, name: /^Olá,/ })).toBeVisible();
}
