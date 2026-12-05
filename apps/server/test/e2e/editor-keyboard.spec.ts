import { expect, type Page, test } from "@playwright/test";
import { buttonNode, sectionNode, textNode } from "../helpers/site-docs.ts";
import {
  adminDraftPage,
  childLabels,
  type DraftPage,
  draftDoc,
  expectAnnounced,
  expectMinTarget,
  expectNotObscured,
  openEditor,
  restoreAdminPassword,
  rootLabels,
  slugPart,
  treeItem,
} from "./editor-helpers.ts";
import { E2E_ADMIN } from "./env.ts";
import { login } from "./helpers.ts";

// T064 (quickstart 29, parte da US1; FR-043; WCAG 2.4.11, 2.5.7 e 2.5.8), no Chromium e no
// Firefox: mover um bloco só com o teclado pela Estrutura (Alt+↑/↓, Alt+→ para dentro de uma
// coluna, Alt+← para fora), com o foco no nó movido e nunca encoberto pelas barras fixas do
// editor e um passo de desfazer por comando; os mesmos movimentos só com cliques pelo menu
// "Ações" mínimo (na Estrutura e no canvas); alça "Arrastar", botão "Ações" e zonas de soltar com
// pelo menos 24 × 24 px; salvar e publicar. O cenário 29 completo entra na US6 (T144).

test.describe.configure({ mode: "serial" });

const BEM = "Texto “Bem-vindo”";
const SEG = "Texto “Segundo”";
const SEC = "Seção “Destaques”";
const COL1 = "Coluna 1";
const COL2 = "Coluna 2";

let draft: DraftPage;
let title = "";
let ids: { bem: string; section: string; col2: string };

test.beforeAll(async () => {
  const info = test.info();
  await restoreAdminPassword("e2e");
  const bem = textNode("Bem-vindo");
  const section = sectionNode([[textNode("Coluna um")], [buttonNode("Saiba mais")]], { label: "Destaques" });
  const col2 = section.children?.[1]?.id ?? "";
  ids = { bem: bem.id, section: section.id, col2 };
  title = `Teclado ${info.project.name}`;
  draft = await adminDraftPage("e2e", {
    title,
    slug: `teclado-${slugPart(info.project.name)}`,
    doc: draftDoc([bem, textNode("Segundo"), section]),
  });
});

const tree = (page: Page) => page.getByRole("tree", { name: "Estrutura da página" });
const canvas = (page: Page) => page.locator("[data-canvas]");

/** Rótulo do botão da coluna 2 ("Botão “Saiba mais”"), lido da própria Estrutura. */
async function col2Labels(page: Page) {
  return childLabels(treeItem(tree(page), COL2));
}

/** O nó movido continua com o foco na Estrutura, visível e fora das barras fixas. */
async function expectTreeFocus(page: Page, step: string) {
  const item = treeItem(tree(page), BEM);
  await expect(item, step).toBeFocused();
  await expectNotObscured(item, `foco na Estrutura (${step})`);
}

test("Estrutura só com teclado: Alt+↑/↓, Alt+→ e Alt+←, foco visível e um passo de desfazer por comando", async ({
  page,
}) => {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await openEditor(page, draft.id, title);
  expect(await rootLabels(page)).toEqual([BEM, SEG, SEC]);
  const button = (await col2Labels(page))[0] ?? "";
  expect(button).toMatch(/^Botão/);

  // o foco entra na Estrutura (foco itinerante) e daqui em diante só o teclado
  await treeItem(tree(page), BEM).focus();
  await expectTreeFocus(page, "início");

  await page.keyboard.press("Alt+ArrowDown");
  await expectAnnounced(page, "Texto movido para a página, posição 2 de 3.");
  expect(await rootLabels(page)).toEqual([SEG, BEM, SEC]);
  await expectTreeFocus(page, "Alt+↓");

  await page.keyboard.press("Alt+ArrowDown");
  await expectAnnounced(page, "Texto movido para a página, posição 3 de 3.");
  expect(await rootLabels(page)).toEqual([SEG, SEC, BEM]);
  await expectTreeFocus(page, "Alt+↓ de novo");

  // recusa: já na última posição; o motivo é anunciado e nada muda
  await page.keyboard.press("Alt+ArrowDown");
  await expectAnnounced(page, "Não é possível mover: O bloco já está na última posição.");
  expect(await rootLabels(page)).toEqual([SEG, SEC, BEM]);
  await expectTreeFocus(page, "Alt+↓ recusado");

  // Alt+→: entra no fim da última coluna da seção anterior
  await page.keyboard.press("Alt+ArrowRight");
  await expectAnnounced(page, "Texto movido para a coluna 2, posição 2 de 2.");
  expect(await rootLabels(page)).toEqual([SEG, SEC]);
  expect(await col2Labels(page)).toEqual([button, BEM]);
  await expectTreeFocus(page, "Alt+→");

  await page.keyboard.press("Alt+ArrowUp");
  await expectAnnounced(page, "Texto movido para a coluna 2, posição 1 de 2.");
  expect(await col2Labels(page)).toEqual([BEM, button]);
  await expectTreeFocus(page, "Alt+↑ na coluna");

  await page.keyboard.press("Alt+ArrowUp");
  await expectAnnounced(page, "Não é possível mover: O bloco já está na primeira posição.");
  expect(await col2Labels(page)).toEqual([BEM, button]);
  await expectTreeFocus(page, "Alt+↑ recusado");

  // Alt+←: sai para logo depois da seção
  await page.keyboard.press("Alt+ArrowLeft");
  await expectAnnounced(page, "Texto movido para a página, posição 3 de 3.");
  expect(await rootLabels(page)).toEqual([SEG, SEC, BEM]);
  expect(await col2Labels(page)).toEqual([button]);
  await expectTreeFocus(page, "Alt+←");

  // desfazer: Ctrl+Z desfaz só o último comando (Alt+←)
  await page.keyboard.press("ControlOrMeta+z");
  await expectAnnounced(page, "Alteração desfeita.");
  expect(await rootLabels(page)).toEqual([SEG, SEC]);
  expect(await col2Labels(page)).toEqual([BEM, button]);

  // os outros quatro comandos aceitos (as recusas não entram no histórico): mais quatro passos
  const undo = page
    .getByRole("toolbar", { name: "Ações do editor" })
    .getByRole("button", { name: "Desfazer" });
  await undo.focus();
  await page.keyboard.press("Enter");
  expect(await col2Labels(page)).toEqual([button, BEM]);
  await page.keyboard.press("Enter");
  expect(await rootLabels(page)).toEqual([SEG, SEC, BEM]);
  await page.keyboard.press("Enter");
  expect(await rootLabels(page)).toEqual([SEG, BEM, SEC]);
  await page.keyboard.press("Enter");
  expect(await rootLabels(page)).toEqual([BEM, SEG, SEC]);
  await expect(undo).toBeDisabled();
});

test("os mesmos movimentos só com cliques pelo menu “Ações” e alvos de pelo menos 24 × 24 px", async ({
  page,
}) => {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await openEditor(page, draft.id, title);
  expect(await rootLabels(page)).toEqual([BEM, SEG, SEC]);
  const button = (await col2Labels(page))[0] ?? "";

  /** Escolhe um comando do menu "Ações" do nó na Estrutura, só com cliques. */
  const treeMenu = async (command: string) => {
    await tree(page)
      .getByRole("button", { name: `Ações de ${BEM}`, exact: true })
      .click();
    await page
      .getByRole("menu", { name: `Ações de ${BEM}` })
      .getByRole("menuitem", { name: command })
      .click();
  };

  await treeMenu("Mover para baixo");
  await expectAnnounced(page, "Texto movido para a página, posição 2 de 3.");
  expect(await rootLabels(page)).toEqual([SEG, BEM, SEC]);
  await expectTreeFocus(page, "menu: para baixo");

  await treeMenu("Mover para baixo");
  expect(await rootLabels(page)).toEqual([SEG, SEC, BEM]);

  await treeMenu("Mover para dentro");
  await expectAnnounced(page, "Texto movido para a coluna 2, posição 2 de 2.");
  expect(await col2Labels(page)).toEqual([button, BEM]);
  await expectTreeFocus(page, "menu: para dentro");

  await treeMenu("Mover para cima");
  await expectAnnounced(page, "Texto movido para a coluna 2, posição 1 de 2.");
  expect(await col2Labels(page)).toEqual([BEM, button]);

  await treeMenu("Mover para fora");
  await expectAnnounced(page, "Texto movido para a página, posição 3 de 3.");
  expect(await rootLabels(page)).toEqual([SEG, SEC, BEM]);
  await expectTreeFocus(page, "menu: para fora");

  // o mesmo menu na moldura do canvas: o foco fica no rótulo do nó movido, no canvas
  await canvas(page).locator(`[data-node-frame="${ids.bem}"]`).click();
  const frameMenu = canvas(page).getByRole("button", { name: `Ações de ${BEM}`, exact: true });
  await frameMenu.click();
  await page
    .getByRole("menu", { name: `Ações de ${BEM}` })
    .getByRole("menuitem", { name: "Mover para cima" })
    .click();
  await expectAnnounced(page, "Texto movido para a página, posição 2 de 3.");
  expect(await rootLabels(page)).toEqual([SEG, BEM, SEC]);
  const frameLabel = canvas(page).locator(`[data-frame-select="${ids.bem}"]`);
  await expect(frameLabel).toBeFocused();
  await expectNotObscured(frameLabel, "foco no canvas (menu: para cima)");

  // alvos mínimos (WCAG 2.5.8): alça e "Ações" na moldura selecionada, "Ações" na Estrutura e as
  // zonas de soltar (inclusive uma coluna vazia)
  await expectMinTarget(canvas(page).getByRole("button", { name: `Arrastar ${BEM}`, exact: true }), "alça");
  await expectMinTarget(frameMenu, "Ações no canvas");
  await expectMinTarget(
    tree(page).getByRole("button", { name: `Ações de ${BEM}`, exact: true }),
    "Ações na Estrutura",
  );
  // zonas de soltar com blocos (a página e as duas colunas)
  for (const zone of await page.locator("[data-slot-zone]").all())
    await expectMinTarget(zone, `zona ${await zone.getAttribute("data-slot-zone")}`);
  expect(await childLabels(treeItem(tree(page), COL1))).toEqual(["Texto “Coluna um”"]);
  // zona vazia: o botão sai da coluna 2 (menu "Ações" dele) e a zona mostra "Solte um bloco aqui"
  await tree(page)
    .getByRole("button", { name: `Ações de ${button}`, exact: true })
    .click();
  await page
    .getByRole("menu", { name: `Ações de ${button}` })
    .getByRole("menuitem", { name: "Mover para fora" })
    .click();
  expect(await col2Labels(page)).toEqual([]);
  const empty = page.locator(`[data-slot-zone="${ids.col2}"]`);
  await expect(empty).toContainText("Solte um bloco aqui");
  await expectMinTarget(empty, "zona vazia da coluna 2");
});

test("salvar e publicar só com o teclado depois de mover pela Estrutura", async ({ page }) => {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  // o rascunho volta ao documento inicial (o teste anterior deixou a coluna 2 vazia, sem salvar)
  await openEditor(page, draft.id, title);
  expect(await rootLabels(page)).toEqual([BEM, SEG, SEC]);

  await treeItem(tree(page), BEM).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowRight");
  await expectAnnounced(page, "Texto movido para a coluna 2, posição 2 de 2.");

  const toolbar = page.getByRole("toolbar", { name: "Ações do editor" });
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === "PUT" && new URL(r.url()).pathname === `/api/v1/site/pages/${draft.id}/draft`,
  );
  await toolbar.getByRole("button", { name: "Salvar" }).focus();
  await page.keyboard.press("Enter");
  expect((await saved).status()).toBe(200);

  // pré-visualizar (grava o que faltar) e publicar exatamente o que foi visto
  const previewed = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/site/preview",
  );
  await toolbar.getByRole("button", { name: "Pré-visualizar" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: `Pré-visualizar: ${title}` })).toBeVisible();
  expect((await previewed).status()).toBe(200);
  // navegação dentro da aplicação (o `draftRev` visto fica só na memória da aba)
  await page.getByRole("link", { name: "Voltar para Páginas" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Páginas" })).toBeVisible();
  await page.getByRole("link", { name: title, exact: true }).focus();
  await page.keyboard.press("Enter");
  const publish = page.getByRole("button", { name: "Publicar", exact: true });
  await expect(publish).toBeEnabled();
  await publish.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(new RegExp(`Página "${title}" publicada \\(versão \\d+\\)`)).first(),
  ).toBeVisible();

  // no site, o texto está na coluna 2, depois do botão
  await page.goto(`/#/p/${draft.slug}`);
  const columns = page.locator(".nx-col");
  await expect(columns.nth(1)).toContainText("Bem-vindo");
  await expect(columns.nth(0)).not.toContainText("Bem-vindo");
});
