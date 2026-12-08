import { expect, type Page, test } from "@playwright/test";
import { restoreAdminPassword } from "./editor-helpers.ts";
import {
  api,
  E2E_ACCOUNTS,
  login,
  publishGlobal,
  publishPage,
  seedAccounts,
  withAdminApi,
} from "./helpers.ts";

// T113, parte do menu (quickstart 19 e 20; US3, FR-023, FR-024, FR-037): o Editor monta o menu pela
// tela, pré-visualiza e publica, e o site mostra. Cabeçalho e rodapé entram com a T117.

test.describe.configure({ mode: "serial" });

const { editor } = E2E_ACCOUNTS;
const PAGES = [
  { title: "Férias", slug: "menu-ferias" },
  { title: "Ramais", slug: "menu-ramais" },
  { title: "Protocolo", slug: "menu-protocolo" },
] as const;
const LINK = { label: "Portal externo", url: "https://exemplo.gov.br/" } as const;
const ids: number[] = [];

const tree = (page: Page) => page.getByRole("tree", { name: "Menu do site" });
const treeItem = (page: Page, name: string | RegExp) => tree(page).getByRole("treeitem", { name });

async function unpublish(id: number) {
  await withAdminApi("e2e", async (s) => {
    const p = await api<{ version: number; live: unknown }>(s, "GET", `/site/pages/${id}`);
    if (p.live) await api(s, "POST", `/site/pages/${id}/unpublish`, { version: p.version });
  });
}

async function openMenuEditor(page: Page) {
  await login(page, editor.username, editor.password);
  await page
    .getByRole("navigation", { name: "Menu do painel" })
    .getByRole("link", { name: "Menu", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Menu do site" })).toBeVisible();
}

test.beforeAll(async () => {
  await restoreAdminPassword("e2e");
  await withAdminApi("e2e", async (s) => {
    await seedAccounts(s);
    await publishGlobal(s, "nav", { v: 1, items: [] });
    for (const p of PAGES) ids.push((await publishPage(s, p)).id);
  });
});

// os outros specs esperam o site sem menu e sem estas páginas
test.afterAll(async () => {
  await withAdminApi("e2e", (s) => publishGlobal(s, "nav", { v: 1, items: [] }));
  for (const id of ids) await unpublish(id);
});

test("menu montado, pré-visualizado e publicado aparece no site (cenário 19, menu)", async ({
  page,
  browser,
}) => {
  const visitor = await browser.newContext({ locale: "pt-BR" });
  try {
    // aba do site aberta antes da publicação
    const site = await visitor.newPage();
    await site.goto(`/#/p/${PAGES[0].slug}`);
    await expect(site.getByRole("heading", { level: 1, name: PAGES[0].title })).toBeVisible();
    await site.evaluate("globalThis.semRecarregar = true");

    await openMenuEditor(page);
    await page.getByRole("button", { name: "Adicionar grupo" }).click();
    const group = page.getByRole("dialog", { name: "Adicionar grupo" });
    await group.getByLabel("Nome do grupo").fill("Serviços");
    await group.getByRole("button", { name: "Adicionar", exact: true }).click();

    for (const p of PAGES) {
      await page.getByRole("button", { name: "Adicionar página" }).click();
      const dialog = page.getByRole("dialog", { name: "Adicionar página" });
      await dialog.getByLabel("Buscar página").fill(p.title);
      const select = dialog.getByLabel("Página", { exact: true });
      const option = select.locator("option").filter({ hasText: p.title });
      await expect(option).toHaveCount(1);
      await select.selectOption((await option.getAttribute("value")) ?? "");
      await expect(dialog.getByLabel("Texto do item")).toHaveValue(p.title);
      await dialog.getByLabel("Colocar em").selectOption({ label: "Grupo “Serviços”" });
      await dialog.getByRole("button", { name: "Adicionar", exact: true }).click();
      await expect(treeItem(page, p.title)).toBeVisible();
    }
    await page.getByRole("button", { name: "Adicionar link externo" }).click();
    const link = page.getByRole("dialog", { name: "Adicionar link externo" });
    await link.getByLabel("Texto do item").fill(LINK.label);
    await link.getByLabel("Endereço do link").fill(LINK.url);
    await link.getByLabel("Colocar em").selectOption({ label: "Grupo “Serviços”" });
    await link.getByRole("button", { name: "Adicionar", exact: true }).click();

    // reordenar só com o teclado: Protocolo sobe uma posição e continua com o foco
    await treeItem(page, "Protocolo").click();
    await page.keyboard.press("Alt+ArrowUp");
    await expect(page.locator("[data-nav-message]")).toContainText("posição 2 de 4");
    await expect(treeItem(page, "Protocolo")).toBeFocused();

    const bar = page.getByRole("toolbar", { name: "Ações do menu" });
    await bar.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByText(/^Salvo às/)).toBeVisible();
    await bar.getByText("Pré-visualizar", { exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Pré-visualizar menu" })).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Pré-visualização" }).getByText("Serviços").first(),
    ).toBeVisible();

    // antes de publicar, quem visita continua com o menu antigo (vazio)
    const before = await visitor.request.get("/api/v1/public/chrome");
    expect(((await before.json()) as { nav: unknown[] }).nav).toEqual([]);

    await page.getByRole("link", { name: "Voltar para o menu" }).click();
    await bar.getByRole("button", { name: "Publicar", exact: true }).click();
    await expect(page.getByText(/Menu publicado \(versão \d+\)/).first()).toBeVisible();

    // na aba já aberta, a navegação seguinte traz o menu novo sem recarregar; e nas duas páginas
    for (const p of [PAGES[1], PAGES[2]]) {
      await site.evaluate(`location.hash = "#/p/${p.slug}"`);
      await expect(site.getByRole("heading", { level: 1, name: p.title })).toBeVisible();
      const toggle = site
        .getByRole("navigation", { name: "Navegação principal" })
        .getByRole("button", { name: "Serviços" });
      await expect(toggle).toBeVisible();
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      const links = site.getByRole("navigation", { name: "Navegação principal" }).getByRole("link");
      const texts = (await links.allInnerTexts()).map((t) => t.trim());
      const at = ["Férias", "Protocolo", "Ramais", LINK.label].map((l) =>
        texts.findIndex((t) => t.startsWith(l)),
      );
      expect(at[0], texts.join(" | ")).toBeGreaterThanOrEqual(0);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }
    expect(await site.evaluate("globalThis.semRecarregar")).toBe(true);
  } finally {
    await visitor.close();
  }
});

test("item de página despublicada some do site e avisa no painel (cenário 20)", async ({ page, request }) => {
  await unpublish(ids[1] ?? 0);
  const chrome = JSON.stringify(await (await request.get("/api/v1/public/chrome")).json());
  expect(chrome).toContain("Protocolo");
  expect(chrome).not.toContain("Ramais");

  await openMenuEditor(page);
  await expect(treeItem(page, /Ramais.*aponta para uma página indisponível/)).toBeVisible();
  await expect(treeItem(page, /Protocolo.*indisponível/)).toHaveCount(0);
});
