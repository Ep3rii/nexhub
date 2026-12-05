import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { E2E_ADMIN } from "../e2e/env.ts";
import {
  ALL_BLOCKS_SLUG,
  type ApiSession,
  api,
  apiLogin,
  createCommonProfile,
  E2E_PROFILES,
  publishAllBlocksPage,
  publishPage,
  runSetup,
  withAdminApi,
} from "../e2e/helpers.ts";

// Acessibilidade do site público (T103; FR-042, SC-006): axe nas regras WCAG 2.x A/AA, até a
// 2.2 AA, nas três larguras do projeto (390, 768 e 1280 px; env.ts, `A11Y_PROJECTS`), sobre a
// página inicial, a página de referência "todos os blocos" (SC-005), o 404, o aviso de página
// "somente com login", o login do site e a troca obrigatória de senha pelo site.
//
// Os dados vêm dos ajudantes de T045, que são idempotentes: o mesmo spec roda nas três larguras
// sobre a mesma instalação. A conta da troca de senha é própria de cada largura (a troca
// obrigatória muda o estado da conta) e recebe uma senha temporária nova a cada execução.

test.describe.configure({ mode: "serial" });

/** Endereço da página "somente com login" usada no aviso e no login do site. */
const RESTRICTED_SLUG = "restrita-a11y";
const RESTRICTED_TITLE = "Restrita a11y";

async function expectNoViolations(page: Page, label: string) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const summary = result.violations.map((v) => ({
    regra: v.id,
    impacto: v.impact,
    alvos: v.nodes.map((n) => n.target.join(" ")),
  }));
  expect(summary, `violações de acessibilidade em ${label}`).toEqual([]);
}

/** Largura do projeto atual ("390", "768" ou "1280"), para nomes próprios de cada largura. */
function widthOf(info: TestInfo): string {
  return info.project.name.replace(/^chromium-/, "");
}

/**
 * Sessão do administrador pela API. O admin.spec.ts (só na largura de computador, antes deste
 * arquivo) termina com a senha do administrador temporária; nesse caso, a recuperação local dá
 * uma senha temporária nova e a troca obrigatória volta à senha da instalação de teste.
 */
async function adminSession<T>(fn: (s: ApiSession) => Promise<T>): Promise<T> {
  let ready = false;
  try {
    const s = await apiLogin("a11y", E2E_ADMIN.username, E2E_ADMIN.password);
    ready = !s.mustChangePassword;
    await s.request.dispose();
  } catch {
    // senha temporária pendente (login recusado): segue para a recuperação abaixo
  }
  if (ready) return withAdminApi("a11y", fn);
  const reset = runSetup("a11y", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";
  const own = await apiLogin("a11y", E2E_ADMIN.username, temporary);
  try {
    await api(own, "POST", "/auth/password", { currentPassword: temporary, newPassword: E2E_ADMIN.password });
  } finally {
    await own.request.dispose();
  }
  return withAdminApi("a11y", fn);
}

/**
 * Conta comum (sem acesso ao painel) com troca obrigatória pendente: cria se faltar e gera uma
 * senha temporária nova (`POST /users/:id/reset-password`). Devolve o usuário e a senha.
 */
async function pendingChangeAccount(
  s: ApiSession,
  width: string,
): Promise<{ username: string; password: string }> {
  const username = `troca.site.a11y.${width}`;
  const { items } = await api<{ items: Array<{ id: number; username: string }> }>(
    s,
    "GET",
    `/users?q=${encodeURIComponent(username)}&pageSize=100`,
  );
  let id = items.find((u) => u.username === username)?.id;
  if (id === undefined) {
    const options = await api<{ items: Array<{ id: number; name: string }> }>(
      s,
      "GET",
      "/users/role-options",
    );
    const role = options.items.find((r) => r.name === E2E_PROFILES.common);
    if (!role) throw new Error(`a11y: perfil "${E2E_PROFILES.common}" não existe`);
    id = (
      await api<{ id: number }>(s, "POST", "/users", {
        username,
        displayName: `Troca de senha ${width}`,
        roleId: role.id,
        password: `inicial-troca-de-senha-${width}-a11y`,
      })
    ).id;
  }
  const { temporaryPassword } = await api<{ temporaryPassword: string }>(
    s,
    "POST",
    `/users/${id}/reset-password`,
  );
  return { username, password: temporaryPassword };
}

let pending: { username: string; password: string };

test.beforeAll(async () => {
  const width = widthOf(test.info());
  pending = await adminSession(async (s) => {
    await createCommonProfile(s);
    await publishAllBlocksPage(s);
    // página "somente com login": liga o login do site (demanda, research R15) e dá o aviso.
    // Menu, cabeçalho e rodapé ficam os da semente (as rotas de globais entram na US3)
    await publishPage(s, { title: RESTRICTED_TITLE, slug: RESTRICTED_SLUG, loginOnly: true });
    return pendingChangeAccount(s, width);
  });
});

/**
 * Abre o menu principal quando ele está recolhido no botão "Menu" (contêiner estreito) e o
 * primeiro grupo do menu, se houver. Sem menu exibível, devolve `false`.
 */
async function openMenu(page: Page): Promise<boolean> {
  const nav = page.getByRole("navigation", { name: "Navegação principal" });
  if ((await nav.count()) === 0) return false;
  const toggle = nav.getByRole("button", { name: "Menu", exact: true });
  if (await toggle.isVisible()) {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  }
  const group = nav
    .locator("button[aria-expanded]")
    .filter({ hasNotText: /^Menu$/ })
    .first();
  if ((await group.count()) > 0 && (await group.isVisible())) {
    await group.click();
    await expect(group).toHaveAttribute("aria-expanded", "true");
  }
  return true;
}

test("página inicial (e o menu aberto, se houver) sem violações", async ({ page }) => {
  await page.goto("/#/");
  // o conteúdo da semente já na tela (não "Carregando…", 404 nem "Sem conexão", que também têm h1)
  await expect(page.getByText("Bem-vindo ao Nexhub. Em breve, mais conteúdo por aqui.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectNoViolations(page, "site: página inicial");

  // o menu da semente é vazio (e não aparece); com itens publicados (US3), abre e passa no axe
  if (await openMenu(page)) await expectNoViolations(page, "site: página inicial com o menu aberto");
});

test("página de referência com todos os blocos sem violações", async ({ page }) => {
  await page.goto(`/#/p/${ALL_BLOCKS_SLUG}`);
  await expect(page.getByRole("heading", { level: 1, name: "Todos os blocos" })).toBeVisible();
  await expectNoViolations(page, "site: todos os blocos");
});

test("página não encontrada sem violações", async ({ page }) => {
  await page.goto("/#/p/nao-existe-a11y");
  await expect(page.getByRole("heading", { level: 1, name: "Página não encontrada" })).toBeVisible();
  await expectNoViolations(page, "site: 404 de endereço inexistente");

  await page.goto("/#/qualquer/coisa");
  await expect(page.getByRole("heading", { level: 1, name: "Página não encontrada" })).toBeVisible();
  await expectNoViolations(page, "site: 404 de rota inexistente");
});

test("aviso de página somente com login sem violações", async ({ page }) => {
  await page.goto(`/#/p/${RESTRICTED_SLUG}`);
  await expect(page.getByRole("heading", { level: 1, name: "Conteúdo para quem entrou" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Entrar para ver a página" })).toBeVisible();
  await expectNoViolations(page, "site: aviso de login");
});

test("login do site sem violações, inclusive com erro", async ({ page }) => {
  await page.goto(`/#/entrar?volta=${encodeURIComponent(`/p/${RESTRICTED_SLUG}`)}`);
  await expect(page.getByRole("heading", { level: 1, name: "Entrar no site" })).toBeVisible();
  await expect(page.getByText("Administradores entram pelo painel, não pelo site.")).toBeVisible();
  await expectNoViolations(page, "site: login");

  await page.getByLabel("Usuário", { exact: true }).fill("ninguem.a11y");
  await page.getByLabel("Senha", { exact: true }).fill("senha-errada-a11y-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Usuário ou senha inválidos.");
  await expectNoViolations(page, "site: login com erro");
});

test("troca obrigatória de senha pelo site sem violações, inclusive com erro", async ({ page }) => {
  await page.goto("/#/entrar");
  await expect(page.getByRole("heading", { level: 1, name: "Entrar no site" })).toBeVisible();
  await page.getByLabel("Usuário", { exact: true }).fill(pending.username);
  await page.getByLabel("Senha", { exact: true }).fill(pending.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Defina uma nova senha" })).toBeVisible();
  await expectNoViolations(page, "site: troca obrigatória de senha");

  await page.getByLabel("Senha atual", { exact: true }).fill(pending.password);
  await page.getByLabel("Nova senha", { exact: true }).fill("uma-frase-bem-longa-a11y-1");
  await page.getByLabel("Confirmação", { exact: true }).fill("outra-frase-bem-longa-a11y-2");
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  await expect(page.getByRole("alert")).toContainText("A confirmação não confere com a nova senha.");
  await expectNoViolations(page, "site: troca obrigatória de senha com erro");
});
