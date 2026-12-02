import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp, type TestSession } from "../../../test/helpers/app.ts";
import { insertDocument } from "../../../test/helpers/test-documents.ts";

// T072: áreas (FR-023a/023b) e alcance por área com `test.documents` (US3-8).

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;

async function setup() {
  const t = await createTestApp();
  const admin = await t.userSession({ role: "admin" });
  return { t, admin };
}

async function newArea(t: TestApp, s: TestSession, name: string): Promise<Json> {
  const res = await t.request("POST", "/areas", { session: s, body: { name } });
  expect(res.status).toBe(201);
  return json(res);
}

describe("/areas", () => {
  it("cria, lista em ordem e recusa nome repetido sem diferenciar maiúsculas", async () => {
    const { t, admin } = await setup();
    await newArea(t, admin, "RH");
    await newArea(t, admin, "Comunicação");
    const dup = await t.request("POST", "/areas", { session: admin, body: { name: "rh" } });
    expect(dup.status).toBe(409);
    expect(
      (await t.request("POST", "/areas", { session: admin, body: { name: "COMUNICAÇÃO" } })).status,
    ).toBe(409);
    expect((await json(dup)).error.fields.name).toMatch(/Já existe/);
    const { items } = await json(await t.request("GET", "/areas", { session: admin }));
    expect(items.map((a: Json) => [a.name, a.active])).toEqual([
      ["Comunicação", true],
      ["RH", true],
    ]);
  });

  it("renomeia e desativa com version; versão antiga dá 409", async () => {
    const { t, admin } = await setup();
    const area = await newArea(t, admin, "RH");
    const renamed = await t.request("PATCH", `/areas/${area.id}`, {
      session: admin,
      body: { name: "Recursos Humanos", version: 1 },
    });
    expect(await json(renamed)).toMatchObject({ name: "Recursos Humanos", active: true, version: 2 });
    const off = await t.request("PATCH", `/areas/${area.id}`, {
      session: admin,
      body: { active: false, version: 2 },
    });
    expect(await json(off)).toMatchObject({ active: false, version: 3 });
    const stale = await t.request("PATCH", `/areas/${area.id}`, {
      session: admin,
      body: { name: "X", version: 2 },
    });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.reason).toBe("version_mismatch");
  });

  it("exclusão recusada com itens vinculados ou permissão que cita a área; livre, exclui", async () => {
    const { t, admin } = await setup();
    const withItems = await newArea(t, admin, "Com itens");
    const withPermission = await newArea(t, admin, "Com permissão");
    const free = await newArea(t, admin, "Livre");
    insertDocument(t.ctx, admin.user.id, withItems.id);
    t.createRole("Restrito", [
      { resource: "test.documents", action: "view", scope: "all", areaIds: [withPermission.id] },
    ]);

    for (const area of [withItems, withPermission]) {
      const res = await t.request("DELETE", `/areas/${area.id}`, { session: admin });
      expect(res.status).toBe(409);
      const { error } = await json(res);
      expect(error.reason).toBe("area_in_use");
      expect(error.message).toMatch(/Desative-a/);
    }
    expect((await t.request("DELETE", `/areas/${free.id}`, { session: admin })).status).toBe(204);
  });
});

describe("alcance Próprios + área com test.documents (US3-8)", () => {
  async function scenario() {
    const { t, admin } = await setup();
    const rh = (await newArea(t, admin, "RH")).id as number;
    const com = (await newArea(t, admin, "Comunicação")).id as number;
    const roleId = t.createRole("Editor RH", [
      { resource: "test.documents", action: "view", scope: "own", areaIds: [rh] },
      { resource: "test.documents", action: "edit", scope: "own", areaIds: [rh] },
    ]);
    const me = t.loginAs(await t.createUser({ role: roleId }));
    const other = await t.createUser({ role: roleId });
    const docs = {
      ownRh: insertDocument(t.ctx, me.user.id, rh, "meu RH"),
      ownCom: insertDocument(t.ctx, me.user.id, com, "meu Comunicação"),
      otherRh: insertDocument(t.ctx, other.id, rh, "outro RH"),
    };
    const edit = (id: number) =>
      t.request("PATCH", `/test/documents/${id}`, { session: me, body: { title: "Editado" } });
    const visible = async () =>
      (await json(await t.request("GET", "/test/documents", { session: me }))).items as number[];
    return { t, admin, rh, com, me, docs, edit, visible };
  }

  it("edita o próprio item da área RH; recusa o próprio em Comunicação e o de outro em RH", async () => {
    const { docs, edit, visible } = await scenario();
    expect((await edit(docs.ownRh)).status).toBe(200);
    expect((await edit(docs.ownCom)).status).toBe(404);
    expect((await edit(docs.otherRh)).status).toBe(404);
    expect(await visible()).toEqual([docs.ownRh]);
  });

  it("desativar a área ou tentar excluí-la nunca amplia o alcance", async () => {
    const { t, admin, rh, docs, edit, visible } = await scenario();
    const off = await t.request("PATCH", `/areas/${rh}`, {
      session: admin,
      body: { active: false, version: 1 },
    });
    expect(off.status).toBe(200);
    expect(await visible()).toEqual([docs.ownRh]);
    expect((await edit(docs.ownCom)).status).toBe(404);

    const del = await t.request("DELETE", `/areas/${rh}`, { session: admin });
    expect(del.status).toBe(409);
    expect(await visible()).toEqual([docs.ownRh]);
  });

  it("reduzir as áreas do perfil vale na próxima ação (US3-9)", async () => {
    const { t, admin, me, docs, edit } = await scenario();
    const role = await json(await t.request("GET", `/roles/${me.user.role.id}`, { session: admin }));
    const res = await t.request("PUT", `/roles/${role.id}`, {
      session: admin,
      body: {
        name: role.name,
        description: role.description,
        version: role.version,
        permissions: [
          { resource: "test.documents", action: "view", scope: "own", allAreas: false, areaIds: [] },
          { resource: "test.documents", action: "edit", scope: "own", allAreas: false, areaIds: [] },
        ],
      },
    });
    expect(res.status).toBe(200);
    // sem nenhuma área a permissão não vale para nada: recusa já na verificação da rota
    expect((await edit(docs.ownRh)).status).toBe(403);
  });
});
