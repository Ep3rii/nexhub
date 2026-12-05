import { expect, type Page, type Response, test } from "@playwright/test";
import { E2E_ADMIN } from "./env.ts";
import { runSetup, submitLogin } from "./helpers.ts";

// T065 (research R3, R28; quickstart 34): spike de CSP do editor contra o servidor real, no
// Chromium e no Firefox. A tela de teste `#/admin/site/sonda-csp` monta o `DndRoot` mínimo (nonce
// de `cspNonce()` no `StyleInjector`) e o campo ProseMirror mínimo. O roteiro falha com qualquer
// `securitypolicyviolation` ou mensagem de CSP no console na carga, no arrasto com mouse e com
// teclado e na digitação com formatação; os casos negativos (`<style>` por `innerHTML` e
// `setAttribute("style")`) continuam bloqueados no painel e no site; nenhum cabeçalho CSP tem
// `'unsafe-inline'`. T095 amplia o roteiro sobre o editor real e remove a tela de teste.

test.describe.configure({ mode: "serial" });

const ADMIN_PASSWORD = "pitanga-no-alpendre-64";
const PROBE = "/#/admin/site/sonda-csp";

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

/** Entra como administrador; na primeira vez de cada projeto, troca a senha temporária. */
let password = "";
async function enterPanel(page: Page) {
  await page.goto("/#/admin");
  await submitLogin(page, E2E_ADMIN.username, password);
  const current = page.getByRole("textbox", { name: "Senha atual" });
  const home = page.getByRole("heading", { level: 1, name: /^Olá,/ });
  await expect(current.or(home)).toBeVisible();
  if (await current.isVisible()) {
    await current.fill(password);
    await page.getByRole("textbox", { name: "Nova senha" }).fill(ADMIN_PASSWORD);
    await page.getByRole("textbox", { name: "Confirmação" }).fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Salvar nova senha" }).click();
    password = ADMIN_PASSWORD;
    await expect(home).toBeVisible();
  }
}

test.beforeAll(() => {
  // a senha do admin muda em outros specs: cada projeto parte de uma senha temporária própria
  const reset = runSetup("e2e", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  password = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";
  expect(password, reset.output).not.toBe("");
});

const order = (page: Page) => page.getByTestId("ordem");

/**
 * Espera o fim da animação de soltura: até lá a operação não está ociosa e o dnd-kit ignora um
 * novo início (pelo teclado, por exemplo). Os atributos são os do plugin `Feedback`.
 */
const dndIdle = (page: Page) =>
  expect(page.locator("[data-dnd-dragging], [data-dnd-dropping], [data-dnd-placeholder]")).toHaveCount(0);

test("sonda do editor: carga, arrasto com mouse e teclado e texto formatado sem violação de CSP", async ({
  page,
}) => {
  const csp = await watchCsp(page);
  await enterPanel(page);

  // carga da tela com o DndRoot e o ProseMirror (chunk sob demanda, CSS do ProseMirror por 'self')
  await page.goto(PROBE);
  await expect(page.getByRole("heading", { level: 1, name: "Sonda de CSP do editor" })).toBeVisible();
  await expect(order(page)).toHaveText("Ordem: Bloco A, Bloco B, Bloco C");
  await expect(page.locator(".ProseMirror")).toHaveCSS("white-space", /pre-wrap|break-spaces/);
  await csp.expectNone("carga");

  // arrasto com mouse: Bloco A para depois do Bloco C
  const handleA = page.getByRole("button", { name: "Mover Bloco A" });
  const boxA = await handleA.boundingBox();
  const boxC = await page.getByTestId("bloco-c").boundingBox();
  if (!boxA || !boxC) throw new Error("sonda sem caixas para arrastar");
  await page.mouse.move(boxA.x + boxA.width / 2, boxA.y + boxA.height / 2);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(
      boxA.x + boxA.width / 2,
      boxA.y + boxA.height / 2 + ((boxC.y + boxC.height - boxA.y) * i) / steps,
    );
  }
  // durante o arrasto, o StyleInjector pôs as regras num <style> com o nonce desta resposta
  const injected = await page.evaluate<Array<{ nonce: boolean; dnd: boolean }>>(STYLE_ELEMENTS);
  expect(injected.filter((s) => s.dnd).length, "regras do dnd-kit injetadas no arrasto").toBeGreaterThan(0);
  expect(
    injected.filter((s) => s.dnd && !s.nonce),
    "<style> do dnd-kit sem nonce",
  ).toEqual([]);
  await page.mouse.up();
  await expect(order(page)).toHaveText("Ordem: Bloco B, Bloco C, Bloco A");
  await dndIdle(page);
  await csp.expectNone("arrasto com mouse");

  // arrasto com teclado: Bloco B (agora o primeiro) desce uma posição
  const handleB = page.getByRole("button", { name: "Mover Bloco B" });
  await handleB.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Mover Bloco B" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowDown");
  // o teclado anda por geometria: espera a animação do reposicionamento antes de soltar
  await page.waitForTimeout(400);
  await page.keyboard.press("Space");
  await expect(order(page)).toHaveText("Ordem: Bloco C, Bloco B, Bloco A");
  await dndIdle(page);
  await csp.expectNone("arrasto com teclado");

  // texto formatado: digitar, negrito por Ctrl+B e itálico pela barra
  const field = page.getByRole("textbox", { name: "Texto de teste" });
  await expect(field).toHaveAttribute("aria-multiline", "true");
  await field.click();
  await page.keyboard.type("Olá ");
  await page.keyboard.press("ControlOrMeta+b");
  await expect(page.getByRole("button", { name: "Negrito" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.type("negrito");
  await page.keyboard.press("ControlOrMeta+b");
  await page.getByRole("button", { name: "Itálico" }).click();
  await page.keyboard.type(" e itálico");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Segundo parágrafo");
  await expect(field.locator("strong")).toHaveText("negrito");
  await expect(field.locator("em")).toHaveText(" e itálico");
  await expect(field.locator("p")).toHaveCount(2);
  await expect(page.getByTestId("marcas")).toHaveText("Trechos em negrito: 1");
  // desfazer dentro do campo (histórico do ProseMirror)
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).not.toContainText("Segundo parágrafo");
  await csp.expectNone("texto formatado");

  // nenhuma resposta tem CSP com 'unsafe-inline'; o documento HTML tem style-src só com nonce
  expect(csp.cspHeaders.length).toBeGreaterThan(0);
  expect(csp.cspHeaders.filter((h) => h.csp.includes("unsafe-inline"))).toEqual([]);
  const doc = csp.cspHeaders.find((h) => new URL(h.url).pathname === "/");
  expect(doc?.csp).toMatch(/style-src 'self' 'nonce-[^']+'(;|$)/);
});

type Provoked = { styleApplied: boolean; attrApplied: boolean; directives: string[] };
const provokeInlineStyles = (page: Page) => page.evaluate<Provoked>(PROVOKE);

test("casos negativos: <style> por innerHTML e setAttribute('style') bloqueados no painel e no site", async ({
  page,
}) => {
  await watchCsp(page);
  await enterPanel(page);
  await page.goto(PROBE);
  await expect(page.getByRole("heading", { level: 1, name: "Sonda de CSP do editor" })).toBeVisible();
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
