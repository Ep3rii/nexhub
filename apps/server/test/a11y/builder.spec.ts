import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { restoreAdminPassword } from "../e2e/editor-helpers.ts";
import { E2E_ADMIN } from "../e2e/env.ts";
import { login, publishPage, uploadImage, withAdminApi } from "../e2e/helpers.ts";
import { buttonNode, imageNode, pageDoc, sectionNode, tableNode, textNode } from "../helpers/site-docs.ts";

// Acessibilidade do construtor (T064; FR-042, SC-006; quickstart 33): axe nas regras WCAG 2.2 AA
// **com o canvas**, nas três larguras (390, 768 e 1280 px), na lista de páginas, no editor (com um
// bloco selecionado e o menu "Ações" aberto), no histórico da página e nas imagens. T146 amplia a
// lista (Estrutura, propriedades nas três abas, diálogos, menu, layout, diretório, CSV,
// visibilidade). Os dados vêm dos ajudantes de T045 e são idempotentes: as três larguras usam a
// mesma página e a mesma imagem.

test.describe.configure({ mode: "serial" });

const TITLE = "Construtor acessível";
const SLUG = "construtor-acessivel";

async function expectNoViolations(page: Page, label: string) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const summary = result.violations.map((v) => ({
    regra: v.id,
    impacto: v.impact,
    alvos: v.nodes.map((n) => n.target.join(" ")),
  }));
  expect(summary, `violações de acessibilidade em ${label}`).toEqual([]);
}

let pageId = 0;

test.beforeAll(async () => {
  // admin.spec.ts deixa a senha do admin temporária: volta à da instalação de teste
  await restoreAdminPassword("a11y");
  pageId = await withAdminApi("a11y", async (s) => {
    const image = await uploadImage(s);
    const doc = pageDoc([
      sectionNode([[textNode("Bem-vindo ao construtor"), buttonNode("Saiba mais")], [imageNode(image.id)]], {
        label: "Destaques",
      }),
      sectionNode([[tableNode("Ramais")], []], { label: "Contatos" }),
    ]);
    return (await publishPage(s, { title: TITLE, slug: SLUG, doc })).id;
  });
});

test.beforeEach(async ({ page }) => {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
});

test("lista de páginas sem violações", async ({ page }) => {
  await page.goto("/#/admin/site/paginas");
  await expect(page.getByRole("heading", { level: 1, name: "Páginas" })).toBeVisible();
  await expect(page.getByRole("link", { name: TITLE, exact: true })).toBeVisible();
  await expectNoViolations(page, "lista de páginas");
});

test("editor com o canvas, a Estrutura, as propriedades e o menu “Ações” sem violações", async ({ page }) => {
  await page.goto(`/#/admin/site/paginas/${pageId}/editar`);
  await expect(page.getByRole("heading", { level: 1, name: `Editar: ${TITLE}` })).toBeVisible();
  const canvas = page.locator("[data-canvas]");
  await expect(canvas.getByText("Bem-vindo ao construtor")).toBeVisible();
  await expect(canvas.getByText("Solte um bloco aqui")).toBeAttached();
  await expectNoViolations(page, "editor");

  // um bloco selecionado: barra da moldura, propriedades e o menu "Ações" aberto na Estrutura
  const tree = page.getByRole("tree", { name: "Estrutura da página" });
  const item = tree.getByRole("treeitem", { name: "Texto “Bem-vindo ao construtor”", exact: true });
  await item.click();
  await expect(page.getByRole("heading", { level: 2, name: "Propriedades: Texto" })).toBeVisible();
  await expectNoViolations(page, "editor com um bloco selecionado");
  await tree.getByRole("button", { name: "Ações de Texto “Bem-vindo ao construtor”", exact: true }).click();
  await expect(page.getByRole("menu", { name: "Ações de Texto “Bem-vindo ao construtor”" })).toBeVisible();
  await expectNoViolations(page, "editor com o menu Ações aberto");
});

test("histórico da página sem violações", async ({ page }) => {
  await page.goto(`/#/admin/site/paginas/${pageId}/historico`);
  await expect(page.getByRole("heading", { level: 1, name: `Histórico de ${TITLE}` })).toBeVisible();
  await expect(page.getByText(/Versão 1/).first()).toBeVisible();
  await expectNoViolations(page, "histórico");
});

test("imagens sem violações", async ({ page }) => {
  await page.goto("/#/admin/site/imagens");
  await expect(page.getByRole("heading", { level: 1, name: "Imagens" })).toBeVisible();
  await expect(page.getByRole("img").first()).toBeVisible();
  await expectNoViolations(page, "imagens");
});

test("menu do site sem violações", async ({ page }) => {
  // só leitura do que está salvo: nada é publicado nem salvo (o item fica incompleto de propósito)
  await page.goto("/#/admin/site/menu");
  await expect(page.getByRole("heading", { level: 1, name: "Menu do site" })).toBeVisible();
  await expectNoViolations(page, "menu vazio");
  await page.getByRole("button", { name: "Adicionar grupo" }).click();
  const dialog = page.getByRole("dialog", { name: "Adicionar grupo" });
  await dialog.getByLabel("Nome do grupo").fill("Serviços");
  await expectNoViolations(page, "diálogo de adicionar grupo");
  await dialog.getByRole("button", { name: "Adicionar", exact: true }).click();
  await expect(page.getByRole("treeitem", { name: /Serviços/ })).toBeVisible();
  await expect(page.getByText("O menu não é salvo enquanto houver itens incompletos")).toBeVisible();
  await expectNoViolations(page, "menu com item selecionado e incompleto");
});

test("layout, editor do cabeçalho e prévia do rodapé sem violações", async ({ page }) => {
  await page.goto("/#/admin/site/layout");
  await expect(page.getByRole("heading", { level: 1, name: "Layout do site" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Editar cabeçalho" })).toBeVisible();
  await expectNoViolations(page, "layout");
  await page.goto("/#/admin/site/layout/cabecalho/editar");
  await expect(page.getByRole("heading", { level: 1, name: "Editar cabeçalho" })).toBeVisible();
  await expect(page.getByRole("tree", { name: "Estrutura do cabeçalho" })).toBeVisible();
  await expectNoViolations(page, "editor do cabeçalho");
  await page.goto("/#/admin/site/layout/rodape/previa");
  await expect(page.getByRole("heading", { level: 1, name: "Pré-visualizar rodapé" })).toBeVisible();
  await expect(page.getByText("Portal interno institucional.").first()).toBeVisible();
  await expectNoViolations(page, "prévia do rodapé");
});

test("cadastro do diretório sem violações", async ({ page }) => {
  for (const [path, heading] of [
    ["departamentos", "Departamentos"],
    ["departamentos/novo", "Novo departamento"],
    ["sistemas", "Sistemas"],
    ["sistemas/novo", "Novo sistema"],
    ["visibilidade", "Visibilidade dos campos"],
    ["planilhas", "Planilhas (CSV)"],
    ["categorias", "Categorias do diretório"],
  ]) {
    await page.goto(`/#/admin/diretorio/${path}`);
    await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
    await expectNoViolations(page, `diretório: ${path}`);
  }
  await page.getByRole("button", { name: "Nova categoria" }).click();
  await expect(page.getByRole("dialog", { name: "Nova categoria" })).toBeVisible();
  await expectNoViolations(page, "diretório: nova categoria");
});

test("conferência da planilha do diretório sem violações", async ({ page }) => {
  await page.goto("/#/admin/diretorio/planilhas");
  await page.getByLabel("Escolher arquivo").setInputFiles({
    name: "departamentos.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("sigla;nome;categoria;email\nA11Y;Acessibilidade;Nova;\nRUIM;Recusado;;sem-arroba"),
  });
  await page.getByRole("button", { name: "Conferir planilha" }).click();
  await expect(page.getByRole("button", { name: "Importar 1 item", exact: true })).toBeVisible();
  await expectNoViolations(page, "diretório: conferência da planilha");
});
