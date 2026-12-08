import type { DocNode } from "@nexhub/shared/site/doc";
import type { NavDoc, NavItem } from "@nexhub/shared/site/nav";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import {
  buildDoc,
  buttonNode,
  emailLink,
  navDoc,
  nodeId,
  pageLink,
  sectionNode,
  textNode,
  urlLink,
} from "../helpers/site-docs.ts";
import { E2E_ADMIN, SUITES } from "./env.ts";
import {
  ALL_BLOCKS_SLUG,
  type ApiSession,
  api,
  login,
  publishAllBlocksPage,
  publishGlobal,
  publishPage,
  runSetup,
  withApi,
  withDb,
} from "./helpers.ts";

// T099 (US2; quickstart 1, 9, 10, 11, 34, 35 e 51; FR-026): o site público contra o servidor
// real, no Chromium. Os dois primeiros testes olham a semente (página inicial, cabeçalho e rodapé
// da instalação, menu vazio); os demais publicam pela API, com os helpers de T045, as páginas
// "Serviços", "Contato" e "Layout estreito", um rascunho, a página de referência "todos os
// blocos" e o menu. O cabeçalho, o rodapé e a página inicial continuam os da semente.
//
// Os trechos que rodam no navegador vão como texto: o tsconfig do servidor não traz os tipos de
// DOM (o mesmo de editor-csp.spec.ts).

test.describe.configure({ mode: "serial" });

const SITE = "Nexhub E2E";
const ORIGIN = `http://localhost:${SUITES.e2e.port}`;
/** Senha definitiva do administrador neste spec (a temporária vem do `reset-admin-password`). */
const ADMIN_PASSWORD = "maracuja-na-varanda-35";
/** Título da página inicial da semente (`SEED_HOME_TITLE`). */
const HOME_TITLE = "Página inicial";
const title = (t: string, site = SITE) => `${t} — ${site}`;

/** Rede emulada da SC-005: 10 Mbit/s e 20 ms de RTT. */
const NETWORK = {
  offline: false,
  latency: 20,
  downloadThroughput: 10_000_000 / 8,
  uploadThroughput: 10_000_000 / 8,
};
/** Orçamento da primeira visita sem imagens de conteúdo (500 KiB; SC-005). */
const FIRST_VISIT_BUDGET = 512_000;
/** Carga completa (SC-005). */
const LOAD_BUDGET_MS = 2_000;
/** Janela sem requisição pendente depois do `load`. */
const QUIET_MS = 500;

// ------------------------------------------------------------------ administrador

/**
 * A senha do administrador muda em outros specs: o spec parte de uma senha temporária própria
 * (`reset-admin-password`, como em editor-csp.spec.ts) e faz a troca obrigatória pela API.
 */
test.beforeAll(async () => {
  const reset = runSetup("e2e", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";
  expect(temporary, reset.output).not.toBe("");
  await withApi("e2e", E2E_ADMIN.username, temporary, async (s) => {
    if (s.mustChangePassword)
      await api(s, "POST", "/auth/password", { currentPassword: temporary, newPassword: ADMIN_PASSWORD });
  });
});

const withAdmin = <T>(fn: (s: ApiSession) => Promise<T>) =>
  withApi("e2e", E2E_ADMIN.username, ADMIN_PASSWORD, fn);

/**
 * Publica o menu pela API (`publishGlobal`). Enquanto as rotas dos globais (US3, T115) não
 * existem (`GET /site/globals/nav` → `404`), grava a nova versão publicada direto no banco, do
 * mesmo jeito que a semente (migração 002): `site_global_versions` com o número seguinte e
 * `site_globals` apontando para ela. `/public/chrome` lê o menu publicado do banco a cada pedido.
 */
async function publishNav(s: ApiSession, doc: NavDoc) {
  try {
    await publishGlobal(s, "nav", doc);
    return;
  } catch (e) {
    if (!/GET \/site\/globals\/nav → 404/.test(String(e))) throw e;
  }
  const at = new Date().toISOString();
  const json = JSON.stringify(doc);
  withDb("e2e", (db) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const { rev } = db.prepare("SELECT draft_rev + 1 AS rev FROM site_globals WHERE key = 'nav'").get() as {
        rev: number;
      };
      const { id } = db
        .prepare(
          `INSERT INTO site_global_versions (key, number, doc, rev, created_by, created_at)
           VALUES ('nav', (SELECT COALESCE(MAX(number), 0) + 1 FROM site_global_versions WHERE key = 'nav'), ?, ?, NULL, ?)
           RETURNING id`,
        )
        .get(json, rev, at) as { id: number };
      db.prepare(
        `UPDATE site_globals SET draft_doc = ?, draft_rev = ?, version = version + 1, live_version_id = ?,
           live_rev = ?, published_at = ?, updated_at = ? WHERE key = 'nav'`,
      ).run(json, rev, id, rev, at, at);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  });
}

// ------------------------------------------------------------------ ajudantes do navegador

/** Largura do documento contra a da janela (rolagem horizontal da página). */
const PAGE_WIDTH =
  "({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })";

async function expectNoHorizontalScroll(page: Page, where: string) {
  const w = await page.evaluate<{ scroll: number; client: number }>(PAGE_WIDTH);
  expect(w.scroll, `rolagem horizontal da página (${where})`).toBeLessThanOrEqual(w.client);
}

/**
 * O elemento focado inteiro na janela e não encoberto por nada (cabeçalho incluído): o ponto
 * central dele é dele mesmo (WCAG 2.4.11).
 */
const FOCUS_VISIBLE_AREA = `(() => {
  const el = document.activeElement;
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const header = document.querySelector("header");
  const h = header ? header.getBoundingClientRect() : null;
  const pos = header ? getComputedStyle(header).position : "static";
  return {
    top: r.top,
    bottom: r.bottom,
    viewport: window.innerHeight,
    own: hit !== null && (hit === el || el.contains(hit)),
    headerFixed: pos === "fixed" || pos === "sticky",
    headerBottom: h ? h.bottom : 0,
  };
})()`;

type FocusArea = {
  top: number;
  bottom: number;
  viewport: number;
  own: boolean;
  headerFixed: boolean;
  headerBottom: number;
};

async function expectFocusNotObscured(page: Page, where: string) {
  const a = await page.evaluate<FocusArea>(FOCUS_VISIBLE_AREA);
  expect(a.top, `foco acima da janela (${where})`).toBeGreaterThanOrEqual(0);
  expect(a.bottom, `foco abaixo da janela (${where})`).toBeLessThanOrEqual(a.viewport);
  expect(a.own, `foco encoberto (${where})`).toBe(true);
  if (a.headerFixed) expect(a.top, `foco sob o cabeçalho (${where})`).toBeGreaterThanOrEqual(a.headerBottom);
}

/** Anel de foco de duas cores do casco: contorno escuro e halo claro (FR-042). */
async function expectTwoColorRing(target: Locator, where: string) {
  await expect(target, `foco em ${where}`).toBeFocused();
  await expect(target).toHaveCSS("outline-style", "solid");
  await expect(target).toHaveCSS("outline-width", "3px");
  await expect(target).toHaveCSS("outline-color", "rgb(12, 14, 46)");
  await expect(target).toHaveCSS("box-shadow", /rgb\(255, 255, 255\)/);
}

/** Aperta Tab (ou Shift+Tab) até `target` receber o foco. */
async function tabTo(page: Page, target: Locator, key: "Tab" | "Shift+Tab" = "Tab", max = 60) {
  const focused = target.and(page.locator(":focus"));
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(key);
    if ((await focused.count()) > 0) return;
  }
  throw new Error(`${key} não chegou ao alvo em ${max} passos`);
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Navegação principal" });
const main = (page: Page) => page.locator("main#conteudo");

// ------------------------------------------------------------------ medida da primeira visita

interface FirstVisit {
  bytes: number;
  elapsedMs: number;
  loadMs: number;
  requests: number;
}

/**
 * Primeira visita com cache limpo (contexto novo) sob a rede emulada pelo CDP (SC-005): soma o
 * `encodedDataLength` de todas as respostas da página e mede até o evento `load` mais 500 ms sem
 * requisição pendente (o tempo é o do fim da última requisição, ou o `load`, o que vier
 * depois). As imagens do conteúdo (`/media/site/*`) ficam fora: bloqueadas pelo CDP, sem
 * interceptar as outras requisições.
 */
async function measureFirstVisit(browser: Browser, path: string, ready: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ baseURL: ORIGIN, locale: "pt-BR" });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setBlockedURLs", { urls: ["*/media/site/*"] });
    await cdp.send("Network.emulateNetworkConditions", NETWORK);

    let bytes = 0;
    let requests = 0;
    cdp.on("Network.loadingFinished", (e: { encodedDataLength: number }) => {
      bytes += e.encodedDataLength;
      requests += 1;
    });
    let pending = 0;
    let lastActivity = 0;
    const touch = () => {
      lastActivity = Date.now();
    };
    page.on("request", () => {
      pending += 1;
      touch();
    });
    const done = () => {
      pending = Math.max(0, pending - 1);
      touch();
    };
    page.on("requestfinished", done);
    page.on("requestfailed", done);

    const start = Date.now();
    await page.goto(path, { waitUntil: "load" });
    const loadAt = Date.now();
    for (;;) {
      if (pending === 0 && Date.now() - lastActivity >= QUIET_MS) break;
      if (Date.now() - start > 30_000) throw new Error(`requisições pendentes sem fim em ${path}`);
      await page.waitForTimeout(25);
    }
    const end = Math.max(loadAt, lastActivity);
    await ready(page);
    return { bytes, elapsedMs: end - start, loadMs: loadAt - start, requests } satisfies FirstVisit;
  } finally {
    await context.close();
  }
}

function expectBudgets(visit: FirstVisit, where: string) {
  test.info().annotations.push({
    type: "SC-005",
    description: `${where}: ${visit.bytes} bytes em ${visit.requests} respostas; load ${visit.loadMs} ms; carga completa ${visit.elapsedMs} ms`,
  });
  // a medida pegou o casco de verdade (HTML, JS, CSS, fontes e API), não uma página vazia
  expect(visit.requests, `respostas medidas (${where})`).toBeGreaterThanOrEqual(5);
  expect(visit.bytes, `bytes da primeira visita (${where})`).toBeGreaterThan(20_000);
  expect(visit.bytes, `bytes da primeira visita (${where})`).toBeLessThanOrEqual(FIRST_VISIT_BUDGET);
  expect(visit.elapsedMs, `carga completa (${where})`).toBeLessThan(LOAD_BUDGET_MS);
}

// ------------------------------------------------------------------ semente (cenários 1 e 35)

test("cenário 1: a semente mostra cabeçalho com o nome, a página inicial neutra e o rodapé, sem link do painel", async ({
  page,
}) => {
  await page.goto("/#/");
  await expect(page).toHaveTitle(title(HOME_TITLE));
  const banner = page.getByRole("banner");
  await expect(banner.locator(".nx-site-logo")).toContainText(SITE);
  // página inicial: o logo grande com o nome e a frase neutra da semente
  await expect(main(page).locator(".nx-site-logo")).toContainText(SITE);
  await expect(main(page)).toContainText("Bem-vindo ao Nexhub. Em breve, mais conteúdo por aqui.");
  await expect(page.getByRole("heading", { level: 1, name: HOME_TITLE })).toBeAttached();
  await expect(page.getByRole("contentinfo")).toContainText("Portal interno institucional.");
  // menu vazio na semente: nada de navegação
  await expect(nav(page)).toHaveCount(0);
  // cores do tema padrão (THEME_SEED: superfície #ffffff, texto #141634)
  const shell = page.locator(".nx-site");
  await expect(shell).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(shell).toHaveCSS("color", "rgb(20, 22, 52)");
  // nenhum caminho para o painel (US2-1)
  await expect(page.locator('a[href*="admin"]')).toHaveCount(0);
  await expect(page.getByText("Painel", { exact: true })).toHaveCount(0);
});

test("cenário 35: primeira visita à página inicial da semente cabe no orçamento (SC-005)", async ({
  browser,
}) => {
  const visit = await measureFirstVisit(browser, "/#/", async (page) => {
    await expect(main(page)).toContainText("Bem-vindo ao Nexhub.");
  });
  expectBudgets(visit, "página inicial da semente");
});

// ------------------------------------------------------------------ com páginas publicadas

const SLUGS = {
  servicos: "servicos",
  contato: "contato",
  layout: "layout-estreito",
  draft: "rascunho-e2e",
} as const;
const DRAFT_TITLE = "Rascunho sigiloso do e2e";
const LONG_CELL = (i: number) => `Ramalinternoextenso${i}`;

/** Texto com um link `mailto:` (cenário 11). */
function mailtoTextNode(): DocNode {
  const base = textNode();
  return {
    ...base,
    props: {
      content: {
        v: 1,
        blocks: [
          {
            t: "p",
            c: [
              { t: "text", text: "Dúvidas? Escreva para " },
              {
                t: "link",
                link: emailLink("atendimento@exemplo.gov.br"),
                c: [{ t: "text", text: "o atendimento" }],
              },
              { t: "text", text: "." },
            ],
          },
        ],
      },
    },
  };
}

/** Tabela de 8 colunas com células sem ponto de quebra: mais larga que 360 px. */
function wideTableNode(): DocNode {
  const header = Array.from({ length: 8 }, (_, i) => `Coluna${i + 1}`);
  return {
    id: nodeId("tab"),
    type: "Table",
    props: {
      table: {
        v: 1,
        caption: "Tabela larga de ramais",
        header,
        rows: [0, 1, 2].map((r) => header.map((_, c) => ({ text: LONG_CELL(r * 8 + c) }))),
        rowHeaders: false,
      },
    },
  };
}

/** Seção de 2 colunas com `stackOn` dado. */
function twoColumns(left: string, right: string, stackOn: "never" | "mobile", label: string): DocNode {
  const s = sectionNode([[textNode(left)], [textNode(right)]], { layout: "1-1", label });
  s.props = { ...s.props, stackOn };
  return s;
}

/** Seção alta, para a página rolar antes do link seguinte (cenário 9, foco sob o cabeçalho). */
const spacer = (label: string) =>
  sectionNode([[textNode(`Texto de apoio da seção ${label}.`)]], {
    label,
    style: { padding: { y: "12" } },
  });

let ids: Record<"servicos" | "contato" | "layout", number> = { servicos: 0, contato: 0, layout: 0 };

test.describe("site com páginas e menu publicados", () => {
  test.beforeAll(async () => {
    await withAdmin(async (s) => {
      const servicos = await publishPage(s, {
        title: "Serviços",
        slug: SLUGS.servicos,
        doc: buildDoc("page", [
          sectionNode([[textNode("Conteúdo da página de serviços")]], { label: "Apresentação" }),
          sectionNode(
            [[buttonNode("Abrir o protocolo", urlLink("https://protocolo.exemplo.org"))], [mailtoTextNode()]],
            { label: "Atalhos" },
          ),
        ]),
      });
      const contato = await publishPage(s, {
        title: "Contato",
        slug: SLUGS.contato,
        doc: buildDoc("page", [
          spacer("Primeira"),
          spacer("Segunda"),
          spacer("Terceira"),
          sectionNode([[buttonNode("Voltar aos serviços", pageLink(servicos.id))]], {
            label: "Fundo colorido",
            style: { bg: { color: { token: "primary" } }, padding: { y: "6" } },
          }),
          spacer("Quarta"),
        ]),
      });
      const layout = await publishPage(s, {
        title: "Layout estreito",
        slug: SLUGS.layout,
        doc: buildDoc("page", [
          twoColumns("Coluna lado A", "Coluna lado B", "never", "Nunca empilhar"),
          twoColumns("Coluna pilha A", "Coluna pilha B", "mobile", "Empilhar no celular"),
          sectionNode([[wideTableNode()]], { label: "Tabela larga" }),
        ]),
      });
      ids = { servicos: servicos.id, contato: contato.id, layout: layout.id };

      // rascunho nunca publicado (cenário 10)
      const { items } = await api<{ items: Array<{ slug: string }> }>(s, "GET", "/site/pages?pageSize=100");
      if (!items.some((p) => p.slug === SLUGS.draft))
        await api(s, "POST", "/site/pages", { title: DRAFT_TITLE, slug: SLUGS.draft });

      await publishAllBlocksPage(s);

      const menu: NavItem[] = [
        { id: nodeId("nav"), label: "Serviços", link: { kind: "page", pageId: ids.servicos } },
        { id: nodeId("nav"), label: "Contato", link: { kind: "page", pageId: ids.contato } },
        {
          id: nodeId("nav"),
          label: "Mais",
          children: [
            { id: nodeId("nav"), label: "Layout estreito", link: { kind: "page", pageId: ids.layout } },
            {
              id: nodeId("nav"),
              label: "Portal externo",
              link: { kind: "url", href: "https://exemplo.gov.br" },
            },
          ],
        },
      ];
      await publishNav(s, navDoc(menu));
    });
  });

  test("cenário 9: navegação só com teclado, pular para o conteúdo, foco de duas cores e título da aba", async ({
    page,
  }) => {
    await page.goto("/#/");
    await expect(page).toHaveTitle(title(HOME_TITLE));
    await expect(nav(page)).toBeVisible();

    // "Pular para o conteúdo" é o primeiro Tab e aparece ao receber o foco
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Pular para o conteúdo" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(main(page)).toBeFocused();

    // pelo menu até "Serviços" (para trás a partir do conteúdo) e Enter
    const servicosLink = nav(page).getByRole("link", { name: "Serviços" });
    await tabTo(page, servicosLink, "Shift+Tab");
    await expectTwoColorRing(servicosLink, "item do menu");
    await expectFocusNotObscured(page, "item do menu");
    await page.keyboard.press("Enter");
    await expect(page).toHaveTitle(title("Serviços"));
    await expect(page.getByRole("heading", { level: 1, name: "Serviços" })).toBeVisible();
    await expect(main(page)).toBeFocused();
    await expect(servicosLink).toHaveAttribute("aria-current", "page");

    // segunda página pelo menu
    const contatoLink = nav(page).getByRole("link", { name: "Contato" });
    await tabTo(page, contatoLink, "Shift+Tab");
    await expectTwoColorRing(contatoLink, "item do menu");
    await page.keyboard.press("Enter");
    await expect(page).toHaveTitle(title("Contato"));
    await expect(main(page)).toBeFocused();
    await expect(contatoLink).toHaveAttribute("aria-current", "page");

    // grupo do menu: abre com Enter, Esc fecha e devolve o foco ao botão
    const group = nav(page).getByRole("button", { name: "Mais" });
    await tabTo(page, group, "Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await expect(nav(page).getByRole("link", { name: "Layout estreito" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(group).toHaveAttribute("aria-expanded", "false");
    await expect(group).toBeFocused();

    // botão sobre fundo colorido (seção com fundo `primary`): o mesmo anel de duas cores
    const onColor = main(page).getByRole("link", { name: "Voltar aos serviços" });
    await tabTo(page, onColor);
    await expectTwoColorRing(onColor, "botão sobre fundo colorido");
    await expectFocusNotObscured(page, "botão sobre fundo colorido");

    // depois de rolar: o link logo abaixo do topo, alcançado por Tab, fica inteiro e à vista
    await page.goto("/#/p/contato");
    await expect(page).toHaveTitle(title("Contato"));
    const box = await onColor.boundingBox();
    if (!box) throw new Error("botão sobre fundo colorido sem caixa");
    await page.evaluate(`window.scrollBy(0, ${Math.round(box.y) - 4})`);
    await page.locator("main#conteudo").focus();
    await tabTo(page, onColor);
    await expectFocusNotObscured(page, "link logo abaixo do topo depois de rolar");
  });

  test("cenário 9: no celular (360 px), menu atrás do botão, alvos de 24 × 24 px e sem rolagem horizontal", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/#/");
    await expect(page).toHaveTitle(title(HOME_TITLE));
    await expectNoHorizontalScroll(page, "página inicial");

    const menuButton = nav(page).getByRole("button", { name: "Menu" });
    await expect(menuButton).toBeVisible();
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await expect(nav(page).getByRole("link", { name: "Serviços" })).toBeHidden();

    // abre pelo teclado; todos os alvos com pelo menos 24 × 24 px
    await tabTo(page, menuButton);
    await page.keyboard.press("Enter");
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");
    await nav(page).getByRole("button", { name: "Mais" }).click();
    await expect(nav(page).getByRole("link", { name: "Portal externo" })).toBeVisible();
    const targets = nav(page).locator("a:visible, button:visible");
    const count = await targets.count();
    expect(count).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < count; i++) {
      const box = await targets.nth(i).boundingBox();
      const name = ((await targets.nth(i).textContent()) ?? "").trim();
      expect(box, `caixa de "${name}"`).not.toBeNull();
      expect(box?.width ?? 0, `largura de "${name}"`).toBeGreaterThanOrEqual(24);
      expect(box?.height ?? 0, `altura de "${name}"`).toBeGreaterThanOrEqual(24);
    }
    await expectNoHorizontalScroll(page, "menu aberto");

    // Esc fecha o grupo e depois o menu, com o foco de volta no botão "Menu"
    await nav(page).getByRole("link", { name: "Serviços" }).focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await expect(menuButton).toBeFocused();
    await expect(nav(page).getByRole("link", { name: "Serviços" })).toBeHidden();

    // seção "nunca empilhar" lado a lado; a "empilhar no celular" empilhada; tabela rola no bloco
    await page.goto("/#/p/layout-estreito");
    await expect(page).toHaveTitle(title("Layout estreito"));
    const sideA = await main(page).getByText("Coluna lado A").boundingBox();
    const sideB = await main(page).getByText("Coluna lado B").boundingBox();
    if (!sideA || !sideB) throw new Error("colunas da seção 'nunca empilhar' sem caixa");
    expect(Math.abs(sideA.y - sideB.y), "colunas da seção 'nunca empilhar' na mesma linha").toBeLessThan(4);
    expect(sideB.x).toBeGreaterThan(sideA.x);
    expect(sideB.x + sideB.width).toBeLessThanOrEqual(360);
    const stackA = await main(page).getByText("Coluna pilha A").boundingBox();
    const stackB = await main(page).getByText("Coluna pilha B").boundingBox();
    if (!stackA || !stackB) throw new Error("colunas da seção empilhada sem caixa");
    expect(stackB.y, "colunas da seção 'empilhar no celular' empilhadas").toBeGreaterThanOrEqual(
      stackA.y + stackA.height,
    );
    const table = main(page).getByRole("region", { name: "Tabela larga de ramais" });
    await expect(table).toBeVisible();
    const inner = await table.evaluate((el: { scrollWidth: number; clientWidth: number }) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
    }));
    expect(inner.scroll, "a tabela de 8 colunas rola dentro do bloco").toBeGreaterThan(inner.client);
    await expectNoHorizontalScroll(page, "seção 'nunca empilhar' e tabela de 8 colunas");

    // as outras páginas também cabem em 360 px
    for (const path of ["/#/p/servicos", "/#/p/contato", `/#/p/${ALL_BLOCKS_SLUG}`]) {
      await page.goto(path);
      await expect(page.locator("main#conteudo h1")).toBeAttached();
      // o bloco Diretório só carrega ao entrar na tela: rola até ele para medir com o conteúdo
      await expect(async () => {
        const loading = page.getByRole("status").filter({ hasText: "Carregando" });
        if ((await loading.count()) > 0) await loading.first().scrollIntoViewIfNeeded({ timeout: 500 });
        await expect(loading).toHaveCount(0, { timeout: 500 });
      }).toPass({ timeout: 10_000 });
      await expectNoHorizontalScroll(page, path);
    }
  });

  test("cenário 10: rascunho e endereço inexistente dão a mesma 'Página não encontrada', com e sem login", async ({
    page,
  }) => {
    const check = async (who: string) => {
      for (const slug of [SLUGS.draft, "nao-existe-e2e"]) {
        await page.goto(`/#/p/${slug}`);
        await expect(page.getByRole("heading", { level: 1, name: "Página não encontrada" })).toBeVisible();
        await expect(page).toHaveTitle(title("Página não encontrada"));
        await expect(nav(page), `menu na 404 (${who})`).toBeVisible();
        await expect(page.getByRole("contentinfo"), `rodapé na 404 (${who})`).toContainText(
          "Portal interno institucional.",
        );
        await expect(page.getByText(DRAFT_TITLE)).toHaveCount(0);
      }
      // respostas da API idênticas (a referência do pedido é a única diferença)
      const bodies: string[] = [];
      for (const slug of [SLUGS.draft, "nao-existe-e2e"]) {
        const res = await page.request.get(`/api/v1/public/pages/${slug}`);
        expect(res.status(), `${slug} (${who})`).toBe(404);
        const ref = res.headers()["x-request-id"];
        const body = (await res.text()).replaceAll(ref ?? "\u0000", "<ref>");
        expect(body).not.toContain(DRAFT_TITLE);
        bodies.push(body);
      }
      expect(bodies[0], `corpo do 404 (${who})`).toBe(bodies[1]);
    };

    await check("sem login");
    await login(page, E2E_ADMIN.username, ADMIN_PASSWORD);
    await check("com login no painel");
  });

  test("cenário 11: link externo abre em nova aba com aviso; mailto: não", async ({ page }) => {
    await page.goto("/#/p/servicos");
    await expect(page).toHaveTitle(title("Serviços"));
    const external = main(page).getByRole("link", { name: "Abrir o protocolo (abre em nova aba)" });
    await expect(external).toHaveAttribute("href", /^https:\/\/protocolo\.exemplo\.org\/?$/);
    await expect(external).toHaveAttribute("target", "_blank");
    await expect(external).toHaveAttribute("rel", "noopener noreferrer");
    const mail = main(page).getByRole("link", { name: "o atendimento", exact: true });
    await expect(mail).toHaveAttribute("href", "mailto:atendimento@exemplo.gov.br");
    await expect(mail).not.toHaveAttribute("target", /.+/);
    await expect(mail).not.toContainText("abre em nova aba");
    // o item externo do menu segue a mesma regra
    await nav(page).getByRole("button", { name: "Mais" }).click();
    const navExternal = nav(page).getByRole("link", { name: "Portal externo (abre em nova aba)" });
    await expect(navExternal).toHaveAttribute("target", "_blank");
    await expect(navExternal).toHaveAttribute("rel", "noopener noreferrer");
  });

  test("cenário 34: no site, nenhum [style] e nenhum <style> no DOM", async ({ page }) => {
    const COUNT =
      '({ attr: document.querySelectorAll("[style]").length, el: document.querySelectorAll("style").length })';
    for (const [path, ready] of [
      ["/#/", "Bem-vindo ao Nexhub."],
      [`/#/p/${ALL_BLOCKS_SLUG}`, "Página de referência com todos os blocos"],
      ["/#/p/layout-estreito", "Coluna lado A"],
      ["/#/p/nao-existe-e2e", "Página não encontrada"],
    ] as const) {
      await page.goto(path);
      await expect(main(page)).toContainText(ready);
      // abre o grupo do menu também (estado interativo do casco)
      await nav(page).getByRole("button", { name: "Mais" }).click();
      expect(await page.evaluate<{ attr: number; el: number }>(COUNT), path).toEqual({ attr: 0, el: 0 });
    }
  });

  test("cenário 35: primeira visita à página 'todos os blocos' cabe no orçamento (SC-005)", async ({
    browser,
  }) => {
    const visit = await measureFirstVisit(browser, `/#/p/${ALL_BLOCKS_SLUG}`, async (page) => {
      await expect(main(page)).toContainText("Página de referência com todos os blocos");
    });
    expectBudgets(visit, "página 'todos os blocos'");
  });

  test("cenário 51: com /public/pages atrasado em 3 s, o casco e 'Carregando…' aparecem antes do conteúdo", async ({
    page,
  }) => {
    const delayed: string[] = [];
    await page.route("**/api/v1/public/pages/**", async (route) => {
      delayed.push(new URL(route.request().url()).pathname);
      await new Promise((r) => setTimeout(r, 3_000));
      await route.continue();
    });
    const started = Date.now();
    await page.goto("/#/p/servicos", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("banner").locator(".nx-site-logo")).toContainText(SITE, { timeout: 2_500 });
    await expect(nav(page)).toBeVisible({ timeout: 2_500 });
    await expect(page.getByRole("contentinfo")).toContainText("Portal interno institucional.", {
      timeout: 2_500,
    });
    await expect(main(page).getByRole("status")).toHaveText("Carregando…", { timeout: 2_500 });
    expect(Date.now() - started, "casco antes da resposta da página").toBeLessThan(3_000);
    await expect(main(page).getByText("Conteúdo da página de serviços")).toHaveCount(0);

    // marca o documento: o conteúdo chega sem recarregar o casco
    await page.evaluate("window.__nxCasco = document.querySelector('header')");
    await expect(main(page).getByText("Conteúdo da página de serviços")).toBeVisible({ timeout: 10_000 });
    await expect(main(page).getByRole("status")).toHaveCount(0);
    expect(await page.evaluate<boolean>("window.__nxCasco === document.querySelector('header')")).toBe(true);
    expect(delayed).toContain("/api/v1/public/pages/servicos");
  });

  test("FR-026: trocar o nome do site pelo painel muda o SiteLogo e o título da aba em duas páginas", async ({
    page,
    context,
  }) => {
    const renamed = "Portal Renomeado E2E";
    const saveName = async (name: string) => {
      const field = page.getByRole("textbox", { name: "Nome do site" });
      await field.fill(name);
      await page.getByRole("button", { name: "Salvar nome" }).click();
      await expect(page.getByText("Nome do site salvo").first()).toBeVisible();
    };

    await login(page, E2E_ADMIN.username, ADMIN_PASSWORD);
    await page.getByRole("link", { name: "Configurações" }).click();
    await page.getByRole("tab", { name: "Site" }).click();
    await expect(page.getByRole("textbox", { name: "Nome do site" })).toHaveValue(SITE);
    await saveName(renamed);
    try {
      const site = await context.newPage();
      for (const [path, pageTitle] of [
        ["/#/", HOME_TITLE],
        ["/#/p/servicos", "Serviços"],
      ] as const) {
        await site.goto(path);
        await expect(site).toHaveTitle(title(pageTitle, renamed));
        await expect(site.getByRole("banner").locator(".nx-site-logo")).toContainText(renamed);
        await expect(site.getByRole("banner")).not.toContainText(SITE);
      }
      // a página inicial da semente também usa o SiteLogo
      await site.goto("/#/");
      await expect(main(site).locator(".nx-site-logo")).toContainText(renamed);
      await site.close();
    } finally {
      await saveName(SITE);
    }
  });
});
