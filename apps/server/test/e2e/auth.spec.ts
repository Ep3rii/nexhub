import { expect, test } from "@playwright/test";
import { E2E_ADMIN, SUITES } from "./env.ts";
import { login, runSetup, submitLogin, withDb } from "./helpers.ts";

// Checkpoint da US2 (quickstart 6–8) contra o pacote instalado pelo setup.mjs. Os testes rodam em
// ordem e compartilham o servidor: a senha do administrador muda no meio do caminho.

test.describe.configure({ mode: "serial" });

const NEW_PASSWORD = "jabuticaba-no-quintal-77";
let password = E2E_ADMIN.password;

test("entra, vê o painel de administrador e sai", async ({ page }) => {
  await page.goto("/#/admin");
  await expect(page).toHaveTitle("Entrar · Painel");
  await expect(page.getByRole("note")).toContainText("Conexão sem criptografia");

  await submitLogin(page, E2E_ADMIN.username, "senha-errada-123");
  await expect(page.getByRole("alert")).toContainText("Usuário ou senha inválidos.");
  await expect(page.getByRole("textbox", { name: "Senha" })).toHaveValue("");

  await submitLogin(page, E2E_ADMIN.username, password);
  await expect(page.getByRole("heading", { name: `Olá, ${E2E_ADMIN.displayName}` })).toBeVisible();
  const menu = page.getByRole("navigation", { name: "Menu do painel" });
  await expect(menu.getByRole("link")).toHaveText([
    "Início",
    "Páginas",
    // o contador da fila de revisão (T077) só aparece com páginas aguardando
    /^Aguardando publicação/,
    "Imagens",
    "Menu",
    "Layout",
    "Departamentos",
    "Sistemas",
    "Categorias",
    "Planilhas (CSV)",
    "Visibilidade dos campos",
    "Usuários",
    "Perfis e permissões",
    "Áreas",
    "Backups",
    "Auditoria",
    "Configurações",
  ]);

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page.getByRole("heading", { name: "Entrar no painel" })).toBeVisible();
  expect((await page.request.get("/api/v1/auth/me")).status()).toBe(401);
});

test("login pela API exige o token pré-sessão e recusa outra origem (T051, quickstart 53)", async ({
  page,
}) => {
  const data = { username: E2E_ADMIN.username, password };
  // sem o token (com a origem certa): 403 csrf, antes de conferir a senha
  const noToken = await page.request.post("/api/v1/auth/login", {
    data,
    headers: { Origin: `http://localhost:${SUITES.e2e.port}` },
  });
  expect(noToken.status()).toBe(403);
  expect(((await noToken.json()) as { error: { reason?: string } }).error.reason).toBe("csrf");

  // com o par certo, mas vindo de outro site: 403 pela origem (sem `reason`)
  const pre = await page.request.get("/api/v1/auth/csrf");
  expect(pre.status()).toBe(200);
  const { csrfToken } = (await pre.json()) as { csrfToken: string };
  const crossSite = await page.request.post("/api/v1/auth/login", {
    data,
    headers: { Origin: "http://evil.example", "X-CSRF-Token": csrfToken },
  });
  expect(crossSite.status()).toBe(403);
  expect(((await crossSite.json()) as { error: { reason?: string } }).error.reason).toBeUndefined();
  expect((await page.request.get("/api/v1/auth/me")).status()).toBe(401);
});

test("trocar a senha num navegador encerra a sessão do outro (cenário 7)", async ({ browser }) => {
  const a = await browser.newContext();
  const b = await browser.newContext();
  const pageA = await a.newPage();
  const pageB = await b.newPage();
  await login(pageA, E2E_ADMIN.username, password);
  await login(pageB, E2E_ADMIN.username, password);

  await pageA.getByRole("link", { name: "Trocar senha" }).click();
  await expect(pageA.getByText("0 de 12 caracteres.")).toBeVisible();
  await pageA.getByRole("textbox", { name: "Senha atual" }).fill(password);
  await pageA.getByRole("textbox", { name: "Nova senha" }).fill(NEW_PASSWORD);
  await pageA.getByRole("textbox", { name: "Confirmação" }).fill(NEW_PASSWORD);
  await pageA.getByRole("button", { name: "Salvar nova senha" }).click();
  await expect(pageA.getByText("Senha alterada", { exact: true })).toBeVisible();
  password = NEW_PASSWORD;

  // o outro navegador perde a sessão na próxima ação
  await pageB.getByRole("link", { name: "Configurações" }).click();
  await expect(pageB.getByText("Sua sessão terminou. Entre novamente.")).toBeVisible();
  await submitLogin(pageB, E2E_ADMIN.username, password);
  await expect(pageB.getByRole("heading", { name: "Configurações" })).toBeVisible();

  // a sessão de quem trocou continua valendo
  await pageA.reload();
  await expect(pageA.getByRole("heading", { name: /^Olá,/ })).toBeVisible();
  await a.close();
  await b.close();
});

test("configurações: salva parâmetros e recusa faixas que bloqueariam quem salva", async ({ page }) => {
  await login(page, E2E_ADMIN.username, password);
  await page.getByRole("link", { name: "Configurações" }).click();

  const idle = page.getByRole("spinbutton", { name: /inatividade/ });
  await idle.fill("60");
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(page.getByText("Parâmetros de segurança salvos", { exact: true })).toBeVisible();
  const saved = withDb("e2e", (db) =>
    db.prepare("SELECT value FROM system_settings WHERE key = 'security.params'").get(),
  ) as { value: string };
  expect(JSON.parse(saved.value).idleMinutes).toBe(60);

  await page.getByRole("tab", { name: "Acesso ao painel" }).click();
  const panel = page.getByRole("tabpanel", { name: "Acesso ao painel" });
  for (const name of ["Remover faixa 2", "Remover faixa 1"])
    await panel.getByRole("button", { name }).click();
  await panel.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("bloqueariam o seu próprio acesso");
});

test("fora das faixas o painel é recusado e o site continua; reset-ip-ranges restaura (cenário 8)", async ({
  page,
}) => {
  // simula "outra máquina": as faixas deixam de incluir este endereço
  withDb("e2e", (db) =>
    db
      .prepare("UPDATE system_settings SET value = ?, version = version + 1 WHERE key = 'access.ipRanges'")
      .run(JSON.stringify([{ cidr: "203.0.113.0/24", description: "Outra rede" }])),
  );

  expect((await page.request.get("/api/v1/auth/me")).status()).toBe(403);
  expect((await page.request.get("/api/v1/health")).status()).toBe(200);
  // o site público não passa pelas faixas (o nome do site entra na página com a US6)
  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const denied = withDb("e2e", (db) =>
    db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'access.ip_denied'").get(),
  ) as { n: number };
  expect(denied.n).toBeGreaterThan(0);

  const reset = runSetup("e2e", ["reset-ip-ranges", "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  await login(page, E2E_ADMIN.username, password);
});

test("bloqueio após tentativas erradas, com contagem e auditoria (cenário 6)", async ({ page }) => {
  // começa do zero: o cenário conta 5 erradas seguidas
  withDb("e2e", (db) => db.exec("DELETE FROM auth_login_attempts; DELETE FROM auth_lockouts;"));
  await page.goto("/#/admin");
  for (let i = 1; i <= 5; i++) {
    await submitLogin(page, E2E_ADMIN.username, `errada-${i}-xyz`);
    // a resposta chegou quando a senha é apagada do campo
    await expect(page.getByRole("textbox", { name: "Senha" })).toHaveValue("");
    await expect(page.getByRole("alert")).toContainText("Usuário ou senha inválidos.");
  }
  // a 6ª é recusada pelo bloqueio, mesmo com a senha certa
  await submitLogin(page, E2E_ADMIN.username, password);
  await expect(page.getByRole("alert")).toContainText("bloqueado temporariamente");
  await expect(page.getByRole("alert")).toContainText(/Tente novamente em \d+ min/);
  await expect(page.getByRole("button", { name: "Entrar" })).toBeDisabled();

  const locked = withDb("e2e", (db) =>
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'auth.login' AND outcome = 'denied' AND summary LIKE '%locked%'",
      )
      .get(),
  ) as { n: number };
  expect(locked.n).toBe(1);

  // recuperação local: senha temporária desfaz o bloqueio da conta e exige troca no login
  const reset = runSetup("e2e", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";

  await page.reload();
  await submitLogin(page, E2E_ADMIN.username, temporary);
  await expect(page.getByRole("heading", { name: "Defina uma nova senha" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Menu do painel" })).toHaveCount(0);
});
