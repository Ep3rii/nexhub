import { describe, expect, it } from "vitest";
import { createTestApp } from "./helpers/app.ts";
import { insertDocument } from "./helpers/test-documents.ts";

/** Autorização ponta a ponta com `test.documents` (T033): alcance e áreas aplicados no serviço. */

const R = "test.documents";

async function setup() {
  const t = await createTestApp();
  const rh = t.createArea("RH");
  const ti = t.createArea("TI");
  const other = await t.createUser();
  return { t, rh, ti, other };
}

async function list(t: Awaited<ReturnType<typeof createTestApp>>, s: Parameters<typeof t.request>[2]) {
  const res = await t.request("GET", "/test/documents", s);
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: number[] }).items;
}

describe("alcance de test.documents", () => {
  it("Próprios: vê e edita só os próprios; item alheio responde 404", async () => {
    const { t, other } = await setup();
    const s = await t.userSession({
      role: [
        { resource: R, action: "view", scope: "own" },
        { resource: R, action: "edit", scope: "own" },
      ],
    });
    const mine = insertDocument(t.ctx, s.user.id);
    const theirs = insertDocument(t.ctx, other.id);
    expect(await list(t, { session: s })).toEqual([mine]);
    const ok = await t.request("PATCH", `/test/documents/${mine}`, { session: s, body: { title: "X" } });
    expect(ok.status).toBe(200);
    const no = await t.request("PATCH", `/test/documents/${theirs}`, { session: s, body: { title: "X" } });
    expect(no.status).toBe(404);
  });

  it("Todos com áreas: só itens das áreas listadas", async () => {
    const { t, rh, ti, other } = await setup();
    const s = await t.userSession({ role: [{ resource: R, action: "view", scope: "all", areaIds: [rh] }] });
    const a = insertDocument(t.ctx, other.id, rh);
    insertDocument(t.ctx, other.id, ti);
    insertDocument(t.ctx, other.id, null);
    expect(await list(t, { session: s })).toEqual([a]);
  });

  it("Próprios + área: as duas restrições valem juntas", async () => {
    const { t, rh, ti, other } = await setup();
    const s = await t.userSession({ role: [{ resource: R, action: "view", scope: "own", areaIds: [ti] }] });
    const mineTi = insertDocument(t.ctx, s.user.id, ti);
    insertDocument(t.ctx, s.user.id, rh);
    insertDocument(t.ctx, other.id, ti);
    expect(await list(t, { session: s })).toEqual([mineTi]);
  });

  it("áreas restritas sem nenhuma área = nada (remover área nunca amplia)", async () => {
    const { t, rh, other } = await setup();
    const s = await t.userSession({ role: [{ resource: R, action: "view", scope: "all", areaIds: [] }] });
    insertDocument(t.ctx, other.id, rh);
    const res = await t.request("GET", "/test/documents", { session: s });
    expect(res.status).toBe(403);
  });

  it("criar em área fora do alcance → 403", async () => {
    const { t, rh, ti } = await setup();
    const s = await t.userSession({ role: [{ resource: R, action: "create", scope: "all", areaIds: [rh] }] });
    expect(
      (await t.request("POST", "/test/documents", { session: s, body: { title: "a", areaId: rh } })).status,
    ).toBe(201);
    expect(
      (await t.request("POST", "/test/documents", { session: s, body: { title: "a", areaId: ti } })).status,
    ).toBe(403);
  });

  it("recusa audita `denied` com usuário, IP e ação", async () => {
    const { t } = await setup();
    const s = await t.userSession({ role: [] });
    expect((await t.request("DELETE", "/test/documents/1", { session: s })).status).toBe(403);
    const row = t.db
      .get()
      .prepare("SELECT username, action, resource, outcome, ip FROM audit_events WHERE outcome = 'denied'")
      .get();
    expect(row).toEqual({
      username: s.user.username,
      action: "test.documents.delete",
      resource: R,
      outcome: "denied",
      ip: "127.0.0.1",
    });
  });

  it("sessão de usuário desativado deixa de valer na requisição seguinte", async () => {
    const { t } = await setup();
    const s = await t.userSession({ role: [{ resource: R, action: "view", scope: "all" }] });
    expect((await t.request("GET", "/test/documents", { session: s })).status).toBe(200);
    t.db.get().prepare("UPDATE access_users SET status = 'disabled' WHERE id = ?").run(s.user.id);
    const res = await t.request("GET", "/test/documents", { session: s });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toMatch(/nexhub_session=;/);
  });
});
