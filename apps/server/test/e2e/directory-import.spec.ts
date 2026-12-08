import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { clearDirectory } from "./directory-cleanup.ts";
import { restoreAdminPassword } from "./editor-helpers.ts";
import { api, E2E_ACCOUNTS, login, seedAccounts, withAdminApi, withApi } from "./helpers.ts";

// Parte da importação do quickstart 26 (T123; US4-5, FR-027a): conferir, confirmar, reimportar, e o
// plano que muda no meio. Deixa o diretório vazio no fim.

test.describe.configure({ mode: "serial" });

const { editor } = E2E_ACCOUNTS;
const csvFixture = (name: string): string =>
  fileURLToPath(new URL(`../fixtures/csv/${name}`, import.meta.url));

const DEPARTMENTS_300 = csvFixture("departamentos-300.csv");
const asEditor = <T>(fn: Parameters<typeof withApi<T>>[3]) =>
  withApi("e2e", editor.username, editor.password, fn);

async function checkSheet(page: Page, file: Parameters<ReturnType<Page["getByLabel"]>["setInputFiles"]>[0]) {
  await page.getByLabel("Escolher arquivo").setInputFiles(file);
  await page.getByRole("button", { name: "Conferir planilha" }).click();
}

const departmentSheet = (rows: string) => ({
  name: "departamentos.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(`sigla;nome;telefone\r\n${rows}\r\n`),
});

async function departmentTotal(): Promise<number> {
  const page = await asEditor((s) => api<{ total: number }>(s, "GET", "/directory/departments?pageSize=1"));
  return page.total;
}

test.beforeAll(async () => {
  await restoreAdminPassword("e2e");
  await withAdminApi("e2e", seedAccounts);
  await asEditor(clearDirectory);
});

test.afterAll(async () => {
  await asEditor(clearDirectory);
});

test.beforeEach(async ({ page }) => {
  await login(page, editor.username, editor.password);
  await page.goto("/#/admin/diretorio/planilhas");
  await expect(page.getByRole("heading", { level: 2, name: "Importar" })).toBeVisible();
});

test("um .xlsx renomeado é recusado e a planilha de exemplo é baixada (cenário 26)", async ({ page }) => {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Baixar planilha de exemplo" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("exemplo-departamentos.csv");

  await checkSheet(page, csvFixture("planilha.xlsx.csv"));
  await expect(page.getByText("O arquivo não é um CSV de texto.").first()).toBeVisible();
});

test("300 departamentos: 3 recusados, nada salvo antes de confirmar, reimportação sem mudança (cenário 26)", async ({
  page,
}) => {
  const before = await departmentTotal();
  await checkSheet(page, DEPARTMENTS_300);
  await expect(page.getByRole("heading", { name: "Resultado da conferência" })).toBeFocused();
  await expect(page.getByRole("main")).toContainText(/Novos:\s*297/);
  await expect(page.getByRole("main")).toContainText(/Recusados:\s*3/);
  await expect(page.getByText("E-mail inválido").first()).toBeVisible();
  expect(await departmentTotal()).toBe(before);

  await page.getByRole("button", { name: "Importar 297 itens" }).click();
  await expect(page.getByRole("heading", { name: "Importação concluída" })).toBeFocused();
  expect(await departmentTotal()).toBe(before + 297);

  await page.getByRole("button", { name: "Importar outra planilha" }).click();
  await checkSheet(page, DEPARTMENTS_300);
  await expect(page.getByRole("main")).toContainText(/Sem mudança:\s*297/);
  await expect(page.getByText("Não há nada para importar")).toBeVisible();
});

test("um item alterado entre a conferência e a confirmação não é sobrescrito (cenário 26)", async ({
  page,
}) => {
  const created = await asEditor((s) =>
    api<{ id: number }>(s, "POST", "/directory/departments", { name: "Plano E2E", acronym: "PLANO-E2E" }),
  );
  await checkSheet(page, departmentSheet("PLANO-E2E;Plano E2E;3333-1111"));
  await expect(page.getByRole("main")).toContainText(/Alterados:\s*1/);
  await asEditor((s) =>
    api(s, "PATCH", `/directory/departments/${created.id}`, { phone: "3333-9999", version: 1 }),
  );

  await page.getByRole("button", { name: "Importar 1 item", exact: true }).click();
  await expect(page.getByText("O diretório ou o arquivo mudou depois da conferência.")).toBeVisible();
  const current = await asEditor((s) =>
    api<{ phone: string }>(s, "GET", `/directory/departments/${created.id}`),
  );
  expect(current.phone).toBe("3333-9999");
});
