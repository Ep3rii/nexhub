import { expect, type Page, type Response, test } from "@playwright/test";
import { sectionNode, textNode } from "../helpers/site-docs.ts";
import {
  adminDraftPage,
  type DraftPage,
  dndIdle,
  draftDoc,
  expectAnnounced,
  mouseDrag,
  openEditor,
  restoreAdminPassword,
  slugPart,
} from "./editor-helpers.ts";
import { E2E_ADMIN } from "./env.ts";
import { login } from "./helpers.ts";

// T065 e T095 (research R3, R28; quickstart 34): CSP do editor contra o servidor real, no
// Chromium e no Firefox, com o roteiro completo sobre o editor real: carga, arrasto com mouse e
// com teclado, cor livre, texto formatado, tabela, troca de largura, desfazer, salvar e publicar.
// O roteiro falha com qualquer `securitypolicyviolation` ou mensagem de CSP no console; no site
// publicado, nenhum elemento `[style]` e nenhum `<style>`. Os casos negativos (`<style>` por
// `innerHTML` e `setAttribute("style")`) continuam bloqueados no painel (no editor) e no site, e
// nenhum cabeçalho CSP tem `'unsafe-inline'`. A tela de teste do spike (T065) foi removida.

test.describe.configure({ mode: "serial" });
// Tela larga e canvas na largura de tablet durante os arrastos: a alça e as colunas ficam na área
// visível sem rolar o canvas na horizontal.
test.use({ viewport: { width: 1920, height: 1080 } });

type Violation = { directive: string; blocked: string; sample: string };

// Os trechos que rodam no navegador vão como texto: o tsconfig do servidor não traz os tipos de
// DOM (e incluí-los valeria para todo o código do servidor).

/** Coletor das violações, instalado antes de qualquer script da página. */
const COLLECTOR = `
  window.__cspViolations = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    window.__cspViolations.push({
      directive: e.effectiveDirective || e.violatedDirective,
      blocked: e.blockedURI,
      sample: e.sample,
    });
  });
`;

/** Violações vistas até aqui, depois de um ciclo para o evento (assíncrono) chegar. */
const READ_VIOLATIONS = "new Promise((r) => setTimeout(() => r(window.__cspViolations), 50))";

/** `<style>` presentes no documento: com nonce? com as regras do dnd-kit? */
const STYLE_ELEMENTS = `[...document.querySelectorAll("style")].map((s) => ({
  nonce: Boolean(s.nonce),
  dnd: (s.textContent ?? "").includes("data-dnd"),
}))`;

/** Provoca as duas injeções proibidas e devolve se o estilo pegou e as violações vistas. */
const PROVOKE = `(async () => {
  window.__cspViolations = [];
  const holder = document.createElement("div");
  holder.innerHTML = "<style>#nx-csp-probe-a{color:rgb(255,0,0)}</style><p id='nx-csp-probe-a'>a</p>";
  document.body.append(holder);
  const b = document.createElement("p");
  b.textContent = "b";
  b.setAttribute("style", "color: rgb(255, 0, 0)");
  document.body.append(b);
  await new Promise((r) => setTimeout(r, 100));
  const a = document.getElementById("nx-csp-probe-a");
  const result = {
    styleApplied: getComputedStyle(a).color === "rgb(255, 0, 0)",
    attrApplied: getComputedStyle(b).color === "rgb(255, 0, 0)",
    directives: window.__cspViolations.map((v) => v.directive).sort(),
  };
  holder.remove();
  b.remove();
  window.__cspViolations = [];
  return result;
})()`;

/** Registra as violações de CSP da página (antes de qualquer script dela) e as do console. */
async function watchCsp(page: Page) {
  await page.addInitScript({ content: COLLECTOR });
  const consoleCsp: string[] = [];
  page.on("console", (m) => {
    if (/content.security.policy/i.test(m.text())) consoleCsp.push(m.text());
  });
  const cspHeaders: Array<{ url: string; csp: string }> = [];
  page.on("response", async (r: Response) => {
    const csp = (await r.allHeaders())["content-security-policy"];
    if (csp) cspHeaders.push({ url: r.url(), csp });
  });
  return {
    consoleCsp,
    cspHeaders,
    /** Zero violações até aqui, pelo evento e pelo console. */
    async expectNone(step: string) {
      expect(await page.evaluate<Violation[]>(READ_VIOLATIONS), `violações de CSP (${step})`).toEqual([]);
      expect(consoleCsp, `mensagens de CSP no console (${step})`).toEqual([]);
    },
  };
}

/** Elementos com o atributo `style` e elementos `<style>` no DOM (o site publicado não tem nenhum). */
const INLINE_STYLES = `({
  attrs: [...document.querySelectorAll("[style]")].map((e) => e.tagName.toLowerCase() + "." + e.className),
  elements: document.querySelectorAll("style").length,
})`;

interface Ids {
  bem: string;
  col1: string;
  col2: string;
}

let draft: DraftPage;
let title = "";
let ids: Ids;

test.beforeAll(async () => {
  const info = test.info();
  // a senha do admin muda em outros specs: volta à da instalação de teste
  await restoreAdminPassword("e2e");
  const bem = textNode("Bem-vindo");
  const section = sectionNode([[textNode("Coluna um")], []], { label: "Destaques" });
  ids = { bem: bem.id, col1: section.children?.[0]?.id ?? "", col2: section.children?.[1]?.id ?? "" };
  title = `CSP ${info.project.name}`;
  draft = await adminDraftPage("e2e", {
    title,
    slug: `csp-${slugPart(info.project.name)}`,
    doc: draftDoc([bem, section]),
  });
});

const canvas = (page: Page) => page.locator("[data-canvas]");
const frame = (page: Page, id: string) => canvas(page).locator(`[data-node-frame="${id}"]`);
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Ações do editor" });
const props = (page: Page) => page.getByRole("complementary", { name: "Propriedades do bloco" });

/** Escolhe a largura do canvas pelo rótulo ("Tablet (768 px)"). */
async function canvasWidth(page: Page, label: string, region: string) {
  await page.getByText(label, { exact: true }).click();
  await expect(page.getByRole("region", { name: `Área de edição (${region})` })).toBeVisible();
}

test("editor real: carga, arrastos, cor livre, texto formatado, tabela, largura, desfazer, salvar e publicar sem violação de CSP", async ({
  page,
}) => {
  const csp = await watchCsp(page);
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);

  // carga do editor (chunk sob demanda com o dnd-kit e o ProseMirror)
  await openEditor(page, draft.id, title);
  await csp.expectNone("carga");

  // troca de largura: tablet para os arrastos (a mesma folha, outra consulta de contêiner)
  await canvasWidth(page, "Tablet (768 px)", "Tablet, 768 px");
  await csp.expectNone("troca de largura");

  // arrasto com mouse: o texto vai para a coluna 2, vazia
  await frame(page, ids.bem).click({ position: { x: 8, y: 8 } });
  const handle = canvas(page).getByRole("button", { name: "Arrastar Texto “Bem-vindo”", exact: true });
  let injected: Array<{ nonce: boolean; dnd: boolean }> = [];
  await mouseDrag(page, handle, canvas(page).locator(`[data-slot-zone="${ids.col2}"]`), {
    // durante o arrasto, o StyleInjector pôs as regras num <style> com o nonce desta resposta
    beforeDrop: async () => {
      injected = await page.evaluate<Array<{ nonce: boolean; dnd: boolean }>>(STYLE_ELEMENTS);
    },
  });
  expect(injected.filter((s) => s.dnd).length, "regras do dnd-kit injetadas no arrasto").toBeGreaterThan(0);
  expect(
    injected.filter((s) => s.dnd && !s.nonce),
    "<style> do dnd-kit sem nonce",
  ).toEqual([]);
  await expectAnnounced(page, "Texto movido para a coluna 2, posição 1 de 1.");
  await dndIdle(page);
  await csp.expectNone("arrasto com mouse");

  // arrasto com teclado no canvas: pegar com Espaço, Shift+← (50 px por passo) até a coluna 1
  // virar o alvo, soltar com Espaço
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  const col1Target = page.locator(
    `[data-slot-zone="${ids.col1}"].outline-dashed, [data-slot-zone="${ids.col1}"] .outline-dashed`,
  );
  for (let i = 0; i < 20 && (await col1Target.count()) === 0; i++) {
    await page.keyboard.press("Shift+ArrowLeft");
    // o teclado anda por geometria: espera o reposicionamento antes de medir de novo
    await page.waitForTimeout(150);
  }
  await expect(col1Target.first()).toBeAttached();
  await page.keyboard.press("Space");
  await expect(page.locator("[data-editor-announcer]")).toHaveText(
    /^Texto movido para a coluna 1, posição [12] de 2\.\s?$/,
  );
  await dndIdle(page);
  await csp.expectNone("arrasto com teclado");

  // cor livre no texto (aparência): a cor chega ao canvas pela folha gerada, com nonce
  await frame(page, ids.bem).click({ position: { x: 8, y: 8 } });
  await props(page).getByRole("tab", { name: "Aparência" }).click();
  const textColor = props(page).getByRole("group", { name: "Cor do texto" });
  await textColor.getByRole("radio", { name: "Cor personalizada" }).check();
  await textColor.getByRole("textbox", { name: "Código da cor (#RRGGBB)" }).fill("#1b1d5c");
  await expect(frame(page, ids.bem).locator("p").first()).toHaveCSS("color", "rgb(27, 29, 92)");
  await csp.expectNone("cor livre");

  // texto formatado (ProseMirror, CSS servido por 'self'): negrito pelo atalho e itálico pela barra
  await props(page).getByRole("tab", { name: "Conteúdo" }).click();
  const field = props(page).getByRole("textbox", { name: "Texto" });
  await expect(field).toHaveAttribute("aria-multiline", "true");
  await expect(props(page).locator(".ProseMirror")).toHaveCSS("white-space", /pre-wrap|break-spaces/);
  await field.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" e ");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type("negrito");
  await page.keyboard.press("ControlOrMeta+b");
  await props(page).getByRole("button", { name: "Itálico" }).click();
  await page.keyboard.type(" itálico");
  await expect(field.locator("strong")).toHaveText("negrito");
  // o campo grava no documento ao perder o foco (um passo de desfazer por edição)
  await page.keyboard.press("Tab");
  await expect(frame(page, ids.bem).locator("strong")).toHaveText("negrito");
  await expect(frame(page, ids.bem).locator("em")).toHaveText(" itálico");
  await csp.expectNone("texto formatado");

  // tabela: inserida pela paleta depois do texto selecionado e preenchida no painel
  await page.locator('[data-palette-item="Table"] button').first().click();
  await expect(page.locator("[data-editor-announcer]")).toHaveText(/^Tabela inserida/);
  const table = props(page).getByRole("group", { name: "Tabela" });
  await table.getByRole("textbox", { name: "Legenda da tabela" }).fill("Ramais");
  await table.getByRole("button", { name: "Adicionar linha" }).click();
  for (const cell of await table.getByRole("textbox").all()) {
    if ((await cell.inputValue()) === "") await cell.fill("Recepção");
  }
  await expect(canvas(page).locator("table caption")).toHaveText("Ramais");
  await csp.expectNone("tabela");

  // troca de largura: celular e computador
  await canvasWidth(page, "Celular (390 px)", "Celular, 390 px");
  await canvasWidth(page, "Computador (1280 px)", "Computador, 1280 px");
  await csp.expectNone("troca de largura");

  // desfazer (a última alteração da tabela) e refazer
  await toolbar(page).getByRole("button", { name: "Desfazer" }).click();
  await expectAnnounced(page, "Alteração desfeita.");
  await toolbar(page).getByRole("button", { name: "Refazer" }).click();
  await expectAnnounced(page, "Alteração refeita.");
  await csp.expectNone("desfazer");

  // salvar, pré-visualizar e publicar o que foi visto
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === "PUT" && new URL(r.url()).pathname === `/api/v1/site/pages/${draft.id}/draft`,
  );
  await toolbar(page).getByRole("button", { name: "Salvar" }).click();
  expect((await saved).status()).toBe(200);
  await csp.expectNone("salvar");
  const previewed = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/site/preview",
  );
  await toolbar(page).getByRole("button", { name: "Pré-visualizar" }).click();
  expect((await previewed).status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: `Pré-visualizar: ${title}` })).toBeVisible();
  // navegação dentro da aplicação: volta direto para a tela da página (o `draftRev` visto fica na memória da aba)
  await page.getByRole("link", { name: "Voltar para a página" }).click();
  await page.getByRole("button", { name: "Publicar", exact: true }).click();
  await expect(
    page.getByText(new RegExp(`Página "${title}" publicada \\(versão \\d+\\)`)).first(),
  ).toBeVisible();
  await csp.expectNone("publicar");

  // no site: o conteúdo publicado, sem nenhum estilo inline no DOM
  await page.goto(`/#/p/${draft.slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("strong", { hasText: "negrito" })).toBeVisible();
  await expect(page.locator("table caption")).toHaveText("Ramais");
  expect(await page.evaluate(INLINE_STYLES), "estilos inline no site").toEqual({ attrs: [], elements: 0 });
  await csp.expectNone("site");

  // nenhuma resposta tem CSP com 'unsafe-inline'; o documento HTML tem style-src só com nonce
  expect(csp.cspHeaders.length).toBeGreaterThan(0);
  expect(csp.cspHeaders.filter((h) => h.csp.includes("unsafe-inline"))).toEqual([]);
  const doc = csp.cspHeaders.find((h) => new URL(h.url).pathname === "/");
  expect(doc?.csp).toMatch(/style-src 'self' 'nonce-[^']+'(;|$)/);
});

type Provoked = { styleApplied: boolean; attrApplied: boolean; directives: string[] };
const provokeInlineStyles = (page: Page) => page.evaluate<Provoked>(PROVOKE);

test("casos negativos: <style> por innerHTML e setAttribute('style') bloqueados no editor e no site", async ({
  page,
}) => {
  await watchCsp(page);
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await openEditor(page, draft.id, title);
  const panel = await provokeInlineStyles(page);
  expect(panel.styleApplied, "<style> por innerHTML aplicado no painel").toBe(false);
  expect(panel.attrApplied, "setAttribute('style') aplicado no painel").toBe(false);
  expect(panel.directives).toEqual(["style-src-attr", "style-src-elem"]);

  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const site = await provokeInlineStyles(page);
  expect(site.styleApplied, "<style> por innerHTML aplicado no site").toBe(false);
  expect(site.attrApplied, "setAttribute('style') aplicado no site").toBe(false);
  expect(site.directives).toEqual(["style-src-attr", "style-src-elem"]);
});
