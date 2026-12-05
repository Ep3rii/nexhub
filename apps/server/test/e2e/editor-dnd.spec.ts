import { expect, type Page, test } from "@playwright/test";
import { sectionNode, textNode } from "../helpers/site-docs.ts";
import {
  adminDraftPage,
  childItem,
  childLabels,
  type DraftPage,
  dndIdle,
  draftDoc,
  expectAnnounced,
  mouseDrag,
  openEditor,
  restoreAdminPassword,
  rootLabels,
  slugPart,
  treeItem,
} from "./editor-helpers.ts";
import { E2E_ADMIN } from "./env.ts";
import { login } from "./helpers.ts";

// T067 (quickstart 31 e a soltura do cenário 32; FR-043, FR-045), no Chromium e no Firefox:
// arrastar com o mouse para a coluna vazia da direita, para a da esquerda e para a coluna vazia de
// uma seção aninhada, e da paleta direto para uma coluna vazia. O bloco cai sempre na coluna sob
// o ponteiro; a zona vazia mostra "Solte um bloco aqui"; cada arrasto é um único passo de
// desfazer; depois da soltura, o foco fica no nó movido e o anúncio diz o tipo, o contêiner e a
// posição reais. Com `reducedMotion: "reduce"`, a soltura não anima (`document.getAnimations()`
// vazio).

test.describe.configure({ mode: "serial" });
// Tela larga e canvas na largura de tablet: a alça e as colunas cabem na área visível sem rolar o
// canvas na horizontal (o mouse não alcança o que está fora da janela).
test.use({ viewport: { width: 1920, height: 1080 } });

const BEM = "Texto “Bem-vindo”";
const DEST = "Seção “Destaques”";
const EXT = "Seção “Externa”";
const INT = "Seção “Interna”";
const EMPTY = "Solte um bloco aqui";

interface Ids {
  bem: string;
  destCol1: string;
  destCol2: string;
  intCol2: string;
}

/** Página própria de cada teste (e de cada navegador), com as colunas vazias do roteiro. */
async function draftFor(name: string): Promise<{ draft: DraftPage; title: string; ids: Ids }> {
  const bem = textNode("Bem-vindo");
  const dest = sectionNode([[], []], { label: "Destaques" });
  const inner = sectionNode([[textNode("Dentro")], []], { label: "Interna" });
  const outer = sectionNode([[inner], [textNode("Lado")]], { label: "Externa" });
  const ids: Ids = {
    bem: bem.id,
    destCol1: dest.children?.[0]?.id ?? "",
    destCol2: dest.children?.[1]?.id ?? "",
    intCol2: inner.children?.[1]?.id ?? "",
  };
  const title = `Arrastar ${name}`;
  const draft = await adminDraftPage("e2e", {
    title,
    slug: `arrastar-${slugPart(name)}`,
    doc: draftDoc([bem, dest, outer]),
  });
  return { draft, title, ids };
}

test.beforeAll(async () => {
  await restoreAdminPassword("e2e");
});

const tree = (page: Page) => page.getByRole("tree", { name: "Estrutura da página" });
const canvas = (page: Page) => page.locator("[data-canvas]");
const zone = (page: Page, parentId: string) => canvas(page).locator(`[data-slot-zone="${parentId}"]`);
/** Coluna `n` de uma seção na Estrutura (há várias "Coluna 2" na página). */
const column = (page: Page, section: string, n: number) =>
  childItem(treeItem(tree(page), section), `Coluna ${n}`);
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Ações do editor" });

/** Abre o editor da página com o canvas na largura de tablet (768 px). */
async function openForDrag(page: Page, id: number, title: string) {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await openEditor(page, id, title);
  await page.getByText("Tablet (768 px)", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Área de edição (Tablet, 768 px)" })).toBeVisible();
}

/** Seleciona o bloco no canvas (a barra com a alça aparece) e devolve a alça. */
async function grab(page: Page, id: string, label: string) {
  await canvas(page)
    .locator(`[data-node-frame="${id}"]`)
    .click({ position: { x: 8, y: 8 } });
  const handle = canvas(page).getByRole("button", { name: `Arrastar ${label}`, exact: true });
  await expect(handle).toBeVisible();
  return handle;
}

test("soltar nas colunas vazias (direita, esquerda e aninhada) e da paleta, com foco, anúncio e um passo de desfazer", async ({
  page,
}, info) => {
  const { draft, title, ids } = await draftFor(info.project.name);
  await openForDrag(page, draft.id, title);
  expect(await rootLabels(page)).toEqual([BEM, DEST, EXT]);
  for (const id of [ids.destCol1, ids.destCol2, ids.intCol2]) await expect(zone(page, id)).toHaveText(EMPTY);

  // 1) coluna vazia da direita
  await mouseDrag(page, await grab(page, ids.bem, BEM), zone(page, ids.destCol2));
  await expectAnnounced(page, "Texto movido para a coluna 2, posição 1 de 1.");
  await dndIdle(page);
  expect(await childLabels(await column(page, DEST, 2))).toEqual([BEM]);
  expect(await childLabels(await column(page, DEST, 1))).toEqual([]);
  await expect(canvas(page).locator(`[data-frame-select="${ids.bem}"]`)).toBeFocused();
  await expect(zone(page, ids.destCol1)).toHaveText(EMPTY);

  // um único passo de desfazer por arrasto: desfazer volta ao início e esvazia o histórico
  await toolbar(page).getByRole("button", { name: "Desfazer" }).click();
  expect(await rootLabels(page)).toEqual([BEM, DEST, EXT]);
  await expect(toolbar(page).getByRole("button", { name: "Desfazer" })).toBeDisabled();
  await toolbar(page).getByRole("button", { name: "Refazer" }).click();
  expect(await childLabels(await column(page, DEST, 2))).toEqual([BEM]);

  // 2) coluna vazia da esquerda (a vizinha da coluna de onde o bloco sai)
  await mouseDrag(page, await grab(page, ids.bem, BEM), zone(page, ids.destCol1));
  await expectAnnounced(page, "Texto movido para a coluna 1, posição 1 de 1.");
  await dndIdle(page);
  expect(await childLabels(await column(page, DEST, 1))).toEqual([BEM]);
  expect(await childLabels(await column(page, DEST, 2))).toEqual([]);
  await expect(canvas(page).locator(`[data-frame-select="${ids.bem}"]`)).toBeFocused();
  await expect(zone(page, ids.destCol2)).toHaveText(EMPTY);

  // 3) coluna vazia de uma seção aninhada (Externa › coluna 1 › Interna › coluna 2)
  await mouseDrag(page, await grab(page, ids.bem, BEM), zone(page, ids.intCol2));
  await expectAnnounced(page, "Texto movido para a coluna 2, posição 1 de 1.");
  await dndIdle(page);
  const inner = await childItem(await column(page, EXT, 1), INT);
  expect(await childLabels(await childItem(inner, "Coluna 2"))).toEqual([BEM]);
  expect(await childLabels(await childItem(inner, "Coluna 1"))).toEqual(["Texto “Dentro”"]);
  expect(await childLabels(await column(page, DEST, 1))).toEqual([]);
  await expect(canvas(page).locator(`[data-frame-select="${ids.bem}"]`)).toBeFocused();

  // 4) da paleta direto para uma coluna vazia: um `insert`, um passo de desfazer
  const before = await rootLabels(page);
  const paletteHandle = page.getByRole("button", { name: "Arrastar Texto", exact: true });
  await mouseDrag(page, paletteHandle, zone(page, ids.destCol2));
  await expectAnnounced(page, "Texto inserido na coluna 2, posição 1 de 1.");
  await dndIdle(page);
  const inserted = await childLabels(await column(page, DEST, 2));
  expect(inserted).toHaveLength(1);
  expect(inserted[0]).toMatch(/^Texto/);
  expect(await childLabels(await column(page, DEST, 1))).toEqual([]);
  await expect(zone(page, ids.destCol2).locator("[data-frame-select]").first()).toBeFocused();
  await toolbar(page).getByRole("button", { name: "Desfazer" }).click();
  await expect(zone(page, ids.destCol2)).toHaveText(EMPTY);
  expect(await rootLabels(page)).toEqual(before);
  expect(await childLabels(await childItem(inner, "Coluna 2"))).toEqual([BEM]);
});

/** Anota, por um segundo, o maior número de animações do documento (texto: sem tipos de DOM aqui). */
const SAMPLE_ANIMATIONS = `(() => {
  window.__maxAnimations = 0;
  window.__animations = new Promise((resolve) => {
    const end = performance.now() + 1000;
    const sample = () => {
      window.__maxAnimations = Math.max(window.__maxAnimations, document.getAnimations().length);
      if (performance.now() < end) requestAnimationFrame(sample);
      else resolve();
    };
    sample();
  });
})()`;

test.describe("com menos animação", () => {
  test.use({ reducedMotion: "reduce" });

  test("a soltura com o mouse não anima (document.getAnimations() vazio)", async ({ page }, info) => {
    const { draft, title, ids } = await draftFor(`${info.project.name}-reduzido`);
    await openForDrag(page, draft.id, title);
    expect(await page.evaluate<boolean>('matchMedia("(prefers-reduced-motion: reduce)").matches')).toBe(true);

    await mouseDrag(page, await grab(page, ids.bem, BEM), zone(page, ids.destCol2), {
      // a partir de agora, e por um segundo depois de soltar, anota o maior número de animações
      beforeDrop: async () => {
        await page.evaluate(SAMPLE_ANIMATIONS);
      },
    });
    const max = await page.evaluate<number>("window.__animations.then(() => window.__maxAnimations)");
    expect(max, "animações durante a soltura").toBe(0);
    await expectAnnounced(page, "Texto movido para a coluna 2, posição 1 de 1.");
    await dndIdle(page);
    expect(await childLabels(await column(page, DEST, 2))).toEqual([BEM]);
    await expect(canvas(page).locator(`[data-frame-select="${ids.bem}"]`)).toBeFocused();
  });
});
