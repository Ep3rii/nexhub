import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { E2E_ADMIN } from "../e2e/env.ts";
import { login, runSetup, submitLogin } from "../e2e/helpers.ts";

// Acessibilidade das telas do painel (SC-009, T110): axe nas regras WCAG 2.1 A/AA e navegação
// por teclado. Cada tela nova do painel entra nesta lista.

test.describe.configure({ mode: "serial" });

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

test("site público: início e página não encontrada sem violações", async ({ page }) => {
  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectNoViolations(page, "site público: início");
  await page.goto("/#/nao-existe");
  await expect(page.getByRole("heading", { name: "Página não encontrada" })).toBeVisible();
  await expectNoViolations(page, "site público: não encontrada");
});

test("login: sem violações, foco no usuário e ordem de tabulação", async ({ page }) => {
  await page.goto("/#/admin");
  await expect(page.getByRole("textbox", { name: "Usuário", exact: true })).toBeFocused();
  await expectNoViolations(page, "login");

  await page.keyboard.type(E2E_ADMIN.username);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: "Senha" })).toBeFocused();
  await page.keyboard.type("errada-123-xyz");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Mostrar senha" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Entrar" })).toBeFocused();

  // Enter envia; o erro recebe o foco para o leitor de tela anunciar
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Usuário ou senha inválidos.");
  await expectNoViolations(page, "login com erro");
});

test("painel: início, troca de senha e configurações sem violações", async ({ page }) => {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await expectNoViolations(page, "início");

  // ao entrar, o foco vai para o título da tela (anunciado pelo leitor de tela)
  await expect(page.getByRole("heading", { level: 1, name: /^Olá,/ })).toBeFocused();
  // "pular para o conteúdo" é o primeiro item focável da página e leva o foco ao conteúdo
  const first = page
    .locator('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
    .first();
  await expect(first).toHaveAccessibleName("Pular para o conteúdo");
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();

  await page.getByRole("link", { name: "Trocar senha" }).click();
  await expect(page.getByRole("heading", { name: "Trocar senha" })).toBeVisible();
  await expectNoViolations(page, "troca de senha");

  await page.getByRole("link", { name: "Configurações" }).click();
  await expect(page.getByRole("tab", { name: "Segurança" })).toBeVisible();
  await expectNoViolations(page, "configurações: segurança");

  // abas por teclado (setas), como no padrão WAI-ARIA
  await page.getByRole("tab", { name: "Segurança" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Acesso ao painel" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Acesso ao painel" })).toHaveAttribute("aria-selected", "true");
  await expectNoViolations(page, "configurações: acesso ao painel");

  await page.goto("/#/admin/nao-existe");
  await expect(page.getByRole("heading", { name: "Página não encontrada" })).toBeVisible();
  await expectNoViolations(page, "página não encontrada");
});

test("usuários, perfis e áreas sem violações", async ({ page }) => {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  const menu = page.getByRole("navigation", { name: "Menu do painel" });

  await menu.getByRole("link", { name: "Usuários" }).click();
  await expect(page.getByRole("link", { name: E2E_ADMIN.displayName })).toBeVisible();
  await expectNoViolations(page, "lista de usuários");

  await page.getByRole("button", { name: "Novo usuário" }).click();
  await page.getByRole("button", { name: "Criar usuário" }).click();
  await expect(page.getByRole("textbox", { name: "Usuário", exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expectNoViolations(page, "novo usuário com erros");

  await page.goto("/#/admin/usuarios");
  await page.getByRole("link", { name: E2E_ADMIN.displayName }).click();
  await expect(page.getByRole("heading", { name: E2E_ADMIN.displayName })).toBeVisible();
  await expectNoViolations(page, "ficha do usuário");
  await page.getByRole("button", { name: "Gerar senha temporária" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expectNoViolations(page, "confirmação de senha temporária");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  await menu.getByRole("link", { name: "Perfis e permissões" }).click();
  await expect(page.getByRole("table", { name: "Perfis" })).toBeVisible();
  await expectNoViolations(page, "lista de perfis");
  await page.getByRole("button", { name: "Novo perfil" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Perfil a11y");
  await page.getByRole("button", { name: "Criar e editar permissões" }).click();
  await expect(page.getByRole("heading", { name: "Perfil: Perfil a11y" })).toBeVisible();
  await expectNoViolations(page, "editor de perfil");

  await menu.getByRole("link", { name: "Áreas" }).click();
  await page.getByRole("textbox", { name: "Nova área" }).fill("Área a11y");
  await page.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByRole("rowheader", { name: "Área a11y" })).toBeVisible();
  await expectNoViolations(page, "áreas");
  // o seletor de áreas da matriz entra aqui quando houver recurso separado por área (US5+)
});

test("backups sem violações: lista, alerta, restauração e formulários", async ({ page }) => {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await page
    .getByRole("navigation", { name: "Menu do painel" })
    .getByRole("link", { name: "Backups" })
    .click();
  await expect(page.getByRole("heading", { name: "Backups" })).toBeVisible();
  await expectNoViolations(page, "backups (vazio)");

  await page.getByRole("button", { name: "Gerar backup agora" }).click();
  await expect(page.getByRole("cell", { name: "Concluído" }).first()).toBeVisible({ timeout: 30_000 });
  await expectNoViolations(page, "backups (com item)");

  await page
    .getByRole("button", { name: /^Restaurar backup de/ })
    .first()
    .click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Restaurar" }).click();
  await expect(dialog.getByRole("textbox", { name: "Digite RESTAURAR para confirmar" })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expectNoViolations(page, "diálogo de restauração com erros");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: "Trocar senha de backup" }).click();
  await expect(page.getByLabel("Senha de backup atual")).toHaveAttribute("aria-invalid", "true");
  await expectNoViolations(page, "troca da senha de backup com erros");
});

test("auditoria sem violações: lista, filtros e detalhes", async ({ page }) => {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await page
    .getByRole("navigation", { name: "Menu do painel" })
    .getByRole("link", { name: "Auditoria" })
    .click();
  await expect(page.getByRole("heading", { name: "Auditoria" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Entrada no painel" }).first()).toBeVisible();
  await expectNoViolations(page, "auditoria");

  await page.getByRole("textbox", { name: "De" }).fill("2026-12-31");
  await page.getByRole("textbox", { name: "Até" }).fill("2026-01-01");
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByRole("textbox", { name: "Até" })).toHaveAttribute("aria-invalid", "true");
  await expectNoViolations(page, "auditoria com erro de período");
  await page.getByRole("button", { name: "Limpar filtros" }).click();

  await page
    .getByRole("button", { name: /^Ver detalhes do evento/ })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectNoViolations(page, "detalhes do evento");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("teclado: menu, diálogo com foco preso e foco devolvido ao fechar", async ({ page }) => {
  await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
  // do topo até o item "Áreas" do menu só com Tab, e Enter para abrir
  const areasLink = page
    .getByRole("navigation", { name: "Menu do painel" })
    .getByRole("link", { name: "Áreas" });
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    if (await areasLink.evaluate((el) => el === el.ownerDocument.activeElement)) break;
  }
  await expect(areasLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Áreas" })).toBeFocused();

  // cria uma área pelo teclado e abre o diálogo de exclusão com Enter
  await page.getByRole("textbox", { name: "Nova área" }).fill("Teclado");
  await page.keyboard.press("Enter");
  const excluir = page.getByRole("button", { name: "Excluir Teclado" });
  await excluir.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  // o foco fica preso no diálogo
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    const where = await dialog.evaluate((d) => {
      const active = d.ownerDocument.activeElement;
      return d.contains(active) ? "dentro" : active?.outerHTML.slice(0, 600);
    });
    expect(where, `Tab ${i}`).toBe("dentro");
  }
  // Esc fecha e o foco volta ao botão que abriu
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(excluir).toBeFocused();
});

test("troca obrigatória e bloqueio sem violações", async ({ page }) => {
  const reset = runSetup("a11y", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";

  await page.goto("/#/admin");
  await submitLogin(page, E2E_ADMIN.username, temporary);
  await expect(page.getByRole("heading", { name: "Defina uma nova senha" })).toBeVisible();
  await expectNoViolations(page, "troca obrigatória");

  // erro de validação: confirmação diferente
  await page.getByRole("textbox", { name: "Senha atual" }).fill(temporary);
  await page.getByRole("textbox", { name: "Nova senha" }).fill("uma-frase-bem-longa-1");
  await page.getByRole("textbox", { name: "Confirmação" }).fill("outra-frase-bem-longa-2");
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  await expect(page.getByRole("textbox", { name: "Confirmação" })).toHaveAttribute("aria-invalid", "true");
  await expectNoViolations(page, "troca obrigatória com erro");
});
