import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { E2E_ADMIN } from "./env.ts";
import { login, submitLogin } from "./helpers.ts";

// Checkpoint da US5 (quickstart 14): ações feitas no painel aparecem na auditoria, filtradas por
// usuário e ação, e no CSV exportado. Roda primeiro (ordem alfabética) com a senha inicial do
// admin e não a altera.

test("ações aparecem na auditoria filtrada e no CSV exportado", async ({ page }) => {
  // uma tentativa errada e uma certa: dois eventos de login
  await page.goto("/#/admin");
  await submitLogin(page, E2E_ADMIN.username, "senha-errada-da-auditoria");
  await expect(page.getByRole("alert")).toContainText("Usuário ou senha inválidos.");
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);

  // uma área criada pelo painel
  await page.getByRole("link", { name: "Áreas" }).click();
  await page.getByRole("textbox", { name: "Nova área" }).fill("Auditoria E2E");
  await page.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByRole("rowheader", { name: "Auditoria E2E" })).toBeVisible();

  await page.getByRole("link", { name: "Auditoria" }).click();
  await expect(page.getByRole("heading", { name: "Auditoria" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Área criada" })).toBeVisible();

  // filtro por usuário e ação
  await page.getByRole("combobox", { name: "Usuário" }).click();
  await page.getByRole("option", { name: E2E_ADMIN.username, exact: true }).click();
  await page.getByRole("combobox", { name: "Ação" }).click();
  await page.getByRole("option", { name: "Entrada no painel" }).click();
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByRole("cell", { name: "Área criada" })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "Entrada no painel" }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Sucesso" }).first()).toBeVisible();

  // a recusa do login errado não tem usuário identificado: aparece sem o filtro de usuário
  await page.getByRole("button", { name: "Limpar filtros" }).click();
  await page.getByRole("combobox", { name: "Resultado" }).click();
  await page.getByRole("option", { name: "Recusado" }).click();
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByRole("cell", { name: "Entrada no painel" }).first()).toBeVisible();

  // exportação: o CSV tem BOM, cabeçalho e os eventos (com os filtros aplicados)
  await page.getByRole("button", { name: "Limpar filtros" }).click();
  await page.getByRole("button", { name: "Filtrar" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Exportar CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^auditoria-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync((await download.path()) as string);
  expect([...csv.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = csv.toString("utf8");
  expect(text).toContain("Data/hora (UTC);Usuário;IP;Ação;Recurso;Item;Resultado;Resumo");
  expect(text).toMatch(/;admin;[^;]*;access\.area\.create;access\.areas;\d+;sucesso;/);
  expect(text).toMatch(/;auth\.login;;[^;]*;recusado;/);
});
