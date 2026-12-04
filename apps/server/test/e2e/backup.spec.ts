import { expect, type Page, test } from "@playwright/test";
import { E2E_ADMIN, E2E_BACKUP_PASSWORD } from "./env.ts";
import { login, runSetup, submitLogin } from "./helpers.ts";

// Checkpoint da US4 (quickstart 11–13) contra o pacote instalado: backup pelo painel → excluir um
// usuário → restaurar → o usuário volta; arquivo inválido e senha errada são recusados sem efeito.
// Roda depois de auth.spec.ts (que troca a senha do admin): a senha é redefinida pelo setup.

test.describe.configure({ mode: "serial" });

const ADMIN_PASSWORD = "carambola-no-telhado-58";
const VICTIM = "carlos.e2e";

async function api(page: Page) {
  const me = await (await page.request.get("/api/v1/auth/me")).json();
  // escrita pela API exige o token CSRF e a origem do painel (o request do Playwright não a envia)
  return { headers: { "x-csrf-token": me.csrfToken as string, origin: new URL(page.url()).origin } };
}

test.beforeAll(() => {
  const reset = runSetup("e2e", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  process.env.E2E_BACKUP_TEMP = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";
});

test("gera backup pelo painel, exclui um usuário e restaura: o usuário volta", async ({ page }) => {
  test.setTimeout(120_000);
  const temporary = process.env.E2E_BACKUP_TEMP ?? "";
  await page.goto("/#/admin");
  await submitLogin(page, E2E_ADMIN.username, temporary);
  await page.getByRole("textbox", { name: "Senha atual" }).fill(temporary);
  await page.getByRole("textbox", { name: "Nova senha" }).fill(ADMIN_PASSWORD);
  await page.getByRole("textbox", { name: "Confirmação" }).fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  await expect(page.getByRole("heading", { name: /^Olá,/ })).toBeVisible();

  // usuário que existirá no backup
  const { headers } = await api(page);
  const roles = await (await page.request.get("/api/v1/users/role-options")).json();
  const editor = roles.items.find((r: { isSystem: boolean }) => !r.isSystem);
  const created = await page.request.post("/api/v1/users", {
    headers,
    data: {
      username: VICTIM,
      displayName: "Carlos E2E",
      roleId: editor.id,
      password: "senha-do-carlos-e2e-1",
    },
  });
  expect(created.status()).toBe(201);
  const victim = await created.json();

  await page.getByRole("link", { name: "Backups" }).click();
  await expect(page.getByRole("heading", { name: "Backups" })).toBeVisible();
  await page.getByRole("button", { name: "Gerar backup agora" }).click();
  await expect(page.getByRole("cell", { name: "Concluído" }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Verificado", { exact: true }).first()).toBeVisible();

  // depois do backup: o usuário é excluído
  const removed = await page.request.delete(`/api/v1/users/${victim.id}`, { headers });
  expect(removed.status()).toBe(204);

  // senha errada: recusada, nada muda e o site segue no ar (o backup restaurado é o manual
  // gerado acima, não outro que esteja na lista)
  await page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: "Manual", exact: true }) })
    .getByRole("button", { name: /^Restaurar backup de/ })
    .click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Digite RESTAURAR para confirmar" }).fill("RESTAURAR");
  await dialog.getByLabel("Senha de backup").fill("nao-e-a-senha-de-backup");
  await dialog.getByRole("button", { name: "Restaurar" }).click();
  await expect(dialog.getByText("Senha de backup incorreta.").first()).toBeVisible();

  // senha certa: restauração em andamento, depois todos entram de novo
  await dialog.getByLabel("Senha de backup").fill(E2E_BACKUP_PASSWORD);
  await dialog.getByRole("button", { name: "Restaurar" }).click();
  await expect(page.getByText("Restauração em andamento")).toBeVisible();

  // o painel percebe o fim da restauração sozinho: as sessões caíram, volta ao login
  await expect(page.getByRole("heading", { name: "Entrar no painel" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Sua sessão terminou. Entre novamente.")).toBeVisible();
  await submitLogin(page, E2E_ADMIN.username, ADMIN_PASSWORD);
  await expect(page.getByRole("heading", { name: /^Olá,|^Backups$/ })).toBeVisible();
  await page.getByRole("link", { name: "Usuários" }).click();
  await expect(page.getByRole("link", { name: "Carlos E2E" })).toBeVisible();

  // o backup de segurança aparece na lista
  await page.getByRole("link", { name: "Backups" }).click();
  await expect(page.getByRole("cell", { name: "Segurança (antes de restaurar)" })).toBeVisible();
});

test("arquivo que não é backup é recusado sem efeito", async ({ page }) => {
  await login(page, E2E_ADMIN.username, ADMIN_PASSWORD);
  await page.getByRole("link", { name: "Backups" }).click();
  const rows = page.getByRole("row");
  await expect(rows.nth(1)).toBeVisible();
  const before = await rows.count();
  await page.locator('input[type="file"]').setInputFiles({
    name: "falso.nxbk",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("isto não é um backup da intranet"),
  });
  await expect(page.getByRole("alert").filter({ hasText: /não é um backup válido/ })).toBeVisible();
  await expect(rows).toHaveCount(before);
});
