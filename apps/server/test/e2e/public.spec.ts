import { expect, test } from "@playwright/test";

// Checkpoint da US6 (quickstart 15): `#/` mostra o nome do site sem nenhum vestígio do painel;
// rota inexistente mostra "não encontrada"; o site é instalável (manifest, ícones, service
// worker) e abre sem rede depois da primeira visita.

const SITE = "Intranet E2E";

/** `navigator.serviceWorker` no navegador (o tsconfig do servidor não traz os tipos de DOM). */
interface SwNavigator {
  serviceWorker: { ready: Promise<{ active?: { scriptURL: string } }>; controller: unknown };
}

test("#/ mostra o nome do site e não baixa nada do painel", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (r) => requested.push(new URL(r.url()).pathname));
  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1, name: SITE })).toBeVisible();
  await expect(page).toHaveTitle(SITE);
  await expect(page.locator('a[href*="admin"]')).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(requested.filter((p) => /admin|Page-|ui-/.test(p))).toEqual([]);
});

test("rota inexistente mostra a página não encontrada", async ({ page }) => {
  await page.goto("/#/nao-existe");
  await expect(page.getByRole("heading", { level: 1, name: "Página não encontrada" })).toBeVisible();
  await expect(page).toHaveTitle(`Página não encontrada — ${SITE}`);
  await page.getByRole("link", { name: "Voltar ao início" }).click();
  await expect(page.getByRole("heading", { level: 1, name: SITE })).toBeVisible();
});

test("PWA: manifest com o nome do site, ícones e service worker ativo", async ({ page }) => {
  await page.goto("/#/");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await page.request.get(href as string)).json();
  expect(manifest).toMatchObject({ name: SITE, start_url: "/#/", display: "standalone" });
  for (const icon of manifest.icons as Array<{ src: string }>) {
    expect((await page.request.get(icon.src)).status(), icon.src).toBe(200);
  }
  const script = await page.evaluate(
    async () => (await (navigator as unknown as SwNavigator).serviceWorker.ready).active?.scriptURL,
  );
  expect(script).toMatch(/\/sw\.js$/);
});

test("sem rede, a página inicial abre pelo app instalado com o último nome conhecido", async ({
  page,
  context,
}) => {
  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1, name: SITE })).toBeVisible();
  await page.evaluate(async () => {
    await (navigator as unknown as SwNavigator).serviceWorker.ready;
  });
  // a página passa a ser controlada pelo service worker
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => Boolean((navigator as unknown as SwNavigator).serviceWorker.controller)))
    .toBe(true);

  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: SITE })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
