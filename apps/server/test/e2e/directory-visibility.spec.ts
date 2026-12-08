import { expect, type Page, test } from "@playwright/test";
import { directoryNode, pageDoc } from "../helpers/site-docs.ts";
import { restoreAdminPassword } from "./editor-helpers.ts";
import { E2E_ADMIN } from "./env.ts";
import { E2E_ACCOUNTS, login, publishPage, seedAccounts, seedDirectory, withAdminApi } from "./helpers.ts";

// Quickstart 25 e a parte do ramal do 14 (T123; US4, FR-030): o Administrador escolhe quem vê cada
// campo, e o site obedece na tela e no JSON. O spec devolve os campos ao padrão no fim.

test.describe.configure({ mode: "serial" });

const { siteUser, editor } = E2E_ACCOUNTS;
const PAGE_PATH = "/#/p/visibilidade-diretorio";
const EXTENSION = "Ramal:";
const EMAIL = "rh@exemplo.gov.br";

async function chooseVisibility(page: Page, choices: Record<string, "public" | "login" | "hidden">) {
  await page.goto("/#/admin/diretorio/visibilidade");
  await expect(page.getByRole("heading", { level: 1, name: "Visibilidade dos campos" })).toBeVisible();
  for (const [field, visibility] of Object.entries(choices)) {
    await page.locator(`#department-${field}`).selectOption(visibility);
  }
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(page.getByText("Visibilidade salva").first()).toBeVisible();
}

test.beforeAll(async () => {
  await restoreAdminPassword("e2e");
  await withAdminApi("e2e", async (session) => {
    await seedAccounts(session);
    await seedDirectory(session);
    await publishPage(session, {
      title: "Contatos por visibilidade",
      slug: "visibilidade-diretorio",
      doc: pageDoc([directoryNode({ kinds: ["department"] })]),
    });
  });
});

test("ramal só com login e e-mail oculto valem na tela e no JSON (cenário 25)", async ({ page, browser }) => {
  const visitor = await browser.newContext({ locale: "pt-BR" });
  try {
    await login(page, E2E_ADMIN.username, E2E_ADMIN.password);
    await chooseVisibility(page, { extension: "login", email: "hidden" });

    const site = await visitor.newPage();
    await site.goto(PAGE_PATH);
    const main = site.getByRole("main");
    await expect(main.getByText("Recursos Humanos").first()).toBeVisible();
    await expect(main).not.toContainText(EXTENSION);
    const anonymousJson = await (await visitor.request.get("/api/v1/public/directory")).text();
    expect(anonymousJson).not.toContain('"extension"');
    expect(anonymousJson).not.toContain(EMAIL);

    // um campo "Só com login" basta para o site oferecer o "Entrar" (cenário 14)
    await site.getByRole("banner").getByRole("link", { name: "Entrar", exact: true }).click();
    await site.getByLabel("Usuário", { exact: true }).fill(siteUser.username);
    await site.getByLabel("Senha", { exact: true }).fill(siteUser.password);
    await site.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(site.getByRole("heading", { level: 1, name: "Entrar no site" })).toHaveCount(0);
    await site.goto(PAGE_PATH);
    await expect(main).toContainText(EXTENSION);
    await expect(main).not.toContainText(EMAIL);
    const loggedJson = await (await visitor.request.get("/api/v1/public/directory")).text();
    expect(loggedJson).not.toContain(EMAIL);
    expect(loggedJson).not.toContain("João Pessoal"); // responsável: oculto por padrão
  } finally {
    await visitor.close();
    await chooseVisibility(page, { extension: "public", email: "public" });
  }
});

test("o Editor não vê a tela de visibilidade", async ({ page }) => {
  await login(page, editor.username, editor.password);
  await expect(page.getByRole("link", { name: "Visibilidade dos campos" })).toHaveCount(0);
  await page.goto("/#/admin/diretorio/visibilidade");
  await expect(page.getByText("Você não tem permissão para acessar esta tela.")).toBeVisible();
});
