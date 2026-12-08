import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import type { DocNode } from "@nexhub/shared/site/doc";
import { nodeRegistry } from "@nexhub/shared/site/nodes/index";
import { unresolveDoc } from "@nexhub/shared/site/unresolve";
import { type Browser, type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import {
  buttonNode,
  imageNode,
  pageDoc,
  pageLink,
  sectionNode,
  textNode,
  typesOf,
} from "../helpers/site-docs.ts";
import { E2E_ADMIN } from "./env.ts";
import {
  type ApiSession,
  api,
  apiLogin,
  E2E_ACCOUNTS,
  ensureArea,
  login,
  publishPage,
  runSetup,
  seedAccounts,
  uploadImage,
  withApi,
  withDb,
} from "./helpers.ts";

// T066 (quickstart 2, 3, 4, 5, 6, 21, 22, 23 e 27): páginas do site de ponta a ponta, contra o
// servidor real instalado pelo setup.mjs. Os dados (perfis, contas, páginas de apoio) vêm dos
// ajudantes de T045; os roteiros que a pessoa faz no painel passam pela tela, e as recusas que
// só a API mostra (códigos e cabeçalhos) são conferidas pela API com a sessão do painel.
// No cenário 21, a referência conferida aqui é a de outra página (botão); as do menu e do rodapé
// dependem das rotas dos globais (US3) e ficam no e2e do menu e do layout (T113).

test.describe.configure({ mode: "serial" });

/** Senha do administrador neste spec (a senha muda em outros specs: parte de uma temporária). */
const ADMIN_PASSWORD = "maracuja-na-varanda-58";
const SITE = "Nexhub E2E";
/** Texto do rodapé da semente (migração 002 do `site`). */
const SEED_FOOTER_TEXT = "Portal interno institucional.";
const IMAGES = join(import.meta.dirname, "..", "fixtures", "images");
const fixture = (name: string) => readFileSync(join(IMAGES, name));

const { editor, author, editorComunicacao } = E2E_ACCOUNTS;

/** Área da página da autora no cenário 5 (o "Editor Comunicação" não a alcança). */
const AREA_RH = "Recursos Humanos";

// ------------------------------------------------------------------ apoio

/** Sessão do administrador pela API (senha própria deste spec). */
const withAdmin = <T>(fn: (s: ApiSession) => Promise<T>) =>
  withApi("e2e", E2E_ADMIN.username, ADMIN_PASSWORD, fn);
const asEditor = <T>(fn: (s: ApiSession) => Promise<T>) =>
  withApi("e2e", editor.username, editor.password, fn);

interface Raw {
  status: number;
  // biome-ignore lint/suspicious/noExplicitAny: corpo de erro ou de sucesso, conferido campo a campo
  body: any;
  headers: Record<string, string>;
}

/** Chamada à API sem lançar erro: devolve o status, o corpo e os cabeçalhos (recusas esperadas). */
async function call(
  s: ApiSession,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  raw?: Buffer,
): Promise<Raw> {
  const headers: Record<string, string> = {};
  if (method !== "GET") headers["X-CSRF-Token"] = s.csrfToken;
  if (raw) headers["Content-Type"] = "application/octet-stream";
  const res = await s.request.fetch(`/api/v1${path}`, {
    method,
    headers,
    ...(raw ? { data: raw } : body === undefined ? {} : { data: body }),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status(), body: parsed, headers: res.headers() };
}

interface PageDetail {
  id: number;
  slug: string;
  version: number;
  isHome: boolean;
  draft: { title: string; rev: number; loginOnly: boolean };
  live: { number: number; rev: number } | null;
  review: { state: "none" | "pending" | "returned"; comment?: string };
  warnings: Array<{ path: string; kind: string }>;
}

const getPage = (s: ApiSession, id: number) => api<PageDetail>(s, "GET", `/site/pages/${id}`);

/** Id da página pelo endereço (lista do painel). */
async function pageIdBySlug(s: ApiSession, slug: string): Promise<number> {
  const { items } = await api<{ items: Array<{ id: number; slug: string }> }>(
    s,
    "GET",
    `/site/pages?q=${encodeURIComponent(slug)}&pageSize=100`,
  );
  const found = items.find((p) => p.slug === slug);
  if (!found) throw new Error(`página "${slug}" não encontrada`);
  return found.id;
}

/** Eventos de auditoria de uma ação sobre a página (o alvo é o id da página). */
function auditCount(action: string, pageId: number): number {
  const row = withDb("e2e", (db) =>
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM audit_events WHERE action = ? AND item_id = ? AND outcome = 'success'",
      )
      .get(action, String(pageId)),
  ) as { n: number };
  return row.n;
}

/** Aba anônima: um contexto novo, sem cookies, no site público. */
async function anonymousTab(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ locale: "pt-BR" });
  return { ctx, page: await ctx.newPage() };
}

/** Notificação (toast) visível, pelo texto. */
const toast = (page: Page, text: string | RegExp) =>
  page
    .getByRole("region", { name: /^Notificações/ })
    .getByText(text)
    .first();

const notFound = (page: Page) => page.getByRole("heading", { level: 1, name: "Página não encontrada" });

/** Abre o resumo da página no painel pela lista "Páginas". */
async function openPageScreen(page: Page, title: string) {
  await page.goto("/#/admin/site/paginas");
  await page.getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
}

/** Pré-visualiza pela tela da página e volta a ela, pronta para publicar. */
async function previewFromPageScreen(page: Page, title: string) {
  await page.getByRole("button", { name: "Pré-visualizar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Pré-visualizar: ${title}` })).toBeVisible();
  // a prévia guarda o `draftRev` só depois que o servidor resolveu o documento
  await expect(page.getByRole("status").filter({ hasText: "Carregando" })).toHaveCount(0);
  await page.getByRole("link", { name: "Voltar para a página" }).click();
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
}

/** "Publicar" na tela da página e espera o aviso de sucesso. */
async function publishFromPageScreen(page: Page, title: string) {
  const done = page.waitForResponse((r) =>
    /\/api\/v1\/site\/pages\/\d+\/publish$/.test(new URL(r.url()).pathname),
  );
  await page.getByRole("button", { name: "Publicar", exact: true }).click();
  expect((await done).status()).toBe(200);
  await expect(toast(page, new RegExp(`Página "${title}" publicada`))).toBeVisible();
}

// ------------------------------------------------------------------ preparação

test.beforeAll(async () => {
  // a senha do admin muda em outros specs: este parte de uma senha temporária própria
  const reset = runSetup("e2e", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";
  expect(temporary, reset.output).not.toBe("");
  const s = await apiLogin("e2e", E2E_ADMIN.username, temporary);
  try {
    await api(s, "POST", "/auth/password", { currentPassword: temporary, newPassword: ADMIN_PASSWORD });
  } finally {
    await s.request.dispose();
  }
  await withAdmin(async (admin) => {
    await seedAccounts(admin);
    await ensureArea(admin, AREA_RH);
  });
});

// ------------------------------------------------------------------ cenário 2

const SERVICOS = { title: "Serviços", slug: "servicos" };
const SERVICOS_TEXT = "Atendimento ao público de segunda a sexta.";
const SERVICOS_ALT = "Fachada do prédio do atendimento";
const SERVICOS_BUTTON = "Abrir protocolo";
const SERVICOS_HREF = "https://protocolo.exemplo.org";

/** Arrasta com o mouse, em passos (o dnd-kit só começa a arrastar depois de alguns pixels). */
async function dragTo(page: Page, from: Locator, to: Locator) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error("sem caixas para arrastar");
  const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const end = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const steps = 15;
  for (let i = 1; i <= steps; i++)
    await page.mouse.move(
      start.x + ((end.x - start.x) * i) / steps,
      start.y + ((end.y - start.y) * i) / steps,
    );
  await page.mouse.up();
  await expect(page.locator("[data-dnd-dragging], [data-dnd-dropping], [data-dnd-placeholder]")).toHaveCount(
    0,
  );
}

test("cenário 2: o Editor monta e publica a página; o site só a mostra depois de publicar", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await login(page, editor.username, editor.password);

  // Site → Páginas → Nova página: o endereço é sugerido a partir do título
  await page
    .getByRole("navigation", { name: "Menu do painel" })
    .getByRole("link", { name: "Páginas" })
    .click();
  await page.getByRole("button", { name: "Nova página" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Nova página" })).toBeVisible();
  await page.getByRole("textbox", { name: "Título", exact: true }).fill(SERVICOS.title);
  await expect(page.getByRole("textbox", { name: "Endereço", exact: true })).toHaveValue(SERVICOS.slug);
  await expect(page.getByText("Endereço disponível.")).toBeVisible();
  await page.getByRole("button", { name: "Criar página" }).click();
  await expect(page.getByRole("heading", { level: 1, name: SERVICOS.title, exact: true })).toBeVisible();
  await expect(page.getByText("Rascunho", { exact: true })).toBeVisible();

  // aba anônima antes de publicar: a página não existe para o público
  const anon = await anonymousTab(browser);
  try {
    await anon.page.goto(`/#/p/${SERVICOS.slug}`);
    await expect(notFound(anon.page)).toBeVisible();

    // construtor: Seção de duas colunas, Texto na 1, Imagem e Botão na 2
    await page.getByRole("link", { name: "Editar no construtor" }).click();
    await expect(page.getByRole("heading", { level: 1, name: `Editar: ${SERVICOS.title}` })).toBeVisible();
    const palette = page.getByRole("region", { name: "Blocos" });
    const structure = page.getByRole("tree", { name: "Estrutura da página" });
    const props = page.getByRole("complementary", { name: "Propriedades do bloco" });
    await palette.getByRole("button", { name: /^Seção/ }).click();
    await props
      .getByRole("combobox", { name: "Colunas", exact: true })
      .selectOption({ label: "Duas colunas iguais" });
    await expect(structure.getByRole("treeitem", { name: "Coluna 2" })).toBeVisible();

    // Texto arrastado da paleta para a coluna 1, vazia
    const canvas = page.getByRole("region", { name: /^Área de edição/ });
    await dragTo(
      page,
      palette.getByRole("button", { name: "Arrastar Texto" }),
      canvas.getByText("Solte um bloco aqui").first(),
    );
    await expect(structure.getByRole("treeitem", { name: /^Texto/ })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: /coluna 1/ })).toBeVisible();
    await props.getByRole("textbox", { name: "Texto", exact: true }).click();
    await page.keyboard.type(SERVICOS_TEXT);

    // Imagem (enviada pela tela, com texto alternativo) e Botão na coluna 2
    await structure.getByRole("treeitem", { name: "Coluna 2" }).click();
    await palette.getByRole("button", { name: /^Imagem/ }).click();
    await props.locator('input[type="file"]').setInputFiles(join(IMAGES, "transparente.webp"));
    await expect(props.getByRole("img", { name: /^Imagem escolhida/ })).toBeVisible();
    await props.getByRole("textbox", { name: "Texto alternativo", exact: true }).fill(SERVICOS_ALT);
    await palette.getByRole("button", { name: /^Botão/ }).click();
    await props.getByRole("textbox", { name: "Rótulo do botão" }).fill(SERVICOS_BUTTON);
    await props.getByRole("combobox", { name: "Tipo de destino" }).selectOption({ label: "Endereço da web" });
    await props.getByRole("textbox", { name: "Endereço", exact: true }).fill(SERVICOS_HREF);
    await props.getByRole("textbox", { name: "Endereço", exact: true }).blur();
    await expect(canvas.getByRole("link", { name: `${SERVICOS_BUTTON} (abre em nova aba)` })).toHaveAttribute(
      "href",
      SERVICOS_HREF,
    );

    // Pré-visualizar salva o rascunho e abre a prévia; nada vai ao público ainda
    await page.getByRole("button", { name: "Pré-visualizar" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: `Pré-visualizar: ${SERVICOS.title}` }),
    ).toBeVisible();
    const preview = page.locator("main");
    await expect(preview.getByText(SERVICOS_TEXT)).toBeVisible();
    await expect(preview.getByRole("img", { name: SERVICOS_ALT })).toBeVisible();
    await expect(preview.getByRole("link", { name: `${SERVICOS_BUTTON} (abre em nova aba)` })).toBeVisible();
    await anon.page.reload();
    await expect(notFound(anon.page)).toBeVisible();

    // volta à página e publica exatamente o que pré-visualizou
    await page.getByRole("link", { name: "Voltar para a página" }).click();
    await expect(page.getByRole("heading", { level: 1, name: SERVICOS.title, exact: true })).toBeVisible();
    await publishFromPageScreen(page, SERVICOS.title);
    await expect(page.getByText("Publicada", { exact: true })).toBeVisible();

    // a aba anônima, recarregada, mostra o conteúdo idêntico à prévia
    await anon.page.reload();
    const main = anon.page.getByRole("main");
    await expect(main.getByText(SERVICOS_TEXT)).toBeVisible();
    await expect(main.getByRole("img", { name: SERVICOS_ALT })).toBeVisible();
    const button = main.getByRole("link", { name: `${SERVICOS_BUTTON} (abre em nova aba)` });
    await expect(button).toHaveAttribute("href", SERVICOS_HREF);
    await expect(button).toHaveAttribute("target", "_blank");
    await expect(anon.page).toHaveTitle(`${SERVICOS.title} — ${SITE}`);
  } finally {
    await anon.ctx.close();
  }
});

// ------------------------------------------------------------------ cenários 3 e 4

/** Contexto com o relógio do Playwright: o salvamento automático (30 s) roda sem esperar. */
async function clockTab(browser: Browser, account: { username: string; password: string }) {
  const ctx = await browser.newContext({ locale: "pt-BR" });
  await ctx.clock.install();
  const page = await ctx.newPage();
  await login(page, account.username, account.password);
  return { ctx, page };
}

/** No editor aberto, troca o conteúdo do primeiro Texto. */
async function editFirstText(page: Page, text: string) {
  const tree = page.getByRole("tree", { name: "Estrutura da página" });
  await tree
    .getByRole("treeitem", { name: /^Texto/ })
    .first()
    .click();
  const box = page
    .getByRole("complementary", { name: "Propriedades do bloco" })
    .getByRole("textbox", { name: "Texto", exact: true });
  await box.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(text);
  // o campo de texto formatado entrega a edição ao modelo ao sair dele (um passo de desfazer)
  await box.blur();
  await expect(page.getByRole("status").filter({ hasText: "Alterações não salvas" })).toBeVisible();
}

/** Avança o relógio até o salvamento automático e espera o indicador "Salvo às hh:mm". */
async function waitAutosave(page: Page) {
  const saved = page.waitForResponse(
    (r) => r.request().method() === "PUT" && /\/site\/pages\/\d+\/draft$/.test(new URL(r.url()).pathname),
  );
  await page.clock.fastForward(31_000);
  const res = await saved;
  expect(res.status()).toBe(200);
  expect(res.request().postDataJSON()).toMatchObject({ autosave: true });
  await expect(page.getByRole("status").filter({ hasText: /^Salvo às \d{2}:\d{2}$/ })).toBeVisible();
}

const SERVICOS_TEXT_3 = "Atendimento ao público também aos sábados.";
const SERVICOS_TEXT_4 = "Atendimento ao público com hora marcada.";

test("cenário 3: o rascunho salvo automaticamente não muda o site", async ({ browser }) => {
  const id = await asEditor((s) => pageIdBySlug(s, SERVICOS.slug));
  const tab = await clockTab(browser, editor);
  const anon = await anonymousTab(browser);
  try {
    await tab.page.goto(`/#/admin/site/paginas/${id}/editar`);
    await expect(
      tab.page.getByRole("heading", { level: 1, name: `Editar: ${SERVICOS.title}` }),
    ).toBeVisible();
    await editFirstText(tab.page, SERVICOS_TEXT_3);
    await waitAutosave(tab.page);

    // o site continua com a versão publicada
    await anon.page.goto(`/#/p/${SERVICOS.slug}`);
    await expect(anon.page.getByRole("main").getByText(SERVICOS_TEXT)).toBeVisible();
    await expect(anon.page.getByRole("main").getByText(SERVICOS_TEXT_3)).toHaveCount(0);

    // o painel mostra que há alterações não publicadas
    await tab.page.getByRole("link", { name: "Voltar para a página" }).click();
    await expect(tab.page.getByText("Com alterações não publicadas", { exact: true })).toBeVisible();
  } finally {
    await anon.ctx.close();
    await tab.ctx.close();
  }
});

test("cenário 4: publicar o que foi pré-visualizado; o rascunho mudado em outra aba dá rev_mismatch", async ({
  page,
  browser,
}) => {
  const id = await asEditor((s) => pageIdBySlug(s, SERVICOS.slug));
  // aba A: pré-visualiza o rascunho atual (texto do cenário 3)
  await login(page, editor.username, editor.password);
  await page.goto(`/#/admin/site/paginas/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: SERVICOS.title, exact: true })).toBeVisible();
  await previewFromPageScreen(page, SERVICOS.title);

  // aba B: muda o texto e espera o salvamento automático
  const tabB = await clockTab(browser, editor);
  try {
    await tabB.page.goto(`/#/admin/site/paginas/${id}/editar`);
    await editFirstText(tabB.page, SERVICOS_TEXT_4);
    await waitAutosave(tabB.page);
  } finally {
    await tabB.ctx.close();
  }

  // aba A: publicar o que viu é recusado (o `draftRev` é conferido antes do `version`)
  const refused = page.waitForResponse((r) => /\/site\/pages\/\d+\/publish$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Publicar", exact: true }).click();
  const res = await refused;
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toMatchObject({ code: "conflict", reason: "rev_mismatch" });
  await expect(page.getByText("O rascunho mudou desde a pré-visualização")).toBeVisible();

  // pré-visualiza de novo e publica o rascunho atual
  await previewFromPageScreen(page, SERVICOS.title);
  await publishFromPageScreen(page, SERVICOS.title);
  const anon = await anonymousTab(browser);
  try {
    await anon.page.goto(`/#/p/${SERVICOS.slug}`);
    await expect(anon.page.getByRole("main").getByText(SERVICOS_TEXT_4)).toBeVisible();
  } finally {
    await anon.ctx.close();
  }
});

// ------------------------------------------------------------------ cenário 6

test("cenário 6: endereço repetido, reservado, sugerido e fixo depois de publicar", async ({ page }) => {
  // pela tela: a sugestão e a conferência enquanto digita
  await login(page, editor.username, editor.password);
  await page.goto("/#/admin/site/paginas/nova");
  const title = page.getByRole("textbox", { name: "Título", exact: true });
  const slug = page.getByRole("textbox", { name: "Endereço", exact: true });
  await title.fill(SERVICOS.title);
  await expect(slug).toHaveValue(SERVICOS.slug);
  await expect(page.getByText("Este endereço já é usado por outra página.")).toBeVisible();
  await title.fill("Serviços Gerais");
  await expect(slug).toHaveValue("servicos-gerais");
  await expect(page.getByText("Endereço disponível.")).toBeVisible();
  for (const reserved of ["admin", "home", "site-css"]) {
    await slug.fill(reserved);
    await expect(page.getByText("Este endereço é reservado pelo sistema. Escolha outro.")).toBeVisible();
  }
  await page.getByRole("button", { name: "Criar página" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Nova página" })).toBeVisible();

  // pela API: as mesmas recusas no servidor
  await asEditor(async (s) => {
    const taken = await call(s, "POST", "/site/pages", { title: "Outra", slug: SERVICOS.slug });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatchObject({ code: "conflict", reason: "slug_taken" });
    for (const reserved of ["admin", "home", "site-css"]) {
      const r = await call(s, "POST", "/site/pages", { title: "Reservada", slug: reserved });
      expect(r.status, reserved).toBe(400);
      expect(r.body.error, reserved).toMatchObject({ reason: "slug_reserved" });
      const available = await api<{ available: boolean; reason?: string }>(
        s,
        "GET",
        `/site/slug-available?slug=${reserved}`,
      );
      expect(available).toEqual({ available: false, reason: "slug_reserved" });
    }
    expect(await api(s, "GET", "/site/slug-available?slug=servicos-gerais")).toEqual({ available: true });

    // depois da primeira publicação, o endereço não muda
    const id = await pageIdBySlug(s, SERVICOS.slug);
    const current = await getPage(s, id);
    const locked = await call(s, "PUT", `/site/pages/${id}/draft`, {
      title: SERVICOS.title,
      slug: "servicos-novos",
      loginOnly: false,
      doc: pageDoc(),
      version: current.version,
    });
    expect(locked.status).toBe(409);
    expect(locked.body.error).toMatchObject({ code: "conflict", reason: "slug_locked" });
    expect((await getPage(s, id)).slug).toBe(SERVICOS.slug);
  });
});

// ------------------------------------------------------------------ cenários 5 e 27 (restauração)

const COMUNICADO = { title: "Comunicado do RH", slug: "comunicado-do-rh" };
const COMUNICADO_V1 = "Recadastramento até o fim do mês.";
const COMUNICADO_V2 = "Recadastramento prorrogado para o mês que vem.";
const RETURN_COMMENT = "Inclua o prazo do recadastramento no texto.";

/** No editor: Seção de uma coluna com um Texto, e "Salvar". */
async function buildTextPage(page: Page, text: string) {
  const palette = page.getByRole("region", { name: "Blocos" });
  const structure = page.getByRole("tree", { name: "Estrutura da página" });
  await palette.getByRole("button", { name: /^Seção/ }).click();
  await structure.getByRole("treeitem", { name: "Coluna 1" }).click();
  await palette.getByRole("button", { name: /^Texto/ }).click();
  const box = page
    .getByRole("complementary", { name: "Propriedades do bloco" })
    .getByRole("textbox", { name: "Texto", exact: true });
  await box.click();
  await page.keyboard.type(text);
  await box.blur();
  await saveInEditor(page);
}

/** "Salvar" no editor e espera a resposta do servidor. */
async function saveInEditor(page: Page) {
  const saved = page.waitForResponse(
    (r) => r.request().method() === "PUT" && /\/site\/pages\/\d+\/draft$/.test(new URL(r.url()).pathname),
  );
  await page
    .getByRole("toolbar", { name: "Ações do editor" })
    .getByRole("button", { name: "Salvar" })
    .click();
  expect((await saved).status()).toBe(200);
}

/** Lista "Aguardando publicação" de quem está na aba. */
async function openReviewQueue(page: Page) {
  await page.goto("/#/admin/site/aguardando");
  // a lista é lida ao abrir a tela: na mesma rota, só recarregando ela é lida de novo
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Aguardando publicação" })).toBeVisible();
  return page.getByRole("table", { name: "Páginas aguardando publicação" });
}

test("cenário 5: revisão, devolução com comentário, reenvio, restauração e publicação", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const authorCtx = await browser.newContext({ locale: "pt-BR" });
  const editorCtx = await browser.newContext({ locale: "pt-BR" });
  const commCtx = await browser.newContext({ locale: "pt-BR" });
  const a = await authorCtx.newPage();
  const e = await editorCtx.newPage();
  const c = await commCtx.newPage();
  try {
    // Autor: cria a página na área "Recursos Humanos", edita e envia para revisão
    await login(a, author.username, author.password);
    await a.goto("/#/admin/site/paginas/nova");
    await a.getByRole("textbox", { name: "Título", exact: true }).fill(COMUNICADO.title);
    await expect(a.getByRole("textbox", { name: "Endereço", exact: true })).toHaveValue(COMUNICADO.slug);
    await a.getByRole("combobox", { name: "Área" }).click();
    await a.getByRole("option", { name: AREA_RH, exact: true }).click();
    await a.getByRole("button", { name: "Criar página" }).click();
    await expect(a.getByRole("heading", { level: 1, name: COMUNICADO.title, exact: true })).toBeVisible();
    const id = Number(/paginas\/(\d+)/.exec(a.url())?.[1]);
    expect(id).toBeGreaterThan(0);
    await a.getByRole("link", { name: "Editar no construtor" }).click();
    await buildTextPage(a, COMUNICADO_V1);
    await a.getByRole("link", { name: "Voltar para a página" }).click();
    await expect(a.getByRole("button", { name: "Publicar", exact: true })).toHaveCount(0);
    await a.getByRole("button", { name: "Enviar para revisão" }).click();
    await expect(a.getByText("Aguardando publicação — enviada por")).toBeVisible();

    // Editor Comunicação (só a área Comunicação) não vê a página na fila
    await login(c, editorComunicacao.username, editorComunicacao.password);
    const commQueue = await openReviewQueue(c);
    await expect(commQueue.getByText("Nenhuma página aguardando publicação.")).toBeVisible();
    await withApi("e2e", editorComunicacao.username, editorComunicacao.password, async (s) => {
      const pending = await api<{ items: Array<{ id: number }> }>(s, "GET", "/site/pages?review=pending");
      expect(pending.items.map((p) => p.id)).not.toContain(id);
    });

    // Editor: vê na fila e devolve com comentário
    await login(e, editor.username, editor.password);
    let queue = await openReviewQueue(e);
    await queue.getByRole("link", { name: COMUNICADO.title, exact: true }).click();
    await expect(e.getByRole("heading", { level: 1, name: COMUNICADO.title, exact: true })).toBeVisible();
    await e.getByRole("button", { name: "Devolver com comentário" }).click();
    const dialog = e.getByRole("dialog", { name: `Devolver a página ${COMUNICADO.title}` });
    await dialog.getByRole("textbox", { name: "Comentário" }).fill(RETURN_COMMENT);
    await dialog.getByRole("button", { name: "Devolver" }).click();
    await expect(toast(e, `Página "${COMUNICADO.title}" devolvida`)).toBeVisible();

    // Autor: vê o comentário, edita (sai da devolução) e reenvia
    await a.reload();
    await expect(a.getByText("Página devolvida")).toBeVisible();
    await expect(a.getByText(RETURN_COMMENT)).toBeVisible();
    await a.getByRole("link", { name: "Editar no construtor" }).click();
    await editFirstText(a, `${COMUNICADO_V1} Prazo: dia 30.`);
    await saveInEditor(a);
    await a.getByRole("link", { name: "Voltar para a página" }).click();
    await a.getByRole("button", { name: "Enviar para revisão" }).click();
    await expect(a.getByText("Aguardando publicação — enviada por")).toBeVisible();

    // Editor: pré-visualiza e publica (versão 1)
    queue = await openReviewQueue(e);
    await queue.getByRole("link", { name: COMUNICADO.title, exact: true }).click();
    await previewFromPageScreen(e, COMUNICADO.title);
    await publishFromPageScreen(e, COMUNICADO.title);

    // Autor: nova edição, novo envio, edição durante a revisão e novo envio; depois restaura a
    // versão 1, o que também tira a página da revisão
    await a.getByRole("link", { name: "Editar no construtor" }).click();
    await editFirstText(a, COMUNICADO_V2);
    await saveInEditor(a);
    await a.getByRole("link", { name: "Voltar para a página" }).click();
    await a.getByRole("button", { name: "Enviar para revisão" }).click();
    await expect(a.getByText("Aguardando publicação — enviada por")).toBeVisible();

    // editar uma página em revisão a tira da revisão (FR-020a); ela sai da fila do Editor
    await a.getByRole("link", { name: "Editar no construtor" }).click();
    await editFirstText(a, `${COMUNICADO_V2} Sem custo.`);
    await saveInEditor(a);
    await withApi("e2e", author.username, author.password, async (s) => {
      expect((await getPage(s, id)).review.state).toBe("none");
    });
    queue = await openReviewQueue(e);
    await expect(queue.getByRole("link", { name: COMUNICADO.title, exact: true })).toHaveCount(0);
    await a.getByRole("link", { name: "Voltar para a página" }).click();
    await a.getByRole("button", { name: "Enviar para revisão" }).click();
    await expect(a.getByText("Aguardando publicação — enviada por")).toBeVisible();
    queue = await openReviewQueue(e);
    await expect(queue.getByRole("link", { name: COMUNICADO.title, exact: true })).toBeVisible();

    await a.getByRole("link", { name: "Histórico" }).click();
    await a.getByRole("button", { name: "Restaurar como rascunho a versão 1" }).click();
    await a.getByRole("alertdialog").getByRole("button", { name: "Restaurar", exact: true }).click();
    await expect(toast(a, "Versão 1 restaurada como rascunho")).toBeVisible();
    await withApi("e2e", author.username, author.password, async (s) => {
      expect((await getPage(s, id)).review.state).toBe("none");
    });
    queue = await openReviewQueue(e);
    await expect(queue.getByRole("link", { name: COMUNICADO.title, exact: true })).toHaveCount(0);

    // Autor: reenvia e pré-visualiza com o menu, o cabeçalho e o rodapé publicados
    await a.getByRole("link", { name: "Voltar para a página" }).click();
    await a.getByRole("button", { name: "Enviar para revisão" }).click();
    await expect(a.getByText("Aguardando publicação — enviada por")).toBeVisible();
    await a.getByRole("button", { name: "Pré-visualizar" }).click();
    const site = a.getByRole("region", { name: "Pré-visualização" });
    await expect(site.getByRole("link", { name: SITE, exact: true })).toBeVisible(); // cabeçalho
    await expect(site.getByText(SEED_FOOTER_TEXT)).toBeVisible(); // rodapé
    await expect(site.getByRole("article").getByText(`${COMUNICADO_V1} Prazo: dia 30.`)).toBeVisible();

    // Editor: pré-visualiza e publica a versão restaurada
    queue = await openReviewQueue(e);
    await queue.getByRole("link", { name: COMUNICADO.title, exact: true }).click();
    await previewFromPageScreen(e, COMUNICADO.title);
    await publishFromPageScreen(e, COMUNICADO.title);
    const anon = await anonymousTab(browser);
    try {
      await anon.page.goto(`/#/p/${COMUNICADO.slug}`);
      await expect(anon.page.getByRole("main").getByText(`${COMUNICADO_V1} Prazo: dia 30.`)).toBeVisible();
    } finally {
      await anon.ctx.close();
    }

    // um evento de auditoria para cada passo
    expect(auditCount("site.page.create", id)).toBe(1);
    expect(auditCount("site.page.submit", id)).toBe(5);
    expect(auditCount("site.page.return", id)).toBe(1);
    expect(auditCount("site.page.restore", id)).toBe(1);
    expect(auditCount("site.page.publish", id)).toBe(2);
  } finally {
    await authorCtx.close();
    await editorCtx.close();
    await commCtx.close();
  }
});

// ------------------------------------------------------------------ cenário 21

test("cenário 21: o Editor vê as referências antes de excluir; o link some do site", async ({
  page,
  browser,
}) => {
  const { ouvidoria, contato } = await asEditor(async (s) => {
    const ouvidoria = await publishPage(s, {
      title: "Ouvidoria",
      slug: "ouvidoria",
      doc: pageDoc([sectionNode([[textNode("Fale com a ouvidoria.")]])]),
    });
    const contato = await publishPage(s, {
      title: "Contato",
      slug: "contato",
      doc: pageDoc([
        sectionNode([
          [textNode("Canais de contato."), buttonNode("Abrir a ouvidoria", pageLink(ouvidoria.id))],
        ]),
      ]),
    });
    return { ouvidoria, contato };
  });
  const anon = await anonymousTab(browser);
  try {
    await anon.page.goto(`/#/p/${contato.slug}`);
    await expect(
      anon.page.getByRole("main").getByRole("link", { name: "Abrir a ouvidoria" }),
    ).toHaveAttribute("href", `#/p/${ouvidoria.slug}`);

    // o aviso traz as referências (rascunho e versão publicada da página Contato)
    const refs = await asEditor((s) =>
      api<{ total: number; incoming: Array<{ kind: string; title?: string; where: string; count: number }> }>(
        s,
        "GET",
        `/site/pages/${ouvidoria.id}/refs`,
      ),
    );
    expect(refs.total).toBeGreaterThan(0);
    expect(refs.incoming).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "page", title: "Contato", where: "live", count: 1 }),
      ]),
    );
    await login(page, editor.username, editor.password);
    await openPageScreen(page, "Ouvidoria");
    await page.getByRole("button", { name: "Excluir" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Excluir a página Ouvidoria?" });
    await expect(confirm.getByText(`Há ${refs.total} referências a esta página.`)).toBeVisible();
    await expect(confirm.getByText("Página Contato (publicada): 1 link")).toBeVisible();
    await confirm.getByRole("button", { name: "Excluir", exact: true }).click();
    await expect(toast(page, 'Página "Ouvidoria" excluída')).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Páginas", exact: true })).toBeVisible();
    expect(auditCount("site.page.delete", ouvidoria.id)).toBe(1);

    // no site, a página some e o botão da outra página fica sem link
    await anon.page.goto(`/#/p/${ouvidoria.slug}`);
    await expect(notFound(anon.page)).toBeVisible();
    await anon.page.goto(`/#/p/${contato.slug}`);
    const main = anon.page.getByRole("main");
    await expect(main.getByText("Canais de contato.")).toBeVisible();
    await expect(main.getByRole("link", { name: "Abrir a ouvidoria" })).toHaveCount(0);
  } finally {
    await anon.ctx.close();
  }
});

// ------------------------------------------------------------------ cenário 22

test("cenário 22: a página inicial não sai do ar, não é excluída nem fica restrita", async ({
  page,
  browser,
}) => {
  const home = await asEditor(async (s) => {
    const { items } = await api<{ items: Array<{ id: number; isHome: boolean; title: string }> }>(
      s,
      "GET",
      "/site/pages?pageSize=100",
    );
    const found = items.find((p) => p.isHome);
    if (!found) throw new Error("sem página inicial");
    const detail = await api<PageDetail & { draft: { doc: unknown } }>(s, "GET", `/site/pages/${found.id}`);

    const unpublish = await call(s, "POST", `/site/pages/${found.id}/unpublish`, { version: detail.version });
    expect(unpublish.status).toBe(409);
    expect(unpublish.body.error).toMatchObject({ code: "conflict", reason: "is_home" });
    const remove = await call(s, "DELETE", `/site/pages/${found.id}?version=${detail.version}`);
    expect(remove.status).toBe(409);
    expect(remove.body.error).toMatchObject({ code: "conflict", reason: "is_home" });
    const restricted = await call(s, "PUT", `/site/pages/${found.id}/draft`, {
      title: detail.draft.title,
      loginOnly: true,
      doc: unresolveDoc(detail.draft.doc),
      version: detail.version,
    });
    expect(restricted.status).toBe(409);
    expect(restricted.body.error).toMatchObject({ code: "conflict", reason: "home_login_only" });

    // trocar a inicial para uma página nunca publicada é recusado
    const draftOnly = await api<{ id: number; version: number }>(s, "POST", "/site/pages", {
      title: "Rascunho para inicial",
      slug: "rascunho-para-inicial",
    });
    const notLive = await call(s, "POST", `/site/pages/${draftOnly.id}/home`, { version: draftOnly.version });
    expect(notLive.status).toBe(409);
    expect(notLive.body.error).toMatchObject({ code: "conflict", reason: "home_login_only" });
    expect((await getPage(s, found.id)).isHome).toBe(true);
    return found;
  });

  // pela tela: sem Despublicar nem Excluir na inicial; "Tornar inicial" numa página publicada
  await login(page, editor.username, editor.password);
  await openPageScreen(page, home.title);
  await expect(
    page.getByText("Esta é a página inicial: ela não pode ser despublicada nem excluída."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Despublicar" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Excluir" })).toHaveCount(0);

  await openPageScreen(page, SERVICOS.title);
  await page.getByRole("button", { name: "Tornar inicial" }).click();
  await page
    .getByRole("alertdialog", { name: `Tornar ${SERVICOS.title} a página inicial?` })
    .getByRole("button", { name: "Tornar inicial" })
    .click();
  await expect(toast(page, `"${SERVICOS.title}" agora é a página inicial`)).toBeVisible();
  const anon = await anonymousTab(browser);
  try {
    await anon.page.goto("/#/");
    await expect(anon.page.getByRole("main").getByText(SERVICOS_TEXT_4)).toBeVisible();
  } finally {
    await anon.ctx.close();
  }

  // volta a inicial da semente (os outros specs contam com ela)
  await asEditor(async (s) => {
    const back = await getPage(s, home.id);
    await api(s, "POST", `/site/pages/${home.id}/home`, { version: back.version });
    expect((await getPage(s, home.id)).isHome).toBe(true);
  });
});

// ------------------------------------------------------------------ cenário 23

/** PNG de ruído (não comprime): `width × height × 3` bytes de dados, acima do limite de 5 MB. */
function noisePng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = (crcTable[(c ^ b) & 0xff] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((1 + width * 3) * height);
  let seed = 0x2545f491;
  for (let i = 0; i < raw.length; i++) {
    if (i % (1 + width * 3) === 0) continue; // filtro 0 no início de cada linha
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    raw[i] = seed & 0xff;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("cenário 23: imagens pela tela e pela API", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const big = noisePng(1600, 1400);
  expect(big.length).toBeGreaterThan(6 * 1024 * 1024);

  // pela tela: JPEG e WebP aceitos; o resto recusado com a mensagem do motivo
  await login(page, editor.username, editor.password);
  await page.goto("/#/admin/site/imagens");
  await expect(page.getByRole("heading", { level: 1, name: "Imagens", exact: true })).toBeVisible();
  const input = page.locator('input[type="file"]');
  const upload = async (file: string | { name: string; mimeType: string; buffer: Buffer }) => {
    await input.setInputFiles(typeof file === "string" ? join(IMAGES, file) : file);
  };
  const closeDetails = async () => {
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  // aceitas: a tela abre os detalhes para preencher o texto alternativo padrão
  const sent = (status: number) =>
    page
      .waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/site/images",
      )
      .then((r) => expect(r.status()).toBe(status));
  let accepted = sent(201);
  await upload("foto-gps.jpg");
  await accepted;
  // sem GPS e já girada (Orientation=6: 64 × 48 vira 48 × 64); a API confere os bytes abaixo
  await expect(page.getByRole("dialog").getByText("48 × 64 px")).toBeVisible();
  await closeDetails();
  accepted = sent(200);
  await upload("transparente.webp"); // já enviada no cenário 2 (mesmo conteúdo)
  await accepted; // 200: o mesmo conteúdo devolve a imagem existente
  await closeDetails();
  const problem = page.getByRole("alert").filter({ hasNotText: "Imagem enviada" });
  for (const refused of ["svg-disfarcado.png", "bomba-50k.png", "animado.png"]) {
    await upload(refused);
    await expect(problem.first(), refused).toBeVisible();
    await expect(page.getByRole("dialog"), refused).toHaveCount(0);
  }
  await upload({ name: "grande.png", mimeType: "image/png", buffer: big });
  await expect(page.getByText(/^A imagem tem 6,\d MB; o limite é 5,0 MB\.$/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await asEditor(async (s) => {
    // pela API: os motivos de cada recusa e o 413 acima do limite
    const reasons: Array<[string, string]> = [
      ["svg-disfarcado.png", "unsupported_type"],
      ["bomba-50k.png", "image_dimensions"],
      ["animado.png", "image_animated"],
    ];
    for (const [name, reason] of reasons) {
      const r = await call(s, "POST", "/site/images", undefined, fixture(name));
      expect(r.status, name).toBe(400);
      expect(r.body.error, name).toMatchObject({ code: "validation", reason });
    }
    const tooBig = await call(s, "POST", "/site/images", undefined, big);
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error).toMatchObject({ code: "payload_too_large" });

    // a foto foi salva sem GPS e já girada (Orientation=6: 64×48 vira 48×64)
    const photo = await uploadImage(s, fixture("foto-gps.jpg"));
    expect({ width: photo.width, height: photo.height }).toEqual({ width: 48, height: 64 });
    const media = await s.request.get(photo.src);
    expect(media.status()).toBe(200);
    expect(media.headers()["content-security-policy"]).toBe(
      "default-src 'none'; frame-ancestors 'none'; sandbox",
    );
    expect(media.headers()["content-type"]).toBe("image/jpeg");
    const bytes = await media.body();
    // a fixture traz o IFD de GPS e uma descrição "GPSLAT…": nada disso sai do servidor
    expect(bytes.includes(Buffer.from("GPS"))).toBe(false);

    // imagem usada só num rascunho: 404 sem a sessão do painel
    const galeria = await api<{ id: number; version: number }>(s, "POST", "/site/pages", {
      title: "Galeria",
      slug: "galeria",
    });
    await api(s, "PUT", `/site/pages/${galeria.id}/draft`, {
      title: "Galeria",
      loginOnly: false,
      doc: pageDoc([sectionNode([[imageNode(photo.id, "Foto do evento")]])]),
      version: galeria.version,
    });
    const anon = await anonymousTab(browser);
    try {
      expect((await anon.page.request.get(photo.src)).status()).toBe(404);
    } finally {
      await anon.ctx.close();
    }

    // imagem em uso não é excluída
    const used = await api<{ items: Array<{ id: number; src: string; usageCount: number }> }>(
      s,
      "GET",
      "/site/images?pageSize=100",
    );
    const inUse = used.items.find((i) => i.usageCount > 0);
    if (!inUse) throw new Error("nenhuma imagem em uso");
    const detail = await api<{ version: number }>(s, "GET", `/site/images/${inUse.id}`);
    const del = await call(s, "DELETE", `/site/images/${inUse.id}?version=${detail.version}`);
    expect(del.status).toBe(409);
    expect(del.body.error).toMatchObject({ code: "conflict", reason: "image_in_use" });

    // Imagem sem imagem escolhida: aviso no rascunho, recusa com o caminho do nó ao publicar
    const empty = await api<{ id: number; version: number }>(s, "POST", "/site/pages", {
      title: "Imagem vazia",
      slug: "imagem-vazia",
    });
    const nodes = [
      {
        id: "secvazia01",
        type: "Section",
        props: { layout: "1", width: "contained", gap: "4", stackOn: "mobile" },
        children: [
          {
            id: "colvazia01",
            type: "Column",
            props: {},
            children: [{ id: "imgvazia01", type: "Image", props: nodeRegistry.Image.defaultProps() }],
          },
        ],
      },
    ] as DocNode[];
    const saved = await api<{
      version: number;
      rev: number;
      warnings: Array<{ path: string; kind: string }>;
    }>(s, "PUT", `/site/pages/${empty.id}/draft`, {
      title: "Imagem vazia",
      loginOnly: false,
      doc: { format: 1, scope: "page", types: typesOf(nodes), nodes },
      version: empty.version,
    });
    expect(saved.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "incomplete" })]));
    const publish = await call(s, "POST", `/site/pages/${empty.id}/publish`, {
      version: saved.version,
      draftRev: saved.rev,
    });
    expect(publish.status).toBe(400);
    expect(publish.body.error).toMatchObject({ code: "validation", reason: "content_invalid" });
    expect(JSON.stringify(publish.body.error.fields)).toContain("nodes[0].children[0].children[0]");
  });
});

// ------------------------------------------------------------------ cenário 27 (parte da US1)

test("cenário 27: lista de versões, restaurar e publicar", async ({ page, browser }) => {
  const HIST = { title: "Agenda", slug: "agenda" };
  const versions = ["Agenda da semana 1.", "Agenda da semana 2.", "Agenda da semana 3."];
  const id = await asEditor(async (s) => {
    let pageId = 0;
    for (const text of versions)
      pageId = (await publishPage(s, { ...HIST, doc: pageDoc([sectionNode([[textNode(text)]])]) })).id;
    return pageId;
  });

  await login(page, editor.username, editor.password);
  await openPageScreen(page, HIST.title);
  await page.getByRole("link", { name: "Histórico" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `Histórico de ${HIST.title}`, exact: true }),
  ).toBeVisible();
  const table = page.getByRole("table", { name: "Versões publicadas" });
  const rows = table.getByRole("row");
  await expect(rows).toHaveCount(4); // cabeçalho + 3 versões, da mais nova para a mais antiga
  await expect(rows.nth(1)).toContainText("Versão 3");
  await expect(rows.nth(1)).toContainText("No ar");
  await expect(rows.nth(1)).toContainText(editor.displayName);
  await expect(rows.nth(1)).toContainText(/\d{2}\/\d{2}\/\d{4}/);
  await expect(rows.nth(3)).toContainText("Versão 1");

  // restaurar a versão 1: o público continua com a 3 até publicar de novo
  await page.getByRole("button", { name: "Restaurar como rascunho a versão 1" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Restaurar", exact: true }).click();
  await expect(toast(page, "Versão 1 restaurada como rascunho")).toBeVisible();
  expect(auditCount("site.page.restore", id)).toBe(1);
  const anon = await anonymousTab(browser);
  try {
    await anon.page.goto(`/#/p/${HIST.slug}`);
    await expect(anon.page.getByRole("main").getByText(versions[2] as string)).toBeVisible();

    await page.getByRole("link", { name: "Voltar para a página" }).click();
    await expect(page.getByText("Com alterações não publicadas", { exact: true })).toBeVisible();
    await previewFromPageScreen(page, HIST.title);
    await publishFromPageScreen(page, HIST.title);
    await anon.page.reload();
    await expect(anon.page.getByRole("main").getByText(versions[0] as string)).toBeVisible();
  } finally {
    await anon.ctx.close();
  }
});
