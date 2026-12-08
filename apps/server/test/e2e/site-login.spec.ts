import { type NavDoc, type NavItem, navDocSchema } from "@nexhub/shared/site/nav";
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { imageNode, nodeId, pageDoc, sectionNode, textNode } from "../helpers/site-docs.ts";
import { E2E_ADMIN, SUITES } from "./env.ts";
import {
  type ApiSession,
  api,
  apiLogin,
  E2E_ACCOUNTS,
  login,
  publishPage,
  runSetup,
  seedAccounts,
  solidPng,
  uploadImage,
  withAdminApi,
  withDb,
} from "./helpers.ts";

// Login do site público (T100; US2-5; FR-037a/b/c, FR-041, FR-042; research R15, R15a, R16):
// quickstart, cenários 12, 13, 14, 15, 16, 17, 18, 50 e 53, contra o pacote instalado pelo
// setup.mjs. Os testes rodam em ordem e compartilham o servidor: o 14 começa sem nenhuma demanda
// de login e publica a página "RH" ("somente com login"); o 50 a despublica no fim.

test.describe.configure({ mode: "serial" });

const SITE = "Nexhub E2E";
const ORIGIN = `http://localhost:${SUITES.e2e.port}`;
/** Senha do administrador neste spec (a de E2E_ADMIN muda em auth.spec.ts e users.spec.ts). */
const ADMIN_PASSWORD = "carambola-no-telhado-58";

/** Página "somente com login" dos cenários. */
const RH = {
  slug: "rh",
  title: "Recursos Humanos",
  navLabel: "RH",
  text: "Conteúdo restrito do RH: escala de férias.",
  alt: "Foto da equipe do RH",
} as const;
const RH_PATH = `/#/p/${RH.slug}`;

/** Ids das contas criadas pelos ajudantes (T045). */
let users: Record<keyof typeof E2E_ACCOUNTS, number>;
let rhPageId = 0;
/** Endereço da imagem usada só na página RH (classe "restrita", research R12). */
let rhImageSrc = "";
/** Senha atual da conta comum do site (muda no cenário 16). */
let siteUserPassword: string = E2E_ACCOUNTS.siteUser.password;

const withAdmin = <T>(fn: (s: ApiSession) => Promise<T>) => withAdminApi("e2e", fn, ADMIN_PASSWORD);

// ------------------------------------------------------------------ ajudantes deste spec

/** `POST /public/auth/login` pela API, com um par pré-sessão novo (R15a). */
async function publicLogin(
  req: APIRequestContext,
  username: string,
  password: string,
  headers: Record<string, string> = {},
) {
  const pre = await req.get("/api/v1/public/auth/csrf");
  expect(pre.status()).toBe(200);
  const { csrfToken } = (await pre.json()) as { csrfToken: string };
  return req.post("/api/v1/public/auth/login", {
    data: { username, password },
    headers: { Origin: ORIGIN, "X-CSRF-Token": csrfToken, ...headers },
  });
}

async function errorOf(res: { json(): Promise<unknown> }) {
  return ((await res.json()) as { error: { code: string; reason?: string } }).error;
}

/** Preenche e envia o login do site; devolve a resposta do `POST /public/auth/login`. */
async function submitSiteLogin(page: Page, username: string, password: string) {
  await page.getByLabel("Usuário", { exact: true }).fill(username);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  const pre = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/v1/public/auth/csrf" && r.request().method() === "GET",
  );
  const sent = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/v1/public/auth/login" && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  // a tela busca o token pré-sessão logo antes de enviar (T108)
  expect((await pre).status()).toBe(200);
  return sent;
}

/** Abre `#/p/rh`, segue "Entrar para ver a página", entra e volta à página RH. */
async function siteLoginToRh(page: Page, username: string, password: string) {
  await page.goto(RH_PATH);
  await page.getByRole("link", { name: "Entrar para ver a página" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Entrar no site" })).toBeVisible();
  const res = await submitSiteLogin(page, username, password);
  expect(res.status()).toBe(200);
  await expectRhVisible(page);
}

async function expectRhVisible(page: Page) {
  await expect(page.getByRole("heading", { level: 1, name: RH.title })).toBeVisible();
  await expect(page.getByText(RH.text)).toBeVisible();
}

/** O conteúdo restrito sumiu da tela (e do DOM): sem título, texto, imagem nem folha. */
async function expectRhGone(page: Page, timeout?: number) {
  const opts = timeout === undefined ? {} : { timeout };
  await expect(page.getByText(RH.text)).toHaveCount(0, opts);
  await expect(page.getByRole("heading", { name: RH.title })).toHaveCount(0, opts);
  await expect(page.getByRole("img", { name: RH.alt })).toHaveCount(0, opts);
}

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Navegação principal" });

/** Espera o casco (`/public/chrome`) na tela: o rodapé só aparece com ele. */
async function chromeLoaded(page: Page) {
  await expect(page.getByRole("contentinfo")).toBeVisible();
}

function siteSessions(userId: number): number {
  return (
    withDb("e2e", (db) =>
      db
        .prepare("SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ? AND channel = 'site'")
        .get(userId),
    ) as { n: number }
  ).n;
}

function clearSiteThrottle() {
  withDb("e2e", (db) => {
    db.prepare("DELETE FROM auth_login_attempts WHERE key LIKE 's:%'").run();
    db.prepare("DELETE FROM auth_lockouts WHERE key LIKE 's:%'").run();
  });
}

/** Despublica todas as páginas publicadas "somente com login" (o cenário 14 começa sem demanda). */
async function unpublishRestricted(s: ApiSession) {
  const ids = withDb("e2e", (db) =>
    db
      .prepare(
        `SELECT p.id FROM site_pages p JOIN site_page_versions v ON v.id = p.live_version_id
         WHERE v.login_only = 1`,
      )
      .all(),
  ) as Array<{ id: number }>;
  for (const { id } of ids) {
    const { version } = await api<{ version: number }>(s, "GET", `/site/pages/${id}`);
    await api(s, "POST", `/site/pages/${id}/unpublish`, { version });
  }
}

/**
 * O que os trechos de `page.evaluate` usam do navegador (o tsconfig do servidor não traz os tipos
 * de DOM). Só tipos: cada trecho roda no navegador e lê `globalThis` lá.
 */
interface BrowserGlobals {
  navigator: {
    clipboard: { writeText(text: string): Promise<void> };
    serviceWorker: { ready: Promise<unknown>; controller: unknown };
  };
  document: {
    dispatchEvent(event: unknown): boolean;
    querySelector(selector: string): { nonce?: string } | null;
  };
  location: { hash: string };
  localStorage: object;
  caches: {
    keys(): Promise<string[]>;
    open(name: string): Promise<{ keys(): Promise<Array<{ url: string }>> }>;
    match(
      url: string,
    ): Promise<{ headers: { get(name: string): string | null }; text(): Promise<string> } | undefined>;
  };
  Event: new (type: string) => unknown;
}

/** Navega pelo hash, sem recarregar (como um link do site). */
async function goHash(page: Page, hash: string) {
  await page.evaluate((h) => {
    (globalThis as unknown as BrowserGlobals).location.hash = h;
  }, hash);
}

/**
 * Publica o menu direto no banco: nova versão em `site_global_versions` e `site_globals` apontando
 * para ela, como faria `POST /site/globals/nav/publish`. Provisório: as rotas dos globais chegam
 * com a US3 (T115); depois dela, trocar por `publishGlobal(s, "nav", doc)` de helpers.ts.
 */
function publishNavInDb(doc: NavDoc) {
  const raw = JSON.stringify(navDocSchema.parse(doc));
  const at = new Date().toISOString();
  withDb("e2e", (db) => {
    const g = db.prepare("SELECT draft_rev FROM site_globals WHERE key = 'nav'").get() as {
      draft_rev: number;
    };
    const rev = g.draft_rev + 1;
    const { n } = db
      .prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM site_global_versions WHERE key = 'nav'")
      .get() as { n: number };
    const { id } = db
      .prepare(
        `INSERT INTO site_global_versions (key, number, doc, rev, created_by, created_at)
         VALUES ('nav', ?, ?, ?, NULL, ?) RETURNING id`,
      )
      .get(n, raw, rev, at) as { id: number };
    db.prepare(
      `UPDATE site_globals SET draft_doc = ?, draft_rev = ?, live_version_id = ?, live_rev = ?,
         version = version + 1, updated_at = ?, published_at = ? WHERE key = 'nav'`,
    ).run(raw, rev, id, rev, at, at);
  });
}

async function newTab(context: BrowserContext, path: string) {
  const tab = await context.newPage();
  await tab.goto(path);
  return tab;
}

// ------------------------------------------------------------------ preparação

test.beforeAll(async () => {
  // a senha do admin muda em outros specs: parte de uma temporária e define a deste spec
  const reset = runSetup("e2e", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";
  expect(temporary, reset.output).not.toBe("");
  const first = await apiLogin("e2e", E2E_ADMIN.username, temporary);
  try {
    await api(first, "POST", "/auth/password", { currentPassword: temporary, newPassword: ADMIN_PASSWORD });
  } finally {
    await first.request.dispose();
  }
  clearSiteThrottle();
  await withAdmin(async (s) => {
    users = (await seedAccounts(s)).users;
    await unpublishRestricted(s);
  });
});

// o banco do e2e é compartilhado entre os specs: o menu publicado aqui não pode vazar para os
// seguintes (ex.: site.spec.ts espera o site sem menu no cenário 1)
test.afterAll(() => {
  publishNavInDb({ v: 1, items: [] });
});

// ------------------------------------------------------------------ cenário 14

test("login do site desligado sem demanda e ligado pela página restrita (cenário 14)", async ({
  page,
  request,
}) => {
  // sem página "somente com login" publicada: a superfície de login não existe
  const off = await publicLogin(request, E2E_ACCOUNTS.author.username, E2E_ACCOUNTS.author.password);
  expect(off.status()).toBe(404);
  expect(await errorOf(off)).toMatchObject({ code: "not_found", reason: "site_login_disabled" });
  expect(siteSessions(users.author)).toBe(0);

  await page.goto("/#/");
  await chromeLoaded(page);
  await expect(page.getByRole("banner").getByRole("link", { name: "Entrar", exact: true })).toHaveCount(0);
  await page.goto("/#/entrar");
  await expect(page.getByRole("heading", { level: 1, name: "Página não encontrada" })).toBeVisible();

  // publica a "RH" (com uma imagem usada só nela) e a põe no menu
  let navItems: NavItem[] = [];
  await withAdmin(async (s) => {
    const image = await uploadImage(s, solidPng(120, 80, [201, 33, 77]));
    rhImageSrc = image.src;
    const rh = await publishPage(s, {
      title: RH.title,
      slug: RH.slug,
      loginOnly: true,
      doc: pageDoc([sectionNode([[textNode(RH.text), imageNode(image.id, RH.alt)]])]),
    });
    rhPageId = rh.id;
    navItems = [
      { id: nodeId("nav"), label: RH.navLabel, link: { kind: "page", pageId: rh.id } },
      { id: nodeId("nav"), label: "Portal", link: { kind: "url", href: "https://exemplo.gov.br" } },
    ];
  });
  publishNavInDb({ v: 1, items: navItems });

  const on = await publicLogin(request, E2E_ACCOUNTS.author.username, E2E_ACCOUNTS.author.password);
  expect(on.status()).toBe(200);
  const { csrfToken } = (await on.json()) as { csrfToken: string };
  const bye = await request.post("/api/v1/public/auth/logout", {
    headers: { Origin: ORIGIN, "X-CSRF-Token": csrfToken },
  });
  expect(bye.status()).toBe(204);
  expect(siteSessions(users.author)).toBe(0);
  await page.goto("/#/");
  await expect(page.getByRole("banner").getByRole("link", { name: "Entrar", exact: true })).toBeVisible();
});

// ------------------------------------------------------------------ cenário 12

test("página somente com login: menu, aviso, folha 404/no-store, colar a senha e sair em todas as abas (cenário 12)", async ({
  browser,
  request,
}) => {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  try {
    const page = await context.newPage();

    // anônimo: sem o item "RH" no menu e só o aviso de entrar, sem título nem conteúdo
    await page.goto("/#/");
    await chromeLoaded(page);
    await expect(mainNav(page).getByRole("link", { name: "Portal" })).toBeVisible();
    await expect(mainNav(page).getByRole("link", { name: RH.navLabel })).toHaveCount(0);
    await page.goto(RH_PATH);
    await expect(page.getByRole("heading", { level: 1, name: "Conteúdo para quem entrou" })).toBeVisible();
    await expect(page).toHaveTitle(`Conteúdo para quem entrou — ${SITE}`);
    await expectRhGone(page);
    await expect(page.locator('link[data-nx-sheet="page"]')).toHaveCount(0);
    // a imagem usada só na página restrita não sai sem sessão
    expect((await request.get(rhImageSrc)).status()).toBe(404);

    // login com a senha colada; campos com `autocomplete` (WCAG 3.3.8)
    await page.getByRole("link", { name: "Entrar para ver a página" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Entrar no site" })).toBeVisible();
    await expect(page).toHaveTitle(`Entrar no site — ${SITE}`);
    const user = page.getByLabel("Usuário", { exact: true });
    const pass = page.getByLabel("Senha", { exact: true });
    await expect(user).toHaveAttribute("autocomplete", "username");
    await expect(pass).toHaveAttribute("autocomplete", "current-password");
    await user.fill(E2E_ACCOUNTS.author.username);
    await page.evaluate(
      (p) => (globalThis as unknown as BrowserGlobals).navigator.clipboard.writeText(p),
      E2E_ACCOUNTS.author.password,
    );
    await pass.focus();
    await page.keyboard.press("ControlOrMeta+V");
    await expect(pass).toHaveValue(E2E_ACCOUNTS.author.password);
    const image = page.waitForResponse((r) => new URL(r.url()).pathname === rhImageSrc);
    const sent = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/public/auth/login");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    expect((await sent).status()).toBe(200);

    // com login: a página, o item de menu e o nome de quem entrou
    await expectRhVisible(page);
    await expect(page).toHaveTitle(`${RH.title} — ${SITE}`);
    await expect(page.getByRole("img", { name: RH.alt })).toBeVisible();
    await expect(mainNav(page).getByRole("link", { name: RH.navLabel })).toBeVisible();
    await expect(page.getByRole("banner")).toContainText(E2E_ACCOUNTS.author.displayName);
    const imageRes = await image;
    expect(imageRes.status()).toBe(200);
    expect(imageRes.headers()["cache-control"]).toContain("no-store");

    // a folha da página restrita: com sessão, `no-store`; sem sessão, `404`
    const sheet = await page.locator('link[data-nx-sheet="page"]').getAttribute("href");
    expect(sheet).toMatch(/^\/site-css\/page-/);
    const withSession = await page.request.get(sheet as string);
    expect(withSession.status()).toBe(200);
    expect(withSession.headers()["cache-control"]).toContain("no-store");
    expect((await request.get(sheet as string)).status()).toBe(404);

    // a mesma página aberta em outra aba; sair numa limpa a outra em até 1 s (FR-037c)
    const other = await newTab(context, RH_PATH);
    await expectRhVisible(other);
    const out = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/public/auth/logout");
    await page.getByRole("banner").getByRole("button", { name: "Sair" }).click();
    await expectRhGone(other, 1000);
    expect((await out).status()).toBe(204);
    await expectRhGone(page);
    for (const tab of [page, other]) {
      await expect(tab.getByRole("heading", { level: 1, name: "Conteúdo para quem entrou" })).toBeVisible();
      await expect(tab.locator('link[data-nx-sheet="page"]')).toHaveCount(0);
      await expect(mainNav(tab).getByRole("link", { name: RH.navLabel })).toHaveCount(0);
    }
    expect(siteSessions(users.author)).toBe(0);
  } finally {
    await context.close();
  }
});

// ------------------------------------------------------------------ cenário 53

test("login do site pela tela com o token pré-sessão e recusa de outra origem (cenário 53)", async ({
  page,
  request,
}) => {
  // pela tela: `GET /public/auth/csrf` antes do envio; depois, o cookie pré-sessão é apagado
  await page.goto("/#/entrar");
  const res = await submitSiteLogin(page, E2E_ACCOUNTS.siteUser.username, siteUserPassword);
  expect(res.status()).toBe(200);
  await expect(page.getByRole("banner")).toContainText(E2E_ACCOUNTS.siteUser.displayName);
  const cookies = await page.context().cookies();
  expect(cookies.filter((c) => c.name.includes("precsrf"))).toEqual([]);
  expect(cookies.some((c) => c.name.includes("nexhub_session"))).toBe(true);

  const before = siteSessions(users.siteUser);
  const csrfBefore = deniedAudits("auth.csrf");
  const originBefore = deniedAudits("auth.origin");
  const data = { username: E2E_ACCOUNTS.siteUser.username, password: siteUserPassword };
  // sem o token (origem certa): 403 csrf, antes de conferir a senha
  const noToken = await request.post("/api/v1/public/auth/login", { data, headers: { Origin: ORIGIN } });
  expect(noToken.status()).toBe(403);
  expect((await errorOf(noToken)).reason).toBe("csrf");
  expect(deniedAudits("auth.csrf")).toBe(csrfBefore + 1);
  // com o par certo, mas vindo de outro site: 403 pela origem (sem `reason`)
  const crossSite = await publicLogin(request, data.username, data.password, {
    Origin: "http://evil.example",
  });
  expect(crossSite.status()).toBe(403);
  expect((await errorOf(crossSite)).reason).toBeUndefined();
  expect(deniedAudits("auth.origin")).toBe(originBefore + 1);
  expect(siteSessions(users.siteUser)).toBe(before);
});

/** Quantos eventos `denied` da ação há na auditoria. */
function deniedAudits(action: string): number {
  return (
    withDb("e2e", (db) =>
      db
        .prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = ? AND outcome = 'denied'")
        .get(action),
    ) as { n: number }
  ).n;
}

// ------------------------------------------------------------------ cenário 13

test("login do site fora das faixas; painel recusado; Administrador recusado (cenário 13)", async ({
  page,
}) => {
  // simula "outra máquina": as faixas do painel deixam de incluir este endereço
  withDb("e2e", (db) =>
    db
      .prepare("UPDATE system_settings SET value = ?, version = version + 1 WHERE key = 'access.ipRanges'")
      .run(JSON.stringify([{ cidr: "203.0.113.0/24", description: "Outra rede" }])),
  );
  try {
    // Editor: o login do site funciona fora das faixas
    await siteLoginToRh(page, E2E_ACCOUNTS.editor.username, E2E_ACCOUNTS.editor.password);
    const session = (await (await page.request.get("/api/v1/public/auth/session")).json()) as {
      authenticated: boolean;
      csrfToken: string;
    };
    expect(session.authenticated).toBe(true);

    // o painel recusa pelo IP, mesmo com a sessão do site
    const panel = await page.context().newPage();
    const me = panel.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/auth/me");
    await panel.goto("/#/admin");
    expect((await me).status()).toBe(403);
    await expect(panel.getByRole("heading", { name: /^Olá,/ })).toHaveCount(0);
    await panel.close();

    // troca voluntária pelo site: só a obrigatória existe ali → 403
    const voluntary = await page.request.post("/api/v1/public/auth/password", {
      data: { currentPassword: E2E_ACCOUNTS.editor.password, newPassword: "outra-senha-qualquer-77" },
      headers: { Origin: ORIGIN, "X-CSRF-Token": session.csrfToken },
    });
    expect(voluntary.status()).toBe(403);

    // Administrador pelo site, com a senha certa: o mesmo 401 genérico, auditado, sem sessão
    const adminId = (
      withDb("e2e", (db) =>
        db.prepare("SELECT id FROM access_users WHERE username = ?").get(E2E_ADMIN.username),
      ) as {
        id: number;
      }
    ).id;
    const deniedBefore = adminDenials();
    const anon = await page.context().browser()?.newContext();
    expect(anon).toBeDefined();
    const adminPage = await (anon as BrowserContext).newPage();
    await adminPage.goto("/#/entrar");
    const res = await submitSiteLogin(adminPage, E2E_ADMIN.username, ADMIN_PASSWORD);
    expect(res.status()).toBe(401);
    await expect(adminPage.getByRole("alert")).toContainText("Usuário ou senha inválidos.");
    await anon?.close();
    expect(adminDenials()).toBe(deniedBefore + 1);
    expect(siteSessions(adminId)).toBe(0);
  } finally {
    const reset = runSetup("e2e", ["reset-ip-ranges", "--skip-service"]);
    expect(reset.status, reset.output).toBe(0);
  }

  // dentro das faixas, a sessão do site continua sem valer no painel: `/auth/me` → 401
  expect((await page.request.get("/api/v1/auth/me")).status()).toBe(401);
  clearSiteThrottle();
});

function adminDenials(): number {
  return (
    withDb("e2e", (db) =>
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM audit_events WHERE action = 'auth.login' AND outcome = 'denied'
           AND username = ? AND summary LIKE '%perfil_administrador%'`,
        )
        .get(E2E_ADMIN.username),
    ) as { n: number }
  ).n;
}

// ------------------------------------------------------------------ cenário 15

test("bloqueio do site separado do painel (cenário 15)", async ({ page, browser }) => {
  clearSiteThrottle();
  await page.goto("/#/entrar");
  for (let i = 1; i <= 5; i++) {
    const res = await submitSiteLogin(page, E2E_ACCOUNTS.editor.username, `errada-${i}-xyz-site`);
    expect(res.status()).toBe(401);
    await expect(page.getByLabel("Senha", { exact: true })).toHaveValue("");
    await expect(page.getByRole("alert")).toContainText("Usuário ou senha inválidos.");
  }
  // a 6ª, com a senha certa, é recusada pelo bloqueio do site
  const locked = await submitSiteLogin(page, E2E_ACCOUNTS.editor.username, E2E_ACCOUNTS.editor.password);
  expect(locked.status()).toBe(429);
  expect((await errorOf(locked)).code).toBe("locked");
  await expect(page.getByRole("alert")).toContainText("bloqueado temporariamente");
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeDisabled();

  // o painel não foi afetado (chave `u:` intacta)
  const panel = await browser.newContext();
  try {
    await login(await panel.newPage(), E2E_ACCOUNTS.editor.username, E2E_ACCOUNTS.editor.password);
  } finally {
    await panel.close();
  }
  clearSiteThrottle();
});

// ------------------------------------------------------------------ cenário 16

test("troca obrigatória de senha pelo site (cenário 16)", async ({ page }) => {
  const temporary = await withAdmin(
    async (s) =>
      (await api<{ temporaryPassword: string }>(s, "POST", `/users/${users.siteUser}/reset-password`))
        .temporaryPassword,
  );
  await page.goto(RH_PATH);
  await page.getByRole("link", { name: "Entrar para ver a página" }).click();
  expect((await submitSiteLogin(page, E2E_ACCOUNTS.siteUser.username, temporary)).status()).toBe(200);

  await expect(page.getByRole("heading", { level: 1, name: "Defina uma nova senha" })).toBeVisible();
  await expect(page).toHaveTitle(`Defina uma nova senha — ${SITE}`);
  await expectRhGone(page);
  const next = "abacaxi-dourado-no-cesto-64";
  await page.getByLabel("Senha atual", { exact: true }).fill(temporary);
  await page.getByLabel("Nova senha", { exact: true }).fill(next);
  await page.getByLabel("Confirmação", { exact: true }).fill(next);
  const sent = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/public/auth/password");
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  expect((await sent).status()).toBe(204);
  siteUserPassword = next;

  // depois da troca, a página aparece
  await expectRhVisible(page);
});

// ------------------------------------------------------------------ cenário 17

test("sessão expirada: o conteúdo some ao voltar à aba e na navegação (cenário 17)", async ({ page }) => {
  await siteLoginToRh(page, E2E_ACCOUNTS.author.username, E2E_ACCOUNTS.author.password);
  // expira por inatividade (mesmo efeito de esperar `idleMinutes`)
  withDb("e2e", (db) =>
    db
      .prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE user_id = ? AND channel = 'site'")
      .run("2000-01-01T00:00:00.000Z", users.author),
  );
  // volta à aba: a sessão é relida em `visibilitychange`
  await page.evaluate(() => {
    const w = globalThis as unknown as BrowserGlobals;
    w.document.dispatchEvent(new w.Event("visibilitychange"));
  });
  await expectRhGone(page);
  await expect(page.getByRole("heading", { level: 1, name: "Conteúdo para quem entrou" })).toBeVisible();
  await expect(page.getByText("Sua sessão terminou. Entre novamente.")).toBeVisible();
  await expect(page.locator('link[data-nx-sheet="page"]')).toHaveCount(0);

  // navegação: o menu já não traz a página restrita
  await goHash(page, "#/");
  await chromeLoaded(page);
  await expect(mainNav(page).getByRole("link", { name: RH.navLabel })).toHaveCount(0);
  await expect(page.getByRole("banner").getByRole("link", { name: "Entrar", exact: true })).toBeVisible();
});

test("conta desativada durante a leitura: o conteúdo some na próxima navegação (cenário 17)", async ({
  page,
}) => {
  await siteLoginToRh(page, E2E_ACCOUNTS.siteUser.username, siteUserPassword);
  const setStatus = (status: "active" | "disabled") =>
    withAdmin(async (s) => {
      const { version } = await api<{ version: number }>(s, "GET", `/users/${users.siteUser}`);
      await api(s, "PATCH", `/users/${users.siteUser}`, { status, version });
    });
  await setStatus("disabled");
  try {
    await goHash(page, "#/");
    await chromeLoaded(page);
    await expectRhGone(page);
    await expect(mainNav(page).getByRole("link", { name: RH.navLabel })).toHaveCount(0);
    await expect(page.getByRole("banner")).not.toContainText(E2E_ACCOUNTS.siteUser.displayName);
    await goHash(page, `#/p/${RH.slug}`);
    await expect(page.getByRole("heading", { level: 1, name: "Conteúdo para quem entrou" })).toBeVisible();
    await expectRhGone(page);
  } finally {
    await setStatus("active");
  }
});

test("sair limpa todas as abas em até 1 s (cenário 17, FR-037c)", async ({ context, page }) => {
  await siteLoginToRh(page, E2E_ACCOUNTS.author.username, E2E_ACCOUNTS.author.password);
  const tabs = [await newTab(context, RH_PATH), await newTab(context, RH_PATH)];
  for (const tab of tabs) await expectRhVisible(tab);
  await page.getByRole("banner").getByRole("button", { name: "Sair" }).click();
  for (const tab of tabs) await expectRhGone(tab, 1000);
  for (const tab of [page, ...tabs])
    await expect(tab.getByRole("heading", { level: 1, name: "Conteúdo para quem entrou" })).toBeVisible();
});

// ------------------------------------------------------------------ cenário 18

test("app instalado sem rede: só o casco no Cache Storage e o nonce do casco offline (cenário 18)", async ({
  page,
  context,
}) => {
  const csp: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) csp.push(m.text());
  });
  // imagem e folha da página restrita chegam com `no-store`
  const restricted: Array<{ path: string; cache: string }> = [];
  page.on("response", (r) => {
    const path = new URL(r.url()).pathname;
    if (path === rhImageSrc || path.startsWith("/site-css/page-"))
      restricted.push({ path, cache: r.headers()["cache-control"] ?? "" });
  });

  await siteLoginToRh(page, E2E_ACCOUNTS.author.username, E2E_ACCOUNTS.author.password);
  await expect(page.getByRole("img", { name: RH.alt })).toBeVisible();
  await page.evaluate(async () => {
    await (globalThis as unknown as BrowserGlobals).navigator.serviceWorker.ready;
  });
  // a página passa a ser controlada pelo service worker
  await page.reload();
  await expectRhVisible(page);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean((globalThis as unknown as BrowserGlobals).navigator.serviceWorker.controller),
      ),
    )
    .toBe(true);
  expect(restricted.some((r) => r.path === rhImageSrc)).toBe(true);
  expect(restricted.some((r) => r.path.startsWith("/site-css/page-"))).toBe(true);
  for (const r of restricted) expect(r.cache, r.path).toContain("no-store");

  await page.getByRole("banner").getByRole("button", { name: "Sair" }).click();
  await expectRhGone(page);

  await context.setOffline(true);
  try {
    await page.reload();
    // FR-041: o nome guardado e o aviso de que está sem conexão; nada da página restrita
    await expect(page.getByRole("banner")).toContainText(SITE);
    await expect(page.getByRole("heading", { level: 1, name: "Sem conexão" })).toBeVisible();
    await expectRhGone(page);

    const stored = await page.evaluate(async () => {
      const w = globalThis as unknown as BrowserGlobals;
      const entries: string[] = [];
      const names = await w.caches.keys();
      for (const name of names) {
        const cache = await w.caches.open(name);
        for (const req of await cache.keys()) entries.push(new URL(req.url).pathname);
      }
      const shell = await w.caches.match("/");
      return {
        names,
        entries,
        csp: shell?.headers.get("Content-Security-Policy") ?? "",
        html: shell ? await shell.text() : "",
        nonce: w.document.querySelector("script[nonce]")?.nonce ?? "",
        local: Object.keys(w.localStorage),
      };
    });
    // Cache Storage só com o casco: nenhuma página, imagem, folha gerada, `/api` nem painel
    expect(stored.names.length).toBeGreaterThan(0);
    for (const name of stored.names) expect(name).toMatch(/^nexhub-shell-/);
    expect(stored.entries).toContain("/");
    expect(stored.entries.filter((p) => /^\/(api|media|site-css)\//.test(p))).toEqual([]);
    expect(stored.entries.filter((p) => /admin|Page-|ui-/.test(p))).toEqual([]);
    // armazenamento local: só o nome do site (R16)
    expect(stored.local).toEqual(["nexhub.site.name"]);
    // o casco offline roda com o nonce guardado junto do cabeçalho CSP
    const nonce = /'nonce-([^']+)'/.exec(stored.csp)?.[1] ?? "";
    expect(nonce).not.toBe("");
    expect(stored.html).toContain(`nonce="${nonce}"`);
    expect(stored.nonce).toBe(nonce);
    expect(csp).toEqual([]);
  } finally {
    await context.setOffline(false);
  }
});

// ------------------------------------------------------------------ cenário 50

test("sair depois de despublicar a última página restrita (cenário 50)", async ({ page }) => {
  await siteLoginToRh(page, E2E_ACCOUNTS.author.username, E2E_ACCOUNTS.author.password);
  // em "outra máquina", a RH é despublicada: não sobra demanda de login
  await withAdmin(async (s) => {
    const { version } = await api<{ version: number }>(s, "GET", `/site/pages/${rhPageId}`);
    await api(s, "POST", `/site/pages/${rhPageId}/unpublish`, { version });
  });

  const out = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/public/auth/logout");
  await page.getByRole("banner").getByRole("button", { name: "Sair" }).click();
  expect((await out).status()).toBe(204);
  expect(siteSessions(users.author)).toBe(0);
  await expectRhGone(page);

  const session = await page.request.get("/api/v1/public/auth/session");
  expect(session.status()).toBe(200);
  expect(await session.json()).toEqual({ authenticated: false });
  // só o login fica desligado
  const off = await publicLogin(page.request, E2E_ACCOUNTS.author.username, E2E_ACCOUNTS.author.password);
  expect(off.status()).toBe(404);
  expect((await errorOf(off)).reason).toBe("site_login_disabled");
  await page.goto("/#/");
  await chromeLoaded(page);
  await expect(page.getByRole("banner").getByRole("link", { name: "Entrar", exact: true })).toHaveCount(0);
});
