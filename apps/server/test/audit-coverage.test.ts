import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { generateKeyring } from "../src/core/crypto/backup-keyring.ts";
import type { BackupService } from "../src/modules/backup/service.ts";
import type { SessionService, SettingsService } from "../src/modules/service-contracts.ts";
import { IMAGE_GC_JOB_ID } from "../src/modules/site/images/gc.ts";
import { SEED_HOME_SLUG } from "../src/modules/site/migrations/002.ts";
import { createTestApp, TEST_PASSWORD, type TestApp, type TestSession } from "./helpers/app.ts";
import { footerDoc, headerDoc, navDoc, pageDoc } from "./helpers/site-docs.ts";

// T099 (SC-008): cada ação administrativa das US1–US4 gera exatamente um evento de auditoria
// com o usuário, a ação e o resultado corretos. As ações só do terminal (setup, recuperação)
// têm a auditoria conferida em setup-recovery.test.ts e no bootstrap.

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;
const BACKUP_PASSWORD = "senha-de-backup-cobertura-1";

interface Expected {
  action: string;
  outcome: "success" | "denied" | "error";
  username: string;
}

function eventsOf(t: TestApp, action: string) {
  return t.db
    .get()
    .prepare("SELECT username, outcome FROM audit_events WHERE action = ? ORDER BY id")
    .all(action) as Array<{ username: string; outcome: string }>;
}

/** Roda `fn` e confere que surgiu exatamente um evento novo da ação, com usuário e resultado. */
async function expectOneEvent(t: TestApp, e: Expected, fn: () => Promise<unknown>) {
  const before = eventsOf(t, e.action).length;
  await fn();
  const after = eventsOf(t, e.action);
  expect(after.length - before, `${e.action}: um evento novo`).toBe(1);
  expect(after.at(-1), e.action).toEqual({ username: e.username, outcome: e.outcome });
}

async function idle(svc: BackupService) {
  for (let i = 0; i < 800 && svc.lock.busy; i++) await new Promise((r) => setTimeout(r, 25));
}

describe("cobertura da auditoria (SC-008)", () => {
  it("todas as ações administrativas aparecem uma vez, com usuário, ação e resultado corretos", async () => {
    const t = await createTestApp({ fileDb: true });
    t.ctx.service<SettingsService>("system").set("backup.keyring", await generateKeyring(BACKUP_PASSWORD));
    await t.createUser({ role: "admin", username: "chefe" });
    const svc = t.ctx.service<BackupService>("backup");
    let admin!: TestSession;
    const ok = (res: Response, status: number) => {
      expect(res.status).toBe(status);
      return res;
    };
    const asAdmin = (method: string, path: string, body?: unknown) =>
      t.request(method, path, { session: admin, ...(body !== undefined ? { body } : {}) });

    // ---- US2: autenticação
    await expectOneEvent(t, { action: "auth.login", outcome: "denied", username: "chefe" }, async () =>
      ok(
        await t.request("POST", "/auth/login", { body: { username: "chefe", password: "senha-errada-123" } }),
        401,
      ),
    );
    await expectOneEvent(t, { action: "auth.login", outcome: "success", username: "chefe" }, async () =>
      ok(
        await t.request("POST", "/auth/login", { body: { username: "chefe", password: TEST_PASSWORD } }),
        200,
      ),
    );
    admin = await t.loginAs(
      (await t.ctx
        .service<{ getAuthUser(id: number): never }>("access")
        .getAuthUser(
          (t.db.get().prepare("SELECT id FROM access_users WHERE username = 'chefe'").get() as { id: number })
            .id,
        )) as never,
    );
    const dora = await t.userSession({ username: "dora" });
    await expectOneEvent(t, { action: "auth.password", outcome: "success", username: "dora" }, async () =>
      ok(
        await t.request("POST", "/auth/password", {
          session: dora,
          body: { currentPassword: TEST_PASSWORD, newPassword: "Outra-Senha-Da-Dora-7" },
        }),
        204,
      ),
    );
    await expectOneEvent(t, { action: "auth.logout", outcome: "success", username: "dora" }, async () =>
      ok(await t.request("POST", "/auth/logout", { session: dora }), 204),
    );

    // ---- US2: configurações
    const settings = await json(await asAdmin("GET", "/settings"));
    await expectOneEvent(
      t,
      { action: "system.settings.security", outcome: "success", username: "chefe" },
      async () =>
        ok(
          await asAdmin("PATCH", "/settings/security", {
            idleMinutes: 240,
            version: settings.versions.security,
          }),
          200,
        ),
    );
    await expectOneEvent(
      t,
      { action: "system.settings.ip_ranges", outcome: "success", username: "chefe" },
      async () =>
        ok(
          await asAdmin("PUT", "/settings/ip-ranges", {
            ranges: [{ cidr: "127.0.0.0/8", description: "local" }, ...settings.ipRanges],
            version: settings.versions.ipRanges,
          }),
          200,
        ),
    );
    // ---- US6: nome do site
    await expectOneEvent(
      t,
      { action: "system.settings.site", outcome: "success", username: "chefe" },
      async () =>
        ok(
          await asAdmin("PATCH", "/settings/site", {
            name: "Portal Nexhub",
            version: settings.versions.site,
          }),
          200,
        ),
    );

    // ---- US3: usuários, perfis e áreas
    const roleOptions = await json(await asAdmin("GET", "/users/role-options"));
    const editorRole = roleOptions.items.find((r: Json) => !r.isSystem);
    let user!: Json;
    await expectOneEvent(
      t,
      { action: "access.user.create", outcome: "success", username: "chefe" },
      async () => {
        user = await json(
          ok(
            await asAdmin("POST", "/users", {
              username: "eva",
              displayName: "Eva",
              roleId: editorRole.id,
              password: TEST_PASSWORD,
            }),
            201,
          ),
        );
      },
    );
    await expectOneEvent(
      t,
      { action: "access.user.update", outcome: "success", username: "chefe" },
      async () =>
        ok(
          await asAdmin("PATCH", `/users/${user.id}`, { displayName: "Eva Lima", version: user.version }),
          200,
        ),
    );
    await expectOneEvent(
      t,
      { action: "access.user.reset_password", outcome: "success", username: "chefe" },
      async () => ok(await asAdmin("POST", `/users/${user.id}/reset-password`), 200),
    );
    await expectOneEvent(
      t,
      { action: "access.user.delete", outcome: "success", username: "chefe" },
      async () => ok(await asAdmin("DELETE", `/users/${user.id}`), 204),
    );
    let role!: Json;
    await expectOneEvent(
      t,
      { action: "access.role.create", outcome: "success", username: "chefe" },
      async () => {
        role = await json(ok(await asAdmin("POST", "/roles", { name: "Auditores" }), 201));
      },
    );
    await expectOneEvent(
      t,
      { action: "access.role.update", outcome: "success", username: "chefe" },
      async () =>
        ok(
          await asAdmin("PUT", `/roles/${role.id}`, {
            name: "Auditores",
            permissions: [{ resource: "audit.events", action: "view", scope: "all" }],
            version: role.version,
          }),
          200,
        ),
    );
    await expectOneEvent(
      t,
      { action: "access.role.delete", outcome: "success", username: "chefe" },
      async () => ok(await asAdmin("DELETE", `/roles/${role.id}`), 204),
    );
    let area!: Json;
    await expectOneEvent(
      t,
      { action: "access.area.create", outcome: "success", username: "chefe" },
      async () => {
        area = await json(ok(await asAdmin("POST", "/areas", { name: "RH" }), 201));
      },
    );
    await expectOneEvent(
      t,
      { action: "access.area.update", outcome: "success", username: "chefe" },
      async () =>
        ok(
          await asAdmin("PATCH", `/areas/${area.id}`, { name: "Recursos Humanos", version: area.version }),
          200,
        ),
    );
    await expectOneEvent(
      t,
      { action: "access.area.delete", outcome: "success", username: "chefe" },
      async () => ok(await asAdmin("DELETE", `/areas/${area.id}`), 204),
    );

    // ---- recusa por permissão (FR-030: recusas também são registradas)
    const viewer = await t.userSession({
      username: "leo",
      role: [{ resource: "access.users", action: "view", scope: "all" }],
    });
    await expectOneEvent(t, { action: "access.users.create", outcome: "denied", username: "leo" }, async () =>
      ok(
        await t.request("POST", "/users", {
          session: viewer,
          body: { username: "x", displayName: "X", roleId: editorRole.id, password: TEST_PASSWORD },
        }),
        403,
      ),
    );

    // ---- US4: backup
    let backupId!: number;
    await expectOneEvent(t, { action: "backup.create", outcome: "success", username: "chefe" }, async () => {
      backupId = (await json(ok(await asAdmin("POST", "/backups"), 202))).id;
      await idle(svc);
    });
    const list = await json(await asAdmin("GET", "/backups"));
    await expectOneEvent(t, { action: "backup.schedule", outcome: "success", username: "chefe" }, async () =>
      ok(
        await asAdmin("PUT", "/backups/schedule", {
          enabled: true,
          time: "03:00",
          retentionDays: 10,
          version: list.scheduleVersion,
        }),
        200,
      ),
    );
    let file!: Uint8Array;
    await expectOneEvent(
      t,
      { action: "backup.download", outcome: "success", username: "chefe" },
      async () => {
        file = new Uint8Array(
          await ok(await asAdmin("GET", `/backups/${backupId}/download`), 200).arrayBuffer(),
        );
      },
    );
    let uploadedId!: number;
    await expectOneEvent(t, { action: "backup.upload", outcome: "success", username: "chefe" }, async () => {
      uploadedId = (
        await json(ok(await t.request("PUT", "/backups/upload", { session: admin, rawBody: file }), 201))
      ).id;
    });
    await expectOneEvent(t, { action: "backup.delete", outcome: "success", username: "chefe" }, async () =>
      ok(await asAdmin("DELETE", `/backups/${uploadedId}`), 204),
    );
    await expectOneEvent(
      t,
      { action: "backup.password_change", outcome: "denied", username: "chefe" },
      async () =>
        ok(
          await asAdmin("PUT", "/backups/password", {
            currentPassword: "nao-e-esta-aqui",
            newPassword: "nova-senha-backup-9",
          }),
          400,
        ),
    );
    await expectOneEvent(
      t,
      { action: "backup.password_change", outcome: "success", username: "chefe" },
      async () =>
        ok(
          await asAdmin("PUT", "/backups/password", {
            currentPassword: BACKUP_PASSWORD,
            newPassword: "nova-senha-backup-9",
          }),
          204,
        ),
    );
    await expectOneEvent(t, { action: "backup.restore", outcome: "denied", username: "chefe" }, async () =>
      ok(
        await asAdmin("POST", `/backups/${backupId}/restore`, {
          confirm: "RESTAURAR",
          backupPassword: BACKUP_PASSWORD,
        }),
        400,
      ),
    );

    // ---- US5: exportar também é registrado
    await expectOneEvent(t, { action: "audit.export", outcome: "success", username: "chefe" }, async () =>
      ok(await asAdmin("GET", "/audit/export.csv"), 200).text(),
    );

    // ---- por último a restauração: depois dela as sessões caem
    await expectOneEvent(t, { action: "backup.restore", outcome: "success", username: "chefe" }, async () => {
      ok(
        await asAdmin("POST", `/backups/${backupId}/restore`, {
          confirm: "RESTAURAR",
          backupPassword: "nova-senha-backup-9",
        }),
        202,
      );
      await idle(svc);
    });
  });
});

// ---------------------------------------------------------------- fase 002 (site e diretório)

/** Ambiente de cada caso da fase 002: app novo, com um administrador logado no painel. */
interface PhaseEnv {
  t: TestApp;
  admin: TestSession;
  asAdmin(method: string, path: string, body?: unknown): Promise<Response>;
}

/** Ação que deve gerar exatamente um evento, e a chamada que a produz. */
interface PhaseCase {
  expected: Expected;
  /** Campos esperados no `summary` do evento novo (data-model.md, "Auditoria"). */
  summary?: Json | (() => Json);
  run(env: PhaseEnv): Promise<unknown>;
}

/** `summary` do último evento da ação. */
function lastSummary(t: TestApp, action: string): Json {
  const row = t.db
    .get()
    .prepare("SELECT summary FROM audit_events WHERE action = ? ORDER BY id DESC LIMIT 1")
    .get(action) as { summary: string };
  return JSON.parse(row.summary) as Json;
}

/** Estado compartilhado pelos casos de páginas (rodam em ordem no mesmo app). */
const pageCase = { id: 0, homeId: 0, author: undefined as TestSession | undefined };

async function okJson(res: Response, status: number): Promise<Json> {
  const text = await res.text();
  expect(res.status, text).toBe(status);
  return text ? (JSON.parse(text) as Json) : {};
}

/** Página do caso, lida pelo painel (para `version` e `draft.rev` atuais). */
async function currentPage(env: PhaseEnv): Promise<Json> {
  return okJson(await env.asAdmin("GET", `/site/pages/${pageCase.id}`), 200);
}

/** Autor (perfil da semente: `site.pages` view all, create, edit own; sem `publish`). */
async function authorSession(env: PhaseEnv): Promise<TestSession> {
  if (pageCase.author) return pageCase.author;
  const role = env.t.db.get().prepare("SELECT id FROM access_roles WHERE seed_key = 'author'").get() as {
    id: number;
  };
  pageCase.author = await env.t.userSession({ username: "autora", role: role.id });
  return pageCase.author;
}

/** Páginas e revisão (T057): sucessos do Administrador e recusas por permissão do Autor. */
const PAGE_AUDIT_CASES: PhaseCase[] = [
  {
    expected: { action: "site.page.create", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria" },
    async run(env) {
      pageCase.id = 0;
      pageCase.author = undefined;
      const created = await okJson(
        await env.asAdmin("POST", "/site/pages", { title: "Auditoria", slug: "auditoria" }),
        201,
      );
      pageCase.id = created.id;
    },
  },
  {
    expected: { action: "site.page.update", outcome: "success", username: "chefe" },
    summary: () => ({ slug: "auditoria", rev: 2, origem: "manual", campos: { titulo: { de: "Auditoria" } } }),
    async run(env) {
      const p = await currentPage(env);
      await okJson(
        await env.asAdmin("PUT", `/site/pages/${pageCase.id}/draft`, {
          title: "Auditoria revista",
          loginOnly: false,
          doc: pageDoc(),
          version: p.version,
        }),
        200,
      );
    },
  },
  {
    expected: { action: "site.page.update", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria", rev: 3, origem: "auto" },
    async run(env) {
      const p = await currentPage(env);
      await okJson(
        await env.asAdmin("PUT", `/site/pages/${pageCase.id}/draft`, {
          title: "Auditoria revista",
          loginOnly: false,
          doc: pageDoc(),
          version: p.version,
          autosave: true,
        }),
        200,
      );
    },
  },
  // recusa do serviço: o Autor só edita as próprias páginas (`edit own`)
  {
    expected: { action: "site.pages.edit", outcome: "denied", username: "autora" },
    async run(env) {
      const author = await authorSession(env);
      const p = await currentPage(env);
      const res = await env.t.request("PUT", `/site/pages/${pageCase.id}/draft`, {
        session: author,
        body: { title: "Do Autor", loginOnly: false, doc: pageDoc(), version: p.version },
      });
      expect(res.status).toBe(403);
    },
  },
  {
    expected: { action: "site.page.submit", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria", rev: 3 },
    async run(env) {
      const p = await currentPage(env);
      await okJson(
        await env.asAdmin("POST", `/site/pages/${pageCase.id}/submit`, { version: p.version }),
        200,
      );
    },
  },
  // recusa da guarda: o Autor não tem `publish` (nem para devolver)
  {
    expected: { action: "site.pages.publish", outcome: "denied", username: "autora" },
    async run(env) {
      const author = await authorSession(env);
      const p = await currentPage(env);
      const res = await env.t.request("POST", `/site/pages/${pageCase.id}/return`, {
        session: author,
        body: { comment: "Não posso devolver.", version: p.version },
      });
      expect(res.status).toBe(403);
    },
  },
  {
    expected: { action: "site.page.return", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria", rev: 3 },
    async run(env) {
      const p = await currentPage(env);
      await okJson(
        await env.asAdmin("POST", `/site/pages/${pageCase.id}/return`, {
          comment: "Revise o título.",
          version: p.version,
        }),
        200,
      );
    },
  },
  {
    expected: { action: "site.page.publish", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria", versao: 1, rev: 3 },
    async run(env) {
      const p = await currentPage(env);
      await okJson(
        await env.asAdmin("POST", `/site/pages/${pageCase.id}/publish`, {
          version: p.version,
          draftRev: p.draft.rev,
        }),
        200,
      );
    },
  },
  {
    expected: { action: "site.page.unpublish", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria", versao: 1 },
    async run(env) {
      const p = await currentPage(env);
      await okJson(
        await env.asAdmin("POST", `/site/pages/${pageCase.id}/unpublish`, { version: p.version }),
        200,
      );
    },
  },
  {
    expected: { action: "site.page.restore", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria", versaoRestaurada: 1, rev: 4 },
    async run(env) {
      const p = await currentPage(env);
      await okJson(
        await env.asAdmin("POST", `/site/pages/${pageCase.id}/versions/1/restore`, { version: p.version }),
        200,
      );
    },
  },
  {
    expected: { action: "site.page.publish", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria", versao: 2, rev: 4 },
    async run(env) {
      const p = await currentPage(env);
      await okJson(
        await env.asAdmin("POST", `/site/pages/${pageCase.id}/publish`, {
          version: p.version,
          draftRev: p.draft.rev,
        }),
        200,
      );
    },
  },
  {
    expected: { action: "site.page.sethome", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria", anterior: SEED_HOME_SLUG },
    async run(env) {
      const list = await okJson(await env.asAdmin("GET", "/site/pages"), 200);
      pageCase.homeId = (list.items as Json[]).find((i) => i.isHome)?.id;
      const p = await currentPage(env);
      await okJson(await env.asAdmin("POST", `/site/pages/${pageCase.id}/home`, { version: p.version }), 200);
    },
  },
  {
    expected: { action: "site.page.sethome", outcome: "success", username: "chefe" },
    summary: { slug: SEED_HOME_SLUG, anterior: "auditoria" },
    async run(env) {
      const home = await okJson(await env.asAdmin("GET", `/site/pages/${pageCase.homeId}`), 200);
      await okJson(
        await env.asAdmin("POST", `/site/pages/${pageCase.homeId}/home`, { version: home.version }),
        200,
      );
    },
  },
  {
    expected: { action: "site.page.delete", outcome: "success", username: "chefe" },
    summary: { slug: "auditoria", referencias: 0 },
    async run(env) {
      const p = await currentPage(env);
      const res = await env.asAdmin("DELETE", `/site/pages/${pageCase.id}?version=${p.version}`);
      expect(res.status, await res.text()).toBe(204);
    },
  },
];

/** Estado compartilhado pelos casos de imagens (rodam em ordem no mesmo app). */
const imageCase = { id: 0, sha256: "", version: 1 };
const IMAGE_FIXTURE = resolve(fileURLToPath(import.meta.url), "../fixtures/images/base.png");

/**
 * Imagens (T057): pelas rotas `/site/images` (T074), o envio (`site.image.upload`), a edição do
 * texto alternativo padrão (`site.image.update`) e a exclusão manual (`site.image.delete` com
 * `motivo: "manual"`) pelo Administrador; a exclusão pela limpeza automática (`site.images.gc`)
 * grava `site.image.delete` como sistema, com `motivo: "sem_uso"`.
 */
const IMAGE_AUDIT_CASES: PhaseCase[] = [
  {
    expected: { action: "site.image.upload", outcome: "success", username: "chefe" },
    summary: () => ({ sha256: imageCase.sha256, mime: "image/png", duplicada: false }),
    async run(env) {
      const res = await env.t.request("POST", "/site/images", {
        session: env.admin,
        rawBody: new Uint8Array(readFileSync(IMAGE_FIXTURE)),
      });
      const body = await okJson(res, 201);
      imageCase.id = body.id;
      imageCase.sha256 = body.sha256;
      imageCase.version = 1;
      expect(imageCase.sha256).toMatch(/^[0-9a-f]{64}$/);
    },
  },
  {
    expected: { action: "site.image.update", outcome: "success", username: "chefe" },
    summary: () => ({ sha256: imageCase.sha256, alteracoes: { altDefault: { de: null, para: "Brasão" } } }),
    async run(env) {
      const body = await okJson(
        await env.asAdmin("PATCH", `/site/images/${imageCase.id}`, {
          altDefault: "Brasão",
          version: imageCase.version,
        }),
        200,
      );
      imageCase.version = body.version;
    },
  },
  {
    expected: { action: "site.image.delete", outcome: "success", username: "chefe" },
    summary: () => ({ sha256: imageCase.sha256, motivo: "manual" }),
    async run(env) {
      const res = await env.t.request("DELETE", `/site/images/${imageCase.id}`, {
        session: env.admin,
        query: { version: String(imageCase.version) },
      });
      expect(res.status, await res.text()).toBe(204);
    },
  },
  {
    expected: { action: "site.image.delete", outcome: "success", username: "sistema" },
    summary: { sha256: "a".repeat(64), motivo: "sem_uso" },
    async run(env) {
      const now = env.t.clock.now().getTime();
      const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();
      // imagem sem nenhuma referência há mais de 30 dias
      env.t.db
        .get()
        .prepare(
          `INSERT INTO site_images (sha256, mime, ext, bytes, width, height, version, uploaded_by, uploaded_at, unused_since)
           VALUES (?, 'image/png', 'png', 1, 10, 10, 1, NULL, ?, ?)`,
        )
        .run("a".repeat(64), daysAgo(40), daysAgo(31));
      const job = env.t.core.jobs.find((j) => j.id === IMAGE_GC_JOB_ID);
      expect(job, "job site.images.gc registrado").toBeDefined();
      await job?.run(new AbortController().signal);
    },
  },
];

const GLOBAL_DOCS = { nav: () => navDoc(), header: () => headerDoc(), footer: () => footerDoc() };

/** Menu, cabeçalho e rodapé (T112): salvamento manual, automático e publicação. */
function globalAuditCases(key: keyof typeof GLOBAL_DOCS): PhaseCase[] {
  const path = `/site/globals/${key}`;
  const current = async (env: PhaseEnv) => okJson(await env.asAdmin("GET", path), 200);
  const save = async (env: PhaseEnv, autosave: boolean) => {
    const { version } = await current(env);
    const body = { doc: GLOBAL_DOCS[key](), version, autosave };
    await okJson(await env.asAdmin("PUT", `${path}/draft`, body), 200);
  };
  return [
    {
      expected: { action: `site.${key}.update`, outcome: "success", username: "chefe" },
      summary: { rev: 2, origem: "manual" },
      run: (env) => save(env, false),
    },
    {
      expected: { action: `site.${key}.update`, outcome: "success", username: "chefe" },
      summary: () => ({ rev: 3, origem: "auto", sessao: expect.stringMatching(/^[0-9a-z]{12}$/) }),
      run: (env) => save(env, true),
    },
    {
      expected: { action: `site.${key}.publish`, outcome: "success", username: "chefe" },
      summary: { versao: 2, rev: 3 },
      async run(env) {
        const { version, draft } = await current(env);
        await okJson(await env.asAdmin("POST", `${path}/publish`, { version, draftRev: draft.rev }), 200);
      },
    },
  ];
}

/**
 * Seção `site.*` (FR-035): cada história acrescenta aqui as ações que cria, na ordem em que podem
 * rodar no mesmo app — páginas e revisão, inclusive as recusas por permissão do Autor (T057);
 * `site.nav|header|footer.update` (manual e automática) e `.publish` (T112); `.restore` (T137);
 * tema, seções salvas e modelos (T155). Documentos válidos vêm de `./helpers/site-docs.ts`.
 */
const SITE_AUDIT_CASES: PhaseCase[] = [
  ...PAGE_AUDIT_CASES,
  ...IMAGE_AUDIT_CASES,
  ...globalAuditCases("nav"),
  ...globalAuditCases("header"),
  ...globalAuditCases("footer"),
];

/** Ids dos itens criados pelos casos do diretório (rodam em ordem no mesmo app). */
const directoryCase: Record<string, number> = {};

/** Criar, alterar e excluir um tipo de item do diretório: um evento por operação. */
function directoryAuditCases(
  item: "category" | "department" | "system",
  path: string,
  body: Json,
  patch: Json,
  created: Json,
  updated: Json,
  removed: Json = created,
): { create: PhaseCase; update: PhaseCase; remove: PhaseCase } {
  const expected = (op: string): Expected => ({
    action: `directory.${item}.${op}`,
    outcome: "success",
    username: "chefe",
  });
  return {
    create: {
      expected: expected("create"),
      summary: created,
      async run(env) {
        directoryCase[item] = (await okJson(await env.asAdmin("POST", path, body), 201)).id;
      },
    },
    update: {
      expected: expected("update"),
      summary: updated,
      async run(env) {
        const url = `${path}/${directoryCase[item]}`;
        await okJson(await env.asAdmin("PATCH", url, { ...patch, version: 1 }), 200);
      },
    },
    remove: {
      expected: expected("delete"),
      summary: removed,
      async run(env) {
        await okJson(await env.asAdmin("DELETE", `${path}/${directoryCase[item]}?version=2`), 204);
      },
    },
  };
}

const categoryAudit = directoryAuditCases(
  "category",
  "/directory/categories",
  { kind: "department", name: "Unidades" },
  { name: "Setores" },
  { tipo: "department", nome: "Unidades" },
  { tipo: "department", alteracoes: { nome: { de: "Unidades", para: "Setores" } } },
  { tipo: "department", nome: "Setores" },
);
const departmentAudit = directoryAuditCases(
  "department",
  "/directory/departments",
  { name: "Administração", acronym: "ADM", phone: "4000-1234" },
  { phone: "4000-9999" },
  { sigla: "ADM" },
  { sigla: "ADM", alteracoes: { phone: { de: "4000-1234", para: "4000-9999" } } },
);
const systemAudit = directoryAuditCases(
  "system",
  "/directory/systems",
  { name: "Protocolo", url: "https://protocolo.exemplo.gov.br" },
  { active: false },
  { nome: "Protocolo" },
  { nome: "Protocolo", alteracoes: { active: { de: true, para: false } } },
);

/**
 * Seção `directory.*` (FR-035; T122): categorias, departamentos, sistemas, ordem e a recusa por
 * permissão. A visibilidade e o CSV (a importação com um único evento e as contagens) entram com
 * as rotas deles.
 */
const DIRECTORY_AUDIT_CASES: PhaseCase[] = [
  categoryAudit.create,
  categoryAudit.update,
  departmentAudit.create,
  departmentAudit.update,
  systemAudit.create,
  systemAudit.update,
  {
    expected: { action: "directory.reorder", outcome: "success", username: "chefe" },
    summary: { colecao: "categories", quantidade: 1 },
    async run(env) {
      const body = { scope: { kind: "department" }, ids: [directoryCase.category] };
      await okJson(await env.asAdmin("PUT", "/directory/categories/order", body), 204);
    },
  },
  {
    expected: { action: "directory.entries.delete", outcome: "denied", username: "leitora" },
    async run(env) {
      const session = await env.t.userSession({
        username: "leitora",
        role: [{ resource: "directory.entries", action: "view", scope: "all" }],
      });
      const path = `/directory/departments/${directoryCase.department}`;
      await okJson(await env.t.request("DELETE", path, { session, query: { version: "2" } }), 403);
    },
  },
  systemAudit.remove,
  departmentAudit.remove,
  categoryAudit.remove,
];

/** Estado compartilhado pelos casos do login do site (rodam em ordem no mesmo app). */
const siteAuthCase = { cookie: "", csrfToken: "" };

/**
 * Login do site público (T098; FR-037b, research R15): `auth.login`, `auth.logout` e
 * `auth.password` pelas rotas `/public/auth/*` levam `{ canal: "site" }` no resumo; a recusa do
 * Administrador grava `auth.login` negado com `motivo: "perfil_administrador"` (a resposta é o
 * mesmo `401` da senha errada). A troca de senha pelo site é só a obrigatória.
 */
const AUTH_SITE_AUDIT_CASES: PhaseCase[] = [
  {
    expected: { action: "auth.login", outcome: "denied", username: "chefe" },
    summary: { canal: "site", motivo: "perfil_administrador" },
    async run(env) {
      // demanda declarada, como o `site` faz com uma página "somente com login" publicada
      env.t.ctx.service<SessionService>("auth").registerPublicLoginDemand(() => true);
      const res = await env.t.request("POST", "/public/auth/login", {
        body: { username: "chefe", password: TEST_PASSWORD },
      });
      await okJson(res, 401);
      expect(res.headers.getSetCookie().some((h) => h.startsWith("nexhub_session="))).toBe(false);
    },
  },
  {
    expected: { action: "auth.login", outcome: "success", username: "bia" },
    summary: { canal: "site" },
    async run(env) {
      await env.t.createUser({ username: "bia", mustChangePassword: true });
      const res = await env.t.request("POST", "/public/auth/login", {
        body: { username: "bia", password: TEST_PASSWORD },
      });
      const cookie = res.headers.getSetCookie().find((h) => h.startsWith("nexhub_session=")) ?? "";
      const body = await okJson(res, 200);
      expect(body.mustChangePassword).toBe(true);
      siteAuthCase.cookie = cookie.split(";")[0] as string;
      siteAuthCase.csrfToken = body.csrfToken as string;
    },
  },
  {
    expected: { action: "auth.password", outcome: "success", username: "bia" },
    summary: { canal: "site" },
    async run(env) {
      await okJson(
        await env.t.request("POST", "/public/auth/password", {
          headers: { cookie: siteAuthCase.cookie },
          csrf: siteAuthCase.csrfToken,
          body: { currentPassword: TEST_PASSWORD, newPassword: "Nova-Senha-Da-Bia-2026" },
        }),
        204,
      );
    },
  },
  {
    expected: { action: "auth.logout", outcome: "success", username: "bia" },
    summary: { canal: "site" },
    async run(env) {
      await okJson(
        await env.t.request("POST", "/public/auth/logout", {
          headers: { cookie: siteAuthCase.cookie },
          csrf: siteAuthCase.csrfToken,
        }),
        204,
      );
    },
  },
];

/** Ações distintas já gravadas com o prefixo (ex.: `site.`). */
function actionsWithPrefix(t: TestApp, prefix: string): string[] {
  return (
    t.db
      .get()
      .prepare("SELECT DISTINCT action FROM audit_events WHERE substr(action, 1, ?) = ? ORDER BY action")
      .all(prefix.length, prefix) as Array<{ action: string }>
  ).map((r) => r.action);
}

async function runPhaseCases(prefix: string, cases: PhaseCase[]) {
  const t = await createTestApp();
  const admin = t.loginAs(await t.createUser({ role: "admin", username: "chefe" }));
  const env: PhaseEnv = {
    t,
    admin,
    asAdmin: (method, path, body) =>
      t.request(method, path, { session: admin, ...(body !== undefined ? { body } : {}) }),
  };
  for (const c of cases) {
    expect(c.expected.action.startsWith(prefix), `${c.expected.action} fora de ${prefix}*`).toBe(true);
    await expectOneEvent(t, c.expected, () => c.run(env));
    if (c.summary) {
      const want = typeof c.summary === "function" ? c.summary() : c.summary;
      expect(lastSummary(t, c.expected.action), `${c.expected.action}: summary`).toMatchObject(want);
    }
  }
  // nenhuma ação do prefixo sem caso declarado (nem a semente, nem efeitos colaterais)
  const declared = new Set(cases.map((c) => c.expected.action));
  expect(actionsWithPrefix(t, prefix).filter((a) => !declared.has(a))).toEqual([]);
}

describe("cobertura da auditoria da fase 002 (FR-035, SC-008)", () => {
  it("site.*: cada ação aparece uma vez, com usuário, ação e resultado corretos", async () => {
    await runPhaseCases("site.", SITE_AUDIT_CASES);
  });

  it("directory.*: cada ação aparece uma vez, com usuário, ação e resultado corretos", async () => {
    await runPhaseCases("directory.", DIRECTORY_AUDIT_CASES);
  });

  it('auth.* do login do site: `{ canal: "site" }` e a recusa do Administrador', async () => {
    await runPhaseCases("auth.", AUTH_SITE_AUDIT_CASES);
  });
});
