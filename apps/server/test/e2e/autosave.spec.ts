import { request as httpRequest } from "node:http";
import type { DocNode } from "@nexhub/shared/site/doc";
import { type APIRequestContext, expect, type Page, type Response, request, test } from "@playwright/test";
import { pageDoc, sectionNode, textNode } from "../helpers/site-docs.ts";
import { E2E_ADMIN, E2E_BACKUP_PASSWORD, SUITES } from "./env.ts";
import {
  type ApiSession,
  api,
  E2E_ACCOUNTS,
  login,
  runSetup,
  seedAccounts,
  submitLogin,
  withApi,
  withDb,
} from "./helpers.ts";

// T068 (FR-017a, FR-022, FR-035, research R25; quickstart 28 e 46): salvamento automático do
// construtor contra o servidor real. O relógio falso do Playwright (`context.clock`) adianta os
// 30 s do ciclo e os 7 dias da cópia local; o servidor usa o relógio de verdade.
//
// - indicador "Salvo às hh:mm"; um evento `site.page.update` `origem: "auto"` por sessão; o Salvar
//   manual gera o próprio evento (`origem: "manual"`) e o salvamento automático seguinte abre
//   sessão nova;
// - conflito entre abas: a primeira aba recebe `409 version_mismatch`, para o salvamento
//   automático e mostra o aviso com "Recarregar";
// - documento acima de 60 KiB: fechar a aba não envia com `keepalive`; reabrir em outra aba oferece
//   "Recuperar alterações não salvas" a partir do `localStorage`; sair da conta apaga a cópia;
//   entrar com outra conta apaga as chaves de outro `userId`; cópia com mais de 7 dias descartada;
// - troca de área num salvamento automático: evento novo com `campos.area` `{ de, para }` (o
//   construtor não tem o campo de área nesta etapa: o salvamento vai pela API, como o editor o
//   enviaria, com `autosave: true`);
// - cenário 46: restauração de backup iniciada em outra aba durante a edição: mensagem de
//   manutenção e, ao voltar, "Recuperar alterações não salvas".

// Os testes são independentes entre si (cada um com o próprio contexto e dados do `beforeAll`):
// sem o modo serial, uma falha não esconde o resultado dos seguintes.

const ADMIN_PASSWORD = "seriguela-na-janela-73";
const EDITOR = E2E_ACCOUNTS.editor;
const AUTOSAVE_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DRAFT_PATH = /^\/api\/v1\/site\/pages\/(\d+)\/draft$/;

/** Dados criados no `beforeAll`. */
const ctx = {
  adminId: 0,
  editorId: 0,
  areaId: 0,
  /** página pequena (cenário 28) */
  small: 0,
  /** documento acima de 60 KiB */
  big: 0,
};

/** Senha atual do admin: redefinida pelo setup e trocada pela API (outros specs a mudam). */
async function resetAdmin(): Promise<void> {
  const reset = runSetup("e2e", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";
  expect(temporary, reset.output).not.toBe("");
  await withApi("e2e", E2E_ADMIN.username, temporary, (s) =>
    api(s, "POST", "/auth/password", { currentPassword: temporary, newPassword: ADMIN_PASSWORD }),
  );
}

const withAdmin = <T>(fn: (s: ApiSession) => Promise<T>) =>
  withApi("e2e", E2E_ADMIN.username, ADMIN_PASSWORD, fn);

/** Cria uma página (só o rascunho, sem publicar) com o documento dado. */
async function createPage(s: ApiSession, title: string, slug: string, nodes?: DocNode[]): Promise<number> {
  const { id } = await api<{ id: number }>(s, "POST", "/site/pages", { title, slug });
  const current = await api<{ version: number }>(s, "GET", `/site/pages/${id}`);
  await api(s, "PUT", `/site/pages/${id}/draft`, {
    title,
    loginOnly: false,
    doc: pageDoc(nodes),
    version: current.version,
  });
  return id;
}

/** Documento com ~75 KB de texto: o corpo do salvamento passa dos 60 KiB do `keepalive`. */
function bigNodes(): DocNode[] {
  const texts = (col: number) =>
    Array.from({ length: 8 }, (_, i) =>
      textNode(`Parágrafo ${col}.${i}: ${"texto de preenchimento do documento grande ".repeat(105)}`.trim()),
    );
  return [sectionNode([texts(1), texts(2)])];
}

const editorUrl = (id: number) => `/#/admin/site/paginas/${id}/editar`;
const draftKeyOf = (userId: number, pageId: number) => `nexhub.draft.${userId}.page.${pageId}`;

const titleField = (page: Page) => page.getByRole("textbox", { name: /Título da página/ });
const indicator = (page: Page) => page.locator("[data-autosave]");
const recoverButton = (page: Page) => page.getByRole("button", { name: "Recuperar alterações não salvas" });

/** Abre o editor da página e espera o título carregado. */
async function openEditor(page: Page, id: number) {
  await page.goto(editorUrl(id));
  await expect(page.getByRole("heading", { level: 1, name: /^Editar: / })).toBeVisible();
  await expect(titleField(page)).toBeEnabled();
}

/** `PUT /site/pages/:id/draft` da página. */
const isDraftPut = (r: Response, id: number) =>
  r.request().method() === "PUT" && DRAFT_PATH.exec(new URL(r.url()).pathname)?.[1] === String(id);

/**
 * Adianta o relógio da página 30 s até sair o salvamento automático. O efeito do ciclo roda
 * depois da renderização: se o primeiro avanço chegou antes do temporizador, avança de novo.
 */
async function autosaveNow(page: Page, id: number): Promise<Response> {
  const pending = page.waitForResponse((r) => isDraftPut(r, id), { timeout: 20_000 });
  pending.catch(() => {});
  for (let i = 0; i < 6; i++) {
    await page.clock.fastForward(AUTOSAVE_MS);
    const r = await Promise.race([pending, new Promise<null>((ok) => setTimeout(() => ok(null), 1_500))]);
    if (r) {
      expect(r.request().postDataJSON().autosave, "envio do salvamento automático").toBe(true);
      return r;
    }
  }
  throw new Error("o salvamento automático não saiu depois de avançar o relógio");
}

// Os trechos que rodam no navegador vão como texto: o tsconfig do servidor não traz os tipos de
// DOM (como em editor-csp.spec.ts).
const js = (value: unknown) => JSON.stringify(value);

/** Cópia local da página no `localStorage` (texto cru), ou `null`. */
const readCopy = (page: Page, key: string) =>
  page.evaluate<string | null>(`localStorage.getItem(${js(key)})`);

/** Grava (ou, com `null`, apaga) uma chave do `localStorage` da página. */
const writeStorage = (page: Page, key: string, value: string | null) =>
  page.evaluate(
    value === null ? `localStorage.removeItem(${js(key)})` : `localStorage.setItem(${js(key)}, ${js(value)})`,
  );

/** Espera a cópia local (gravada 1 s depois da mudança) aparecer com o título dado. */
async function expectCopy(page: Page, key: string, title: string) {
  await expect
    .poll(async () => {
      const raw = await readCopy(page, key);
      return raw === null ? null : (JSON.parse(raw) as { doc: { title: string } }).doc.title;
    })
    .toBe(title);
}

const draftKeysIn = (page: Page) =>
  page.evaluate<string[]>(`Object.keys(localStorage).filter((k) => k.startsWith("nexhub.draft.")).sort()`);

interface UpdateEvent {
  id: number;
  userId: number | null;
  summary: { origem?: string; sessao?: string; rev?: number; campos?: Record<string, unknown> };
}

/** Maior id da auditoria (marca o começo de um trecho). */
const auditMark = () =>
  withDb(
    "e2e",
    (db) => (db.prepare("SELECT COALESCE(MAX(id), 0) AS n FROM audit_events").get() as { n: number }).n,
  );

/** Eventos `site.page.update` da página depois da marca. */
function updatesSince(pageId: number, mark: number): UpdateEvent[] {
  return withDb("e2e", (db) =>
    (
      db
        .prepare(
          `SELECT id, user_id AS userId, summary FROM audit_events
           WHERE action = 'site.page.update' AND item_id = ? AND id > ? ORDER BY id`,
        )
        .all(String(pageId), mark) as Array<{ id: number; userId: number | null; summary: string }>
    ).map((r) => ({ id: r.id, userId: r.userId, summary: JSON.parse(r.summary) })),
  );
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  await resetAdmin();
  await withAdmin(async (s) => {
    ctx.adminId = s.user.id;
    const seeded = await seedAccounts(s);
    ctx.editorId = seeded.users.editor;
    ctx.areaId = seeded.comunicacaoAreaId;
    const suffix = Date.now().toString(36);
    ctx.small = await createPage(s, "Salvamento automático", `salvamento-${suffix}`);
    ctx.big = await createPage(s, "Documento grande", `documento-grande-${suffix}`, bigNodes());
  });
});

test('indicador "Salvo às hh:mm", um evento por sessão e Salvar manual abrindo sessão nova', async ({
  page,
}) => {
  await page.clock.install();
  await login(page, EDITOR.username, EDITOR.password);
  await openEditor(page, ctx.small);
  const mark = auditMark();

  // primeira alteração: "Alterações não salvas" e, 30 s depois, "Salvo às hh:mm"
  await titleField(page).fill("Salvamento automático 1");
  await expect(indicator(page)).toHaveText("Alterações não salvas");
  expect((await autosaveNow(page, ctx.small)).status()).toBe(200);
  await expect(indicator(page)).toHaveText(/^Salvo às \d{2}:\d{2}$/);

  // segunda alteração no mesmo minuto de edição: outro salvamento, mesma sessão
  await titleField(page).fill("Salvamento automático 2");
  expect((await autosaveNow(page, ctx.small)).status()).toBe(200);
  await expect(indicator(page)).toHaveText(/^Salvo às \d{2}:\d{2}$/);

  let events = updatesSince(ctx.small, mark);
  expect(events, "um evento por sessão de salvamento automático").toHaveLength(1);
  const first = events[0]?.summary;
  expect(first?.origem).toBe("auto");
  expect(first?.sessao).toMatch(/^[a-z0-9]{12}$/);
  expect(events[0]?.userId).toBe(ctx.editorId);

  // Salvar manual: evento próprio e fim da sessão
  await titleField(page).fill("Salvamento manual");
  const manual = page.waitForResponse((r) => isDraftPut(r, ctx.small));
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  const manualRes = await manual;
  expect(manualRes.status()).toBe(200);
  expect(manualRes.request().postDataJSON().autosave).toBe(false);
  await expect(indicator(page)).toHaveText(/^Salvo às \d{2}:\d{2}$/);

  // o minuto seguinte: novo salvamento automático, nova sessão, novo evento
  await titleField(page).fill("Depois do Salvar manual");
  expect((await autosaveNow(page, ctx.small)).status()).toBe(200);
  await expect(indicator(page)).toHaveText(/^Salvo às \d{2}:\d{2}$/);

  events = updatesSince(ctx.small, mark);
  expect(events.map((e) => e.summary.origem)).toEqual(["auto", "manual", "auto"]);
  expect(events[1]?.summary.sessao, "o Salvar manual não pertence a uma sessão").toBeUndefined();
  expect(events[2]?.summary.sessao).toMatch(/^[a-z0-9]{12}$/);
  expect(events[2]?.summary.sessao, "sessão nova depois do Salvar manual").not.toBe(first?.sessao);
  // a cópia local some quando o servidor confirma o mesmo conteúdo
  expect(await readCopy(page, draftKeyOf(ctx.editorId, ctx.small))).toBeNull();
});

test("conflito entre abas: o salvamento automático para com o aviso e Recarregar", async ({ context }) => {
  await context.clock.install();
  const tabA = await context.newPage();
  await login(tabA, EDITOR.username, EDITOR.password);
  await openEditor(tabA, ctx.small);
  const tabB = await context.newPage();
  await openEditor(tabB, ctx.small);

  // a aba B muda algo e salva automaticamente
  await titleField(tabB).fill("Mudança da aba B");
  expect((await autosaveNow(tabB, ctx.small)).status()).toBe(200);

  // a aba A, ainda na versão antiga, muda algo: 409 version_mismatch e aviso
  await titleField(tabA).fill("Mudança da aba A");
  const conflict = await autosaveNow(tabA, ctx.small);
  expect(conflict.status()).toBe(409);
  expect((await conflict.json()).error?.reason).toBe("version_mismatch");
  const warning = tabA.getByText(/^Outra pessoa \(ou outra aba\) salvou esta página\./);
  await expect(warning).toBeVisible();
  await expect(tabA.getByRole("button", { name: "Recarregar" })).toBeVisible();
  // a alteração da aba A fica guardada no navegador
  await expectCopy(tabA, draftKeyOf(ctx.editorId, ctx.small), "Mudança da aba A");

  // parado: novas alterações na aba A não geram envio
  const sent: string[] = [];
  tabA.on("request", (r) => {
    if (r.method() === "PUT" && DRAFT_PATH.test(new URL(r.url()).pathname)) sent.push(r.url());
  });
  await titleField(tabA).fill("Mais uma mudança da aba A");
  for (let i = 0; i < 3; i++) {
    await tabA.clock.fastForward(AUTOSAVE_MS);
    await tabA.waitForTimeout(500);
  }
  expect(sent, "a aba em conflito não salva mais sozinha").toEqual([]);
  await expect(warning).toBeVisible();

  // Recarregar: o editor volta com a versão da aba B
  await tabA.getByRole("button", { name: "Recarregar" }).click();
  await expect(titleField(tabA)).toHaveValue("Mudança da aba B");
});

test("aba fechada com documento acima de 60 KiB: recuperar a cópia, sair apaga, outra conta apaga", async ({
  context,
}) => {
  test.setTimeout(120_000);
  const key = draftKeyOf(ctx.editorId, ctx.big);
  const tabA = await context.newPage();
  await login(tabA, EDITOR.username, EDITOR.password);
  await openEditor(tabA, ctx.big);
  await titleField(tabA).fill("Documento grande alterado");
  await expectCopy(tabA, key, "Documento grande alterado");

  // fechar a aba: o corpo passa de 60 KiB, então nada sai com `keepalive`; o navegador pede
  // confirmação (beforeunload) e a pessoa fecha mesmo assim. Ao ficar oculta, a aba ainda tenta
  // o envio comum, sem garantia (research R25): chegar ou não ao servidor é uma corrida, e em
  // localhost ele quase sempre chega. Para o teste não depender dela, a sessão da aba é encerrada
  // no servidor logo antes de fechar: esse envio é recusado (401) e nada é gravado
  const me = await tabA.request.get("/api/v1/auth/me");
  const { csrfToken } = (await me.json()) as { csrfToken: string };
  const out = await tabA.request.post("/api/v1/auth/logout", {
    headers: { "X-CSRF-Token": csrfToken, Origin: new URL(tabA.url()).origin },
  });
  expect(out.status()).toBe(204);
  let askedToLeave = false;
  tabA.on("dialog", (d) => {
    askedToLeave = d.type() === "beforeunload";
    void d.accept();
  });
  const closed = tabA.waitForEvent("close");
  await tabA.close({ runBeforeUnload: true });
  await closed;
  expect(askedToLeave, "aviso ao fechar com documento grande não salvo").toBe(true);

  // o rascunho do servidor não mudou
  await withApi("e2e", EDITOR.username, EDITOR.password, async (s) => {
    const p = await api<{ draft: { title: string } }>(s, "GET", `/site/pages/${ctx.big}`);
    expect(p.draft.title).toBe("Documento grande");
  });

  // reabrir em outra aba (entrando de novo): a cópia sobreviveu ao fechamento e é oferecida
  const tabB = await context.newPage();
  await tabB.goto(editorUrl(ctx.big));
  await submitLogin(tabB, EDITOR.username, EDITOR.password);
  await expect(tabB.getByRole("heading", { name: "Alterações não salvas encontradas" })).toBeVisible();
  await expect(titleField(tabB)).toHaveValue("Documento grande");
  await recoverButton(tabB).click();
  await expect(titleField(tabB)).toHaveValue("Documento grande alterado");
  await expect(indicator(tabB)).toHaveText("Alterações não salvas");

  // outra alteração não salva; sair da conta apaga todas as cópias
  await titleField(tabB).fill("Documento grande antes de sair");
  await expectCopy(tabB, key, "Documento grande antes de sair");
  await tabB.getByRole("button", { name: "Sair" }).click();
  await expect(tabB.getByRole("heading", { name: "Entrar no painel" })).toBeVisible();
  expect(await draftKeysIn(tabB)).toEqual([]);

  // entrar com uma conta apaga as cópias de outro `userId` e mantém as dela
  const own = draftKeyOf(ctx.editorId, 999_999);
  const other = draftKeyOf(ctx.adminId, ctx.big);
  const copy = JSON.stringify({ version: 1, savedAt: Date.now(), doc: { title: "x", loginOnly: false } });
  await writeStorage(tabB, own, copy);
  await writeStorage(tabB, other, copy);
  await submitLogin(tabB, EDITOR.username, EDITOR.password);
  // a rota continua a do editor: ele abre sem nada a recuperar (a cópia saiu com o `logout`)
  await expect(titleField(tabB)).toHaveValue("Documento grande");
  await expect(recoverButton(tabB)).toHaveCount(0);
  expect(await draftKeysIn(tabB)).toEqual([own]);
  await writeStorage(tabB, own, null);
});

test("cópia local com mais de 7 dias é descartada ao abrir o editor (relógio falso)", async ({ page }) => {
  await page.clock.install();
  await login(page, EDITOR.username, EDITOR.password);
  const key = draftKeyOf(ctx.editorId, ctx.small);
  const current = await withApi("e2e", EDITOR.username, EDITOR.password, (s) =>
    api<{ version: number; draft: { title: string; doc: unknown } }>(s, "GET", `/site/pages/${ctx.small}`),
  );
  // cópia guardada agora (relógio da página), mais nova que o rascunho do servidor
  const savedAt = await page.evaluate<number>("Date.now()");
  const value = JSON.stringify({
    version: current.version,
    savedAt,
    doc: { title: "Cópia esquecida", loginOnly: false, doc: current.draft.doc },
  });
  await writeStorage(page, key, value);

  // hoje: oferecida
  await openEditor(page, ctx.small);
  await expect(recoverButton(page)).toBeVisible();
  await page.getByRole("link", { name: "Voltar para a página" }).click();
  await expect(page.getByRole("link", { name: "Editar no construtor" })).toBeVisible();
  expect(await readCopy(page, key)).toBe(value);

  // 8 dias depois: descartada ao abrir o editor
  await page.clock.setSystemTime(savedAt + 8 * DAY_MS);
  await page.getByRole("link", { name: "Editar no construtor" }).click();
  await expect(titleField(page)).toHaveValue(current.draft.title);
  await expect(recoverButton(page)).toHaveCount(0);
  expect(await readCopy(page, key)).toBeNull();
});

/** Token da sessão de edição aberta da pessoa na página, ou `null`. */
const openSessionToken = (pageId: number, userId: number) =>
  withDb(
    "e2e",
    (db) =>
      (
        db
          .prepare(
            `SELECT token FROM site_edit_sessions
             WHERE target_kind = 'page' AND target_id = ? AND user_id = ? AND closed_at IS NULL`,
          )
          .get(pageId, userId) as { token: string } | undefined
      )?.token ?? null,
  );

test("troca de área no salvamento automático gera evento novo com campos.area", async () => {
  let mark = 0;
  let openToken: string | null = null;
  await withApi("e2e", EDITOR.username, EDITOR.password, async (s) => {
    const p = await api<{ version: number; areaId: number | null; draft: { title: string; doc: unknown } }>(
      s,
      "GET",
      `/site/pages/${ctx.small}`,
    );
    expect(p.areaId).toBeNull();
    // um salvamento automático sem mudança sensível: há uma sessão aberta antes da troca de área
    const opened = await api<{ version: number }>(s, "PUT", `/site/pages/${ctx.small}/draft`, {
      title: p.draft.title,
      loginOnly: false,
      doc: p.draft.doc,
      version: p.version,
      autosave: true,
    });
    openToken = openSessionToken(ctx.small, ctx.editorId);
    expect(openToken).toMatch(/^[a-z0-9]{12}$/);
    mark = auditMark();
    // o corpo que o editor envia, com a área nova
    await api(s, "PUT", `/site/pages/${ctx.small}/draft`, {
      title: p.draft.title,
      loginOnly: false,
      areaId: ctx.areaId,
      doc: p.draft.doc,
      version: opened.version,
      autosave: true,
    });
    // outro salvamento automático logo depois: mesma sessão, sem evento
    const again = await api<{ version: number }>(s, "GET", `/site/pages/${ctx.small}`);
    await api(s, "PUT", `/site/pages/${ctx.small}/draft`, {
      title: `${p.draft.title} (área)`,
      loginOnly: false,
      areaId: ctx.areaId,
      doc: p.draft.doc,
      version: again.version,
      autosave: true,
    });
  });
  const events = updatesSince(ctx.small, mark);
  expect(events).toHaveLength(1);
  expect(events[0]?.summary.origem).toBe("auto");
  expect(events[0]?.summary.sessao).toMatch(/^[a-z0-9]{12}$/);
  expect(events[0]?.summary.sessao, "a troca de área abre sessão nova").not.toBe(openToken);
  expect(events[0]?.summary.campos).toEqual({ area: { de: null, para: ctx.areaId } });
});

// ------------------------------------------------------------------ cenário 46

/** Contexto sem sessão para observar a manutenção (toda rota responde 503 durante ela). */
function probe(): Promise<APIRequestContext> {
  return request.newContext({ baseURL: `http://localhost:${SUITES.e2e.port}` });
}

async function waitStatus(probeCtx: APIRequestContext, wanted: (status: number) => boolean, what: string) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (wanted((await probeCtx.get("/api/v1/auth/me")).status())) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`tempo esgotado esperando ${what}`);
}

/**
 * Uma escrita do painel em andamento no servidor: o corpo chega pela metade e o handler fica
 * esperando o resto. A restauração entra em manutenção e espera as requisições em andamento
 * terminarem (até 30 s) antes de trocar o banco; enquanto esta não termina, a manutenção dura o
 * tempo que o teste precisa (sem ela, a janela é de poucos milissegundos). `finish` manda o resto
 * do corpo (um rascunho com `version` vencida: `409`, nada gravado).
 */
async function slowWrite(s: ApiSession, pageId: number): Promise<{ finish: () => Promise<number> }> {
  const { cookies } = await s.request.storageState();
  const body = Buffer.from(
    JSON.stringify({ title: "Escrita lenta", loginOnly: false, doc: pageDoc(), version: 999_999 }),
  );
  const half = Math.floor(body.length / 2);
  const origin = `http://localhost:${SUITES.e2e.port}`;
  const req = httpRequest(`${origin}/api/v1/site/pages/${pageId}/draft`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(body.length),
      Cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
      Origin: origin,
      "X-CSRF-Token": s.csrfToken,
    },
  });
  const status = new Promise<number>((ok, fail) => {
    req.on("response", (res) => {
      res.resume();
      res.on("end", () => ok(res.statusCode ?? 0));
    });
    req.on("error", fail);
  });
  status.catch(() => {});
  req.flushHeaders();
  req.write(body.subarray(0, half));
  // o servidor já recebeu o começo e o handler espera o resto
  await new Promise((r) => setTimeout(r, 500));
  return {
    finish: () => {
      req.end(body.subarray(half));
      return status;
    },
  };
}

async function backupList(s: ApiSession): Promise<Array<{ id: number; status: string }>> {
  return (await api<{ items: Array<{ id: number; status: string }> }>(s, "GET", "/backups")).items;
}

test("manutenção durante a edição: aviso e, ao voltar, Recuperar alterações não salvas", async ({ page }) => {
  test.setTimeout(180_000);
  const suffix = Date.now().toString(36);
  const watcher = await probe();
  let before: number[] = [];
  let pageId = 0;
  let backupId = 0;
  let pending: { finish: () => Promise<number> } | null = null;
  try {
    // página e backup feitos antes da edição
    await withAdmin(async (s) => {
      before = (await backupList(s)).map((b) => b.id);
      pageId = await createPage(s, "Página da manutenção", `manutencao-${suffix}`);
      backupId = (await api<{ id: number }>(s, "POST", "/backups")).id;
      await expect
        .poll(async () => (await api<{ status: string }>(s, "GET", `/backups/${backupId}`)).status, {
          timeout: 60_000,
        })
        .toBe("completed");
    });

    await login(page, E2E_ADMIN.username, ADMIN_PASSWORD);
    await openEditor(page, pageId);
    await titleField(page).fill("Alterada antes da manutenção");
    const key = draftKeyOf(ctx.adminId, pageId);
    await expectCopy(page, key, "Alterada antes da manutenção");

    // "outra aba": a restauração começa pela API do administrador, com uma escrita em andamento
    await withAdmin(async (s) => {
      pending = await slowWrite(s, pageId);
      await api(s, "POST", `/backups/${backupId}/restore`, {
        confirm: "RESTAURAR",
        backupPassword: E2E_BACKUP_PASSWORD,
      });
    });
    await waitStatus(watcher, (st) => st === 503, "a manutenção");

    // o editor tenta salvar durante a manutenção: 503 e a mensagem de manutenção
    const failed = page.waitForResponse((r) => isDraftPut(r, pageId));
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    expect((await failed).status()).toBe(503);
    await expect(page.getByText(/^O sistema está em manutenção \(por exemplo/)).toBeVisible();
    await expect(
      page.getByText(/O sistema está em manutenção\. Tente novamente em instantes\./),
    ).toBeVisible();

    // a escrita em andamento termina (recusada, nada gravado) e a restauração segue
    const slow = pending as { finish: () => Promise<number> } | null;
    pending = null;
    expect(await slow?.finish()).toBe(409);
    await waitStatus(watcher, (st) => st !== 503, "o fim da manutenção");

    // voltar ao editor: as sessões caíram, entra de novo e a cópia local é oferecida
    page.on("dialog", (d) => void d.accept());
    await page.reload();
    await expect(page.getByRole("heading", { name: "Entrar no painel" })).toBeVisible();
    await submitLogin(page, E2E_ADMIN.username, ADMIN_PASSWORD);
    await expect(page.getByRole("heading", { name: "Alterações não salvas encontradas" })).toBeVisible();
    await expect(titleField(page)).toHaveValue("Página da manutenção");
    await recoverButton(page).click();
    await expect(titleField(page)).toHaveValue("Alterada antes da manutenção");
    await expect(indicator(page)).toHaveText("Alterações não salvas");
  } finally {
    await (pending as { finish: () => Promise<number> } | null)?.finish().catch(() => 0);
    await watcher.dispose();
    // os backups deste teste (o manual e o de segurança) saem da lista: backup.spec.ts procura
    // um único backup manual e um único de segurança
    await expect
      .poll(async () => withAdmin(async (s) => (await backupList(s)).some((b) => b.status === "running")), {
        timeout: 60_000,
      })
      .toBe(false);
    await withAdmin(async (s) => {
      for (const b of await backupList(s))
        if (!before.includes(b.id)) await api(s, "DELETE", `/backups/${b.id}`);
    });
  }
});
