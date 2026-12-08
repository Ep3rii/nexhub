import type { Doc } from "@nexhub/shared/site/doc";
import { expect, type Page, test } from "@playwright/test";
import {
  buttonNode,
  footerContactsNode,
  footerDoc,
  headerDoc,
  linkBarNode,
  pageDoc,
  pageLink,
  sectionNode,
  siteLogoNode,
  textNode,
} from "../helpers/site-docs.ts";
import { restoreAdminPassword } from "./editor-helpers.ts";
import {
  api,
  E2E_ACCOUNTS,
  login,
  publishGlobal,
  publishPage,
  seedAccounts,
  withAdminApi,
  withApi,
  withDb,
} from "./helpers.ts";

// T113 (quickstart 19, 20 e 21; US3, FR-023 a FR-026, FR-037): o Editor muda o menu, o cabeçalho e o
// rodapé pela tela, pré-visualiza e publica, e o site mostra.

test.describe.configure({ mode: "serial" });

const { editor } = E2E_ACCOUNTS;
const PAGES = [
  { title: "Férias", slug: "menu-ferias" },
  { title: "Ramais", slug: "menu-ramais" },
  { title: "Protocolo", slug: "menu-protocolo" },
] as const;
const LINK = { label: "Portal externo", url: "https://exemplo.gov.br/" } as const;
const ids: number[] = [];
/** Cabeçalho e rodapé de antes deste spec (os outros specs esperam os da semente). */
const original = new Map<"header" | "footer", Doc>();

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
  for (const key of ["header", "footer"] as const) {
    const row = withDb("e2e", (db) =>
      db.prepare("SELECT draft_doc FROM site_globals WHERE key = ?").get(key),
    ) as { draft_doc: string };
    original.set(key, JSON.parse(row.draft_doc) as Doc);
  }
  await withAdminApi("e2e", async (s) => {
    await seedAccounts(s);
    await publishGlobal(s, "nav", { v: 1, items: [] });
    for (const p of PAGES) ids.push((await publishPage(s, p)).id);
  });
});

// os outros specs esperam o site sem menu e sem estas páginas
test.afterAll(async () => {
  await withAdminApi("e2e", async (s) => {
    await publishGlobal(s, "nav", { v: 1, items: [] });
    for (const [key, doc] of original) await publishGlobal(s, key, doc);
  });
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

/** Com a prévia aberta: confere o conteúdo, volta ao "Layout" e publica. */
async function checkPreviewAndPublish(page: Page, part: "cabeçalho" | "rodapé", expected: string) {
  await expect(page.getByRole("heading", { level: 1, name: `Pré-visualizar ${part}` })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Pré-visualização" }).getByText(expected).first(),
  ).toBeVisible();
  await page.getByRole("link", { name: "Voltar para o layout" }).click();
  await page.getByRole("button", { name: `Publicar ${part}` }).click();
  await expect(page.getByText(/(Cabeçalho|Rodapé) publicado \(versão \d+\)/).first()).toBeVisible();
}

async function openLayout(page: Page) {
  await login(page, editor.username, editor.password);
  await page
    .getByRole("navigation", { name: "Menu do painel" })
    .getByRole("link", { name: "Layout", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Layout do site" })).toBeVisible();
}

test("telefone do rodapé e texto do cabeçalho publicados aparecem em duas páginas (cenário 19)", async ({
  page,
  browser,
}) => {
  await withApi("e2e", editor.username, editor.password, async (s) => {
    await publishGlobal(s, "footer", footerDoc([sectionNode([[footerContactsNode()], []])]));
    // cabeçalho: só o rascunho muda
    const { version } = await api<{ version: number }>(s, "GET", "/site/globals/header");
    const doc = headerDoc([sectionNode([[siteLogoNode()], [textNode("Aviso do cabeçalho")]])]);
    await api(s, "PUT", "/site/globals/header/draft", { doc, version });
  });
  await openLayout(page);

  // o cabeçalho abre no mesmo editor, com a paleta restrita
  await page.getByRole("link", { name: "Editar cabeçalho" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Editar cabeçalho" })).toBeVisible();
  await expect(page.getByText("O cabeçalho aceita só os blocos abaixo.")).toBeVisible();
  await page.getByRole("link", { name: "Voltar para o layout" }).click();

  // rodapé: troca o número do telefone
  await page.getByRole("link", { name: "Editar rodapé" }).click();
  await page
    .getByRole("tree", { name: "Estrutura do rodapé" })
    .getByRole("treeitem", { name: /^Rodapé e contatos/ })
    .click();
  const number = page.getByLabel("Número", { exact: true }).first();
  await expect(number).toHaveValue("(61) 3333-4444");
  await number.fill("(61) 3333-9999");
  await number.press("Tab");

  const visitor = await browser.newContext({ locale: "pt-BR" });
  try {
    const site = await visitor.newPage();
    await site.goto(`/#/p/${PAGES[0].slug}`);
    await expect(site.getByRole("contentinfo")).toContainText("(61) 3333-4444");
    await expect(site.getByText("Aviso do cabeçalho")).toHaveCount(0);
    await site.evaluate("globalThis.semRecarregar = true");

    const bar = page.getByRole("toolbar", { name: "Ações do editor" });
    await bar.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByText(/^Salvo às/).first()).toBeVisible();
    await bar.getByText("Pré-visualizar", { exact: true }).click();
    await checkPreviewAndPublish(page, "rodapé", "(61) 3333-9999");
    await page.getByRole("link", { name: "Pré-visualizar cabeçalho" }).click();
    await checkPreviewAndPublish(page, "cabeçalho", "Aviso do cabeçalho");

    for (const p of [PAGES[2], PAGES[0]]) {
      await site.evaluate(`location.hash = "#/p/${p.slug}"`);
      await expect(site.getByRole("heading", { level: 1, name: p.title })).toBeVisible();
      await expect(site.getByRole("contentinfo")).toContainText("(61) 3333-9999");
      await expect(site.getByRole("banner")).toContainText("Aviso do cabeçalho");
    }
    expect(await site.evaluate("globalThis.semRecarregar")).toBe(true);
  } finally {
    await visitor.close();
  }
});

test("página excluída some do menu, do botão e do rodapé, e a página do botão ainda salva (cenário 21)", async ({
  page,
  request,
}) => {
  const { target, source } = await withApi("e2e", editor.username, editor.password, async (s) => {
    const target = await publishPage(s, { title: "Alvo do link", slug: "menu-alvo" });
    const source = await publishPage(s, {
      title: "Página com botão",
      slug: "menu-botao",
      doc: pageDoc([
        sectionNode([[textNode("Texto que fica"), buttonNode("Ir ao alvo", pageLink(target.id))]]),
      ]),
    });
    ids.push(source.id);
    await publishGlobal(s, "nav", {
      v: 1,
      items: [{ id: "navalvo0001", label: "Alvo no menu", link: { kind: "page", pageId: target.id } }],
    });
    await publishGlobal(
      s,
      "footer",
      footerDoc([
        sectionNode([
          [
            textNode("Rodapé que fica"),
            linkBarNode("Links", [{ label: "Alvo no rodapé", link: pageLink(target.id) }]),
          ],
        ]),
      ]),
    );
    const refs = await api<{ incoming: Array<{ kind: string; where: string }> }>(
      s,
      "GET",
      `/site/pages/${target.id}/refs`,
    );
    const live = refs.incoming.filter((r) => r.where === "live").map((r) => r.kind);
    expect(live.sort()).toEqual(["footer", "nav", "page"]);
    return { target, source };
  });
  const site = async () =>
    JSON.stringify([
      await (await request.get("/api/v1/public/chrome")).json(),
      await (await request.get("/api/v1/public/pages/menu-botao")).json(),
    ]);
  const before = await site();
  expect(before).toContain("Alvo no menu");
  expect(before).toContain('"slug":"menu-alvo"');

  await withApi("e2e", editor.username, editor.password, async (s) => {
    const p = await api<{ version: number }>(s, "GET", `/site/pages/${target.id}`);
    await api(s, "DELETE", `/site/pages/${target.id}?version=${p.version}`);
  });
  expect(await site()).not.toContain("menu-alvo");
  await page.goto("/#/p/menu-botao");
  await expect(page.getByText("Texto que fica")).toBeVisible();
  await expect(page.getByText("Rodapé que fica")).toBeVisible();
  for (const name of ["Alvo no menu", "Ir ao alvo", "Alvo no rodapé"])
    await expect(page.getByRole("link", { name })).toHaveCount(0);

  // regressão: com o link quebrado, a página reaberta no editor continua podendo ser salva
  await login(page, editor.username, editor.password);
  await page.goto(`/#/admin/site/paginas/${source.id}/editar`);
  await expect(page.getByText("Há links para páginas indisponíveis").first()).toBeVisible();
  await page
    .getByRole("tree", { name: "Estrutura da página" })
    .getByRole("treeitem", { name: /^Botão/ })
    .click();
  const label = page.getByLabel("Rótulo do botão");
  await label.fill("Botão mudado");
  await label.press("Tab");
  await page
    .getByRole("toolbar", { name: "Ações do editor" })
    .getByRole("button", { name: "Salvar", exact: true })
    .click();
  await expect(page.getByText(/^Salvo às/).first()).toBeVisible();
});
