import { expect, type Page, test } from "@playwright/test";
import { pageDoc, sectionNode, textNode } from "../helpers/site-docs.ts";
import { restoreAdminPassword, saveDraftPage } from "./editor-helpers.ts";
import { api, E2E_ACCOUNTS, login, publishPage, seedAccounts, withAdminApi, withApi } from "./helpers.ts";

// T123, parte do cadastro (quickstart 24; US4, FR-027): o Editor cadastra categorias, departamentos e
// sistemas pela tela. A busca no site, a visibilidade e o CSV entram com as próximas fatias. No fim,
// o link para uma página do site dentro de um texto, que faltava no editor.

test.describe.configure({ mode: "serial" });

const { editor } = E2E_ACCOUNTS;
const CATEGORY = "Secretarias E2E";
const SYSTEMS = "Sistemas E2E";

const asEditor = <T>(fn: Parameters<typeof withApi<T>>[3]) =>
  withApi("e2e", editor.username, editor.password, fn);

/** Apaga tudo do diretório: os outros specs esperam o cadastro vazio. */
async function clearDirectory() {
  await asEditor(async (s) => {
    for (const path of ["systems", "departments", "categories"]) {
      const query = path === "categories" ? "" : "?pageSize=100";
      const { items } = await api<{ items: Array<{ id: number }> }>(s, "GET", `/directory/${path}${query}`);
      for (const { id } of items) {
        // a versão muda quando um item ligado é apagado: lê de novo antes de cada exclusão
        const now = await api<{ items: Array<{ id: number; version: number }> }>(
          s,
          "GET",
          `/directory/${path}${query}`,
        );
        const version = now.items.find((i) => i.id === id)?.version;
        await api(s, "DELETE", `/directory/${path}/${id}?version=${version}`);
      }
    }
  });
}

async function open(page: Page, name: string, heading = name) {
  await page
    .getByRole("navigation", { name: "Menu do painel" })
    .getByRole("link", { name, exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
}

async function createCategory(page: Page, kind: string, name: string) {
  await page.getByRole("button", { name: "Nova categoria" }).click();
  const dialog = page.getByRole("dialog", { name: "Nova categoria" });
  await dialog.getByLabel("Tipo").selectOption({ label: kind });
  await dialog.getByLabel("Nome").fill(name);
  await dialog.getByRole("button", { name: "Criar categoria" }).click();
  await expect(page.getByText(`Categoria "${name}" criada`).first()).toBeVisible();
}

async function fillDepartment(page: Page, name: string, acronym: string) {
  await page.getByText("Novo departamento", { exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Novo departamento" })).toBeVisible();
  await page.getByRole("textbox", { name: /^Nome/ }).fill(name);
  await page.getByRole("textbox", { name: /^Sigla/ }).fill(acronym);
  await page.getByLabel("Categoria", { exact: true }).selectOption({ label: CATEGORY });
}

test.beforeAll(async () => {
  await restoreAdminPassword("e2e");
  await withAdminApi("e2e", (s) => seedAccounts(s));
  await clearDirectory();
});

test.afterAll(clearDirectory);

test("o Editor cadastra, busca, reordena, desativa e exclui (cenário 24, cadastro)", async ({ page }) => {
  await login(page, editor.username, editor.password);
  await open(page, "Categorias", "Categorias do diretório");
  await createCategory(page, "Departamentos", CATEGORY);
  await createCategory(page, "Sistemas", SYSTEMS);

  await open(page, "Departamentos");
  await fillDepartment(page, "Secretaria de Saúde", "SAÚDE");
  await page.getByLabel("Ramal", { exact: true }).fill("1234");
  await page.getByRole("button", { name: "Criar departamento" }).click();
  await expect(page.getByText("Departamento criado").first()).toBeVisible();

  // sigla repetida (sem diferenciar maiúsculas, também com acento): recusa sem perder o digitado
  await fillDepartment(page, "Vigilância Sanitária", "saúde");
  await page.getByRole("button", { name: "Criar departamento" }).click();
  await expect(page.getByRole("textbox", { name: /^Sigla/ })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("textbox", { name: /^Nome/ })).toHaveValue("Vigilância Sanitária");
  await page.getByRole("textbox", { name: /^Sigla/ }).fill("VISA");
  await page.getByRole("button", { name: "Criar departamento" }).click();
  const table = page.getByRole("table", { name: "Departamentos do diretório" });
  await expect(table.getByRole("link", { name: "Vigilância Sanitária" })).toBeVisible();

  await open(page, "Sistemas");
  await page.getByText("Novo sistema", { exact: true }).click();
  await page.getByRole("textbox", { name: /^Nome/ }).fill("Agenda Saúde");
  await page.getByRole("textbox", { name: /^Endereço/ }).fill("https://agenda.exemplo.gov.br/");
  await page.getByLabel("Categoria", { exact: true }).selectOption({ label: SYSTEMS });
  const owner = page.getByLabel("Departamento responsável", { exact: true });
  const option = owner.locator("option").filter({ hasText: "Secretaria de Saúde" });
  await expect(option).toHaveCount(1);
  await owner.selectOption((await option.getAttribute("value")) ?? "");
  await page.getByRole("button", { name: "Criar sistema" }).click();
  await expect(page.getByText("Sistema criado").first()).toBeVisible();

  // busca sem acento, pelo ramal
  await open(page, "Departamentos");
  for (const q of ["saude", "1234"]) {
    await page.getByLabel("Buscar departamento", { exact: true }).fill(q);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(table.getByRole("link", { name: "Vigilância Sanitária" })).toHaveCount(0);
    await expect(table.getByRole("link", { name: "Secretaria de Saúde" })).toBeVisible();
  }
  await page.getByLabel("Buscar departamento", { exact: true }).fill("");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();

  // reordenar dentro da categoria
  await page.getByLabel("Categoria", { exact: true }).selectOption({ label: CATEGORY });
  const down = table.getByRole("button", { name: /^Descer / }).first();
  const moved = ((await down.getAttribute("aria-label")) ?? "").replace("Descer ", "");
  await down.click();
  await expect(page.getByText(`${moved}: agora na posição 2 de 2.`)).toBeVisible();
  await page.reload();
  await expect(table.getByRole("row").nth(2)).toContainText(moved);

  await table.getByRole("button", { name: "Desativar Vigilância Sanitária" }).click();
  await expect(table.getByRole("button", { name: "Ativar Vigilância Sanitária" })).toBeVisible();

  // excluir avisa do sistema ligado, e o sistema continua
  await table.getByRole("button", { name: "Excluir Secretaria de Saúde" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Excluir Secretaria de Saúde?" });
  await expect(confirm).toContainText("1 sistema");
  await confirm.getByRole("button", { name: "Excluir", exact: true }).click();
  await expect(table.getByRole("link", { name: "Secretaria de Saúde" })).toHaveCount(0);
  await open(page, "Sistemas");
  await expect(page.getByRole("link", { name: "Agenda Saúde" })).toBeVisible();
});

test("link para uma página do site dentro de um bloco de texto", async ({ page }) => {
  const draft = await asEditor(async (s) => {
    await publishPage(s, { title: "Destino do texto", slug: "destino-do-texto" });
    return saveDraftPage(s, {
      title: "Texto com link",
      slug: "texto-com-link",
      doc: pageDoc([sectionNode([[textNode("Veja aqui")]])]),
    });
  });
  await login(page, editor.username, editor.password);
  await page.goto(`/#/admin/site/paginas/${draft.id}/editar`);
  await page
    .getByRole("tree", { name: "Estrutura da página" })
    .getByRole("treeitem", { name: /^Texto/ })
    .click();
  await page.getByRole("textbox", { name: "Texto", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Inserir link" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tipo de link").selectOption({ label: "Página do site" });
  await dialog.getByLabel("Buscar página").fill("Destino do texto");
  const select = dialog.getByRole("listbox", { name: /^Página/ });
  const option = select.locator("option").filter({ hasText: "Destino do texto" });
  await expect(option).toHaveCount(1);
  await select.selectOption((await option.getAttribute("value")) ?? "");
  await dialog.getByRole("button", { name: "Aplicar" }).click();
  await page
    .getByRole("toolbar", { name: "Ações do editor" })
    .getByRole("button", { name: "Salvar", exact: true })
    .click();
  await expect(page.getByText(/^Salvo às/).first()).toBeVisible();
  const saved = await asEditor((s) => api(s, "GET", `/site/pages/${draft.id}`));
  expect(JSON.stringify(saved)).toContain('"slug":"destino-do-texto"');
});
