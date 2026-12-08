import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { restoreAdminPassword } from "./editor-helpers.ts";
import { E2E_ACCOUNTS, login, seedAccounts, seedDirectory, withAdminApi } from "./helpers.ts";

// Parte da exportação do quickstart 26 (T123; US4, FR-027a): o Editor baixa as duas planilhas.

const { editor } = E2E_ACCOUNTS;

async function exportSheet(page: Page, buttonName: string): Promise<{ fileName: string; bytes: Buffer }> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: buttonName }).click(),
  ]);
  return { fileName: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
}

test.beforeAll(async () => {
  await restoreAdminPassword("e2e");
  await withAdminApi("e2e", async (session) => {
    await seedAccounts(session);
    await seedDirectory(session);
  });
});

test("o Editor exporta departamentos e sistemas (cenário 26)", async ({ page }) => {
  await login(page, editor.username, editor.password);
  await page
    .getByRole("navigation", { name: "Menu do painel" })
    .getByRole("link", { name: "Planilhas (CSV)" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Planilhas (CSV)" })).toBeVisible();

  const departments = await exportSheet(page, "Exportar departamentos");
  expect(departments.fileName).toMatch(/^diretorio-departamentos-\d{4}-\d{2}-\d{2}\.csv$/);
  expect([...departments.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const departmentText = departments.bytes.toString("utf8");
  expect(departmentText).toContain(
    "sigla;nome;sigla_superior;categoria;telefone;ramal;email;local;horario;responsavel;ordem;ativo\r\n",
  );
  expect(departmentText).toContain("SEAD/RH;Recursos Humanos;SEAD;Secretarias;(61) 3333-1010;1010;");

  const systems = await exportSheet(page, "Exportar sistemas");
  expect(systems.fileName).toMatch(/^diretorio-sistemas-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(systems.bytes.toString("utf8")).toContain(
    "nome;endereco;categoria;descricao;sigla_departamento;tipo;ordem;ativo\r\n",
  );
});
