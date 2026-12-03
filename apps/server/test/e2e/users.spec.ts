import { expect, test } from "@playwright/test";
import { E2E_ADMIN } from "./env.ts";
import { login, runSetup, submitLogin } from "./helpers.ts";

// Checkpoint da US3 (quickstart 9): pelo painel, o administrador cria um perfil só com "ver
// usuários", cadastra uma pessoa com ele, e essa pessoa lista os usuários mas não altera nada.
// Roda depois de auth.spec.ts, que troca a senha do admin: aqui ela é redefinida pelo setup.

test.describe.configure({ mode: "serial" });

const ADMIN_PASSWORD = "maracuja-na-varanda-31";
const READER = {
  username: "leitor.e2e",
  name: "Lia Leitora",
  initial: "senha-inicial-do-leitor-1",
  final: "abacate-maduro-na-mesa-5",
};

test.beforeAll(() => {
  // estado conhecido: a senha do admin muda em auth.spec.ts, então é redefinida aqui
  const reset = runSetup("e2e", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1];
  expect(temporary, reset.output).toBeTruthy();
  process.env.E2E_ADMIN_TEMP = temporary;
});

test("o administrador cria um perfil só de leitura e um usuário com ele", async ({ page }) => {
  // troca obrigatória depois da redefinição
  await page.goto("/#/admin");
  await submitLogin(page, E2E_ADMIN.username, process.env.E2E_ADMIN_TEMP ?? "");
  await page.getByRole("textbox", { name: "Senha atual" }).fill(process.env.E2E_ADMIN_TEMP ?? "");
  await page.getByRole("textbox", { name: "Nova senha" }).fill(ADMIN_PASSWORD);
  await page.getByRole("textbox", { name: "Confirmação" }).fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  await expect(page.getByRole("heading", { name: /^Olá,/ })).toBeVisible();

  // perfil novo começa sem permissões; marca só "Usuários: Ver = Todos"
  await page.getByRole("link", { name: "Perfis e permissões" }).click();
  await page.getByRole("button", { name: "Novo perfil" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Leitor de usuários");
  await page.getByRole("button", { name: "Criar e editar permissões" }).click();
  await expect(page.getByRole("heading", { name: "Perfil: Leitor de usuários" })).toBeVisible();
  await page.getByRole("combobox", { name: "Usuários: Ver" }).selectOption("all");
  await page.getByRole("button", { name: "Salvar perfil" }).click();
  await expect(page.getByText("Perfil salvo", { exact: true })).toBeVisible();

  // usuário com esse perfil
  await page.getByRole("link", { name: "Usuários" }).click();
  await page.getByRole("button", { name: "Novo usuário" }).click();
  await expect(page.getByRole("heading", { name: "Novo usuário" })).toBeVisible();
  await page.getByRole("textbox", { name: "Usuário", exact: true }).fill(READER.username);
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill(READER.name);
  await page.getByRole("combobox", { name: "Perfil" }).click();
  await page.getByRole("option", { name: "Leitor de usuários" }).click();
  await page.getByRole("textbox", { name: "Senha inicial" }).fill(READER.initial);
  await page.getByRole("button", { name: "Criar usuário" }).click();
  await expect(page.getByRole("heading", { name: READER.name })).toBeVisible();
  await expect(page.getByText("Usuário criado", { exact: true })).toBeVisible();
});

test("quem tem só 'ver usuários' lista, mas não altera (checkpoint US3)", async ({ page }) => {
  await page.goto("/#/admin");
  await submitLogin(page, READER.username, READER.initial);
  // conta nova exige senha própria no primeiro acesso
  await page.getByRole("textbox", { name: "Senha atual" }).fill(READER.initial);
  await page.getByRole("textbox", { name: "Nova senha" }).fill(READER.final);
  await page.getByRole("textbox", { name: "Confirmação" }).fill(READER.final);
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  await expect(page.getByRole("heading", { name: `Olá, ${READER.name}` })).toBeVisible();

  const menu = page.getByRole("navigation", { name: "Menu do painel" });
  await expect(menu.getByRole("link")).toHaveText(["Início", "Usuários"]);

  await menu.getByRole("link", { name: "Usuários" }).click();
  await expect(page.getByRole("link", { name: E2E_ADMIN.displayName })).toBeVisible();
  await expect(page.getByRole("button", { name: "Novo usuário" })).toHaveCount(0);

  await page.getByRole("link", { name: READER.name }).click();
  await expect(page.getByRole("heading", { name: READER.name })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Nome", exact: true })).toHaveAttribute("readonly", "");
  for (const name of ["Salvar alterações", "Desativar", "Gerar senha temporária", "Excluir"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }

  // telas sem permissão: aviso, e a API recusa do mesmo jeito
  await page.goto("/#/admin/perfis");
  await expect(page.getByText("Você não tem permissão para acessar esta tela.")).toBeVisible();
  const csrf = (await (await page.request.get("/api/v1/auth/me")).json()).csrfToken as string;
  const patch = await page.request.patch("/api/v1/users/1", {
    data: { displayName: "Invasor", version: 1 },
    // com CSRF e origem válidos: o 403 vem da falta de permissão, não da proteção de origem
    headers: { "x-csrf-token": csrf, origin: new URL(page.url()).origin },
  });
  expect(patch.status()).toBe(403);
  expect((await patch.json()).error.code).toBe("forbidden");
});

test("administrador continua entrando com a senha nova", async ({ page }) => {
  await login(page, E2E_ADMIN.username, ADMIN_PASSWORD);
});
