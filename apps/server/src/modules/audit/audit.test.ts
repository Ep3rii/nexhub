import { AUDIT_EXPORT_MAX_ROWS } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../../../test/helpers/app.ts";
import { purgeOldEvents } from "./retention.ts";
import { csvField } from "./routes.ts";

// T098: consulta, exportação CSV e retenção da auditoria (FR-030–032, contracts/api.md).

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;

function seed(t: TestApp, rows: Array<Partial<Record<string, string | number | null>>>) {
  const insert = t.db.get().prepare(
    `INSERT INTO audit_events (at, user_id, username, ip, action, resource, item_id, outcome, summary)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of rows) {
    insert.run(
      (r.at as string) ?? "2026-12-01T10:00:00.000Z",
      (r.user_id as number | null) ?? null,
      (r.username as string) ?? "anônimo",
      (r.ip as string) ?? "10.0.0.1",
      (r.action as string) ?? "auth.login",
      (r.resource as string) ?? "",
      (r.item_id as string | null) ?? null,
      (r.outcome as string) ?? "success",
      (r.summary as string) ?? "{}",
    );
  }
}

async function setup() {
  const t = await createTestApp();
  const admin = await t.userSession({ role: "admin", username: "chefe" });
  // eventos de exemplo em dias diferentes; o login do chefe também gerou eventos
  seed(t, [
    {
      at: "2026-11-01T09:00:00.000Z",
      user_id: 7,
      username: "ana",
      action: "access.user.create",
      resource: "access.users",
      item_id: "9",
      summary: '{"usuario":"bia"}',
    },
    {
      at: "2026-11-15T09:00:00.000Z",
      user_id: 7,
      username: "ana",
      action: "access.user.delete",
      resource: "access.users",
      outcome: "denied",
    },
    {
      at: "2026-11-20T09:00:00.000Z",
      user_id: 8,
      username: "caio",
      action: "backup.create",
      resource: "backup.runs",
      outcome: "error",
    },
  ]);
  return { t, admin };
}

describe("/audit", () => {
  it("lista do mais recente para o mais antigo, com paginação", async () => {
    const { t, admin } = await setup();
    const page1 = await json(await t.request("GET", "/audit", { session: admin, query: { pageSize: "2" } }));
    expect(page1.total).toBeGreaterThanOrEqual(3);
    expect(page1.items).toHaveLength(2);
    const all = await json(await t.request("GET", "/audit", { session: admin, query: { pageSize: "100" } }));
    const ats = all.items.map((e: Json) => e.at);
    expect([...ats].sort().reverse()).toEqual(ats);
    const page2 = await json(
      await t.request("GET", "/audit", { session: admin, query: { pageSize: "2", page: "2" } }),
    );
    expect(page2.items[0].id).not.toBe(page1.items[0].id);
  });

  it("filtra por período, usuário, ação, recurso e resultado", async () => {
    const { t, admin } = await setup();
    const q = async (query: Record<string, string>) =>
      (await json(await t.request("GET", "/audit", { session: admin, query }))).items.map(
        (e: Json) => e.action,
      );
    expect(await q({ userId: "7" })).toEqual(["access.user.delete", "access.user.create"]);
    expect(await q({ action: "backup.create" })).toEqual(["backup.create"]);
    expect(await q({ resource: "access.users", outcome: "denied" })).toEqual(["access.user.delete"]);
    // período: `from` inclusivo, `to` exclusivo, aceita fuso (-03:00)
    expect(await q({ from: "2026-11-15T06:00:00-03:00", to: "2026-11-20T09:00:00.000Z" })).toEqual([
      "access.user.delete",
    ]);
    const bad = await t.request("GET", "/audit", {
      session: admin,
      query: { from: "2026-11-20T00:00:00Z", to: "2026-11-01T00:00:00Z" },
    });
    expect(bad.status).toBe(400);
    const detail = (
      await json(
        await t.request("GET", "/audit", {
          session: admin,
          query: { userId: "7", action: "access.user.create" },
        }),
      )
    ).items[0];
    expect(detail).toMatchObject({
      username: "ana",
      itemId: "9",
      summary: { usuario: "bia" },
      ip: "10.0.0.1",
    });
  });

  it("valores dos filtros: ações, recursos e usuários existentes", async () => {
    const { t, admin } = await setup();
    const f = await json(await t.request("GET", "/audit/facets", { session: admin }));
    expect(f.actions).toEqual(expect.arrayContaining(["access.user.create", "backup.create"]));
    expect(f.resources).toEqual(expect.arrayContaining(["access.users", "backup.runs"]));
    expect(f.users).toEqual(
      expect.arrayContaining([
        { id: 7, username: "ana" },
        { id: 8, username: "caio" },
      ]),
    );
  });

  it("CSV: BOM, `;`, aspas, proteção contra fórmulas, filtros e o próprio export auditado", async () => {
    const { t, admin } = await setup();
    seed(t, [
      {
        at: "2026-11-21T09:00:00.000Z",
        user_id: 9,
        username: '=HYPERLINK("x")',
        action: "auth.login",
        summary: '{"nota":"a;b"}',
      },
    ]);
    const res = await t.request("GET", "/audit/export.csv", {
      session: admin,
      query: { from: "2026-11-01T00:00:00Z", to: "2026-11-30T00:00:00Z" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    expect(res.headers.get("content-disposition")).toMatch(
      /attachment; filename="auditoria-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder().decode(bytes).trimEnd().split("\r\n"); // o decoder já tira o BOM
    expect(lines[0]).toBe("Data/hora (UTC);Usuário;IP;Ação;Recurso;Item;Resultado;Resumo");
    expect(lines).toHaveLength(5); // cabeçalho + 4 eventos de novembro
    expect(lines[1]).toContain(`'=HYPERLINK(""x"")`);
    expect(lines[1]).toContain('"{""nota"":""a;b""}"');
    expect(lines.some((l) => l.includes("recusado"))).toBe(true);
    const exported = (
      await json(await t.request("GET", "/audit", { session: admin, query: { action: "audit.export" } }))
    ).items;
    expect(exported[0]).toMatchObject({ username: "chefe", summary: { linhas: 4, cortado: false } });
  });

  it(`CSV para em ${AUDIT_EXPORT_MAX_ROWS} linhas e avisa no cabeçalho`, async () => {
    const { t, admin } = await setup();
    const conn = t.db.get();
    conn.exec("BEGIN");
    const insert = conn.prepare(
      "INSERT INTO audit_events (at, username, action, outcome) VALUES (?, 'massa', 'auth.login', 'success')",
    );
    for (let i = 0; i < AUDIT_EXPORT_MAX_ROWS; i++)
      insert.run(`2026-10-01T00:00:${String(i % 60).padStart(2, "0")}.000Z`);
    conn.exec("COMMIT");
    const res = await t.request("GET", "/audit/export.csv", { session: admin });
    expect(res.headers.get("x-truncated")).toBe("true");
    const text = await res.text();
    expect(text.trimEnd().split("\r\n")).toHaveLength(AUDIT_EXPORT_MAX_ROWS + 1);
  });

  it("não há rotas de escrita; perfil sem permissão recebe 403; permissão da matriz libera", async () => {
    const { t, admin } = await setup();
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect((await t.request(m, "/audit", { session: admin, body: {} })).status, m).toBe(404);
    }
    const plain = await t.userSession({ role: [{ resource: "access.users", action: "view", scope: "all" }] });
    expect((await t.request("GET", "/audit", { session: plain })).status).toBe(403);
    const auditor = await t.userSession({
      role: [{ resource: "audit.events", action: "view", scope: "all" }],
    });
    expect((await t.request("GET", "/audit", { session: auditor })).status).toBe(200);
    expect((await t.request("GET", "/audit/export.csv", { session: auditor })).status).toBe(200);
  });
});

describe("retenção de 365 dias", () => {
  it("apaga só eventos com mais de 365 dias, e só pela rotina", async () => {
    const { t } = await setup();
    seed(t, [
      { at: "2025-11-01T00:00:00.000Z", action: "antigo" },
      { at: "2025-12-10T00:00:00.000Z", action: "recente" },
    ]);
    const conn = t.db.get();
    expect(() => conn.prepare("DELETE FROM audit_events WHERE action = 'antigo'").run()).toThrow();
    expect(() =>
      conn.prepare("UPDATE audit_events SET action = 'x' WHERE action = 'antigo'").run(),
    ).toThrow();

    expect(purgeOldEvents(t.ctx)).toBe(1); // relógio do teste: 2026-12-02
    const actions = (conn.prepare("SELECT action FROM audit_events").all() as Array<{ action: string }>).map(
      (r) => r.action,
    );
    expect(actions).not.toContain("antigo");
    expect(actions).toContain("recente");
    // depois da rotina, o gatilho volta a recusar
    expect(() => conn.prepare("DELETE FROM audit_events WHERE action = 'recente'").run()).toThrow();
  });

  it("o job de retenção está registrado no boot", async () => {
    const t = await createTestApp();
    expect(t.core.jobs.map((j) => j.id)).toContain("audit.retention");
  });

  it("o job de retenção registra `audit.retention` também quando nada é removido", async () => {
    const t = await createTestApp();
    const job = t.core.jobs.find((j) => j.id === "audit.retention");
    await job?.run(new AbortController().signal);
    const row = t.db
      .get()
      .prepare("SELECT username, outcome, summary FROM audit_events WHERE action = 'audit.retention'")
      .get() as { username: string; outcome: string; summary: string } | undefined;
    expect(row).toMatchObject({ username: "sistema", outcome: "success" });
    expect(JSON.parse(row?.summary ?? "{}")).toMatchObject({ removidos: 0 });
  });
});

describe("csvField", () => {
  it.each([
    ["simples", "simples"],
    ["a;b", '"a;b"'],
    ['diz "oi"', '"diz ""oi"""'],
    ["=1+1", "'=1+1"],
    ["+55 11", "'+55 11"],
    ["-x", "'-x"],
    ["@soma", "'@soma"],
    ["linha\nnova", '"linha\nnova"'],
  ])("%s", (input, out) => expect(csvField(input)).toBe(out));
});
