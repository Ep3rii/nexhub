import type { PublicDirectory } from "@nexhub/shared/site/directory-public";
import { describe, expect, it } from "vitest";
import { createTestApp, type TestSession } from "../../../test/helpers/app.ts";
import { createDirectoryService } from "./service.ts";

/** T119: projeção pública do diretório (contracts/api.md, "Site público"; FR-030, FR-047). */

async function setup() {
  const t = await createTestApp();
  const s = createDirectoryService(t.ctx);
  const actor = { user: await t.createUser({ role: "admin" }) };
  const run = (sql: string, ...params: Array<string | number>) =>
    t.db
      .get()
      .prepare(sql)
      .run(...params);
  return {
    t,
    run,
    category: (kind: "department" | "system", name: string) => s.createCategory(actor, { kind, name }).id,
    department: (input: Parameters<typeof s.createDepartment>[1]) => s.createDepartment(actor, input).id,
    system: (input: Parameters<typeof s.createSystem>[1]) => s.createSystem(actor, input).id,
    show: (entity: string, field: string, visibility: string) =>
      run(
        "UPDATE directory_field_visibility SET visibility = ? WHERE entity = ? AND field = ?",
        visibility,
        entity,
        field,
      ),
    async get(query: Record<string, string> = {}, session?: TestSession) {
      const res = await t.request("GET", "/public/directory", { query, ...(session ? { session } : {}) });
      expect(res.status).toBe(200);
      return (await res.json()) as PublicDirectory;
    },
  };
}

const SYSTEM_URL = "https://sistema.exemplo.gov.br";
const names = (items: Array<{ name: string }>) => items.map((i) => i.name);

describe("GET /public/directory", () => {
  it("formato padrão: tudo público, menos o responsável; campos vazios não vêm", async () => {
    const s = await setup();
    const cat = s.category("department", "Gestão");
    s.category("department", "Sem itens");
    const contact = {
      phone: "(61) 3333-4444",
      extension: "2101",
      email: "ti@exemplo.gov.br",
      location: "Sala 1",
      hours: "8h às 18h",
    };
    const ti = s.department({
      name: "Tecnologia",
      acronym: "TI",
      categoryId: cat,
      ...contact,
      manager: "Fulana de Tal",
    });
    const sup = s.department({ name: "Suporte", acronym: "SUP", parentId: ti });
    const sei = s.system({ name: "SEI", url: SYSTEM_URL, departmentId: ti, internal: false });
    const ref = { id: ti, name: "Tecnologia", acronym: "TI" };
    expect(await s.get()).toEqual({
      visibility: {
        department: {
          acronym: "public",
          parent: "public",
          category: "public",
          phone: "public",
          extension: "public",
          email: "public",
          location: "public",
          hours: "public",
        },
        system: {
          url: "public",
          category: "public",
          description: "public",
          department: "public",
          internal: "public",
        },
      },
      categories: [{ id: cat, kind: "department", name: "Gestão", position: 0 }],
      departments: [
        { ...ref, categoryId: cat, ...contact },
        { id: sup, name: "Suporte", acronym: "SUP", parent: ref },
      ],
      systems: [{ id: sei, name: "SEI", url: SYSTEM_URL, department: ref, internal: false }],
    });
  });

  it("campo login só com sessão válida (painel ou site), não com troca de senha pendente", async () => {
    const s = await setup();
    s.department({ name: "Tecnologia", acronym: "TI", extension: "2101", email: "ti@exemplo.gov.br" });
    s.show("department", "extension", "login");
    s.show("department", "email", "hidden");

    const expectHidden = (body: PublicDirectory) => {
      expect(body.visibility.department).not.toHaveProperty("extension");
      expect(JSON.stringify(body)).not.toMatch(/2101|ti@exemplo/);
    };
    expectHidden(await s.get());
    for (const channel of ["panel", "site"] as const) {
      expectHidden(await s.get({}, await s.t.userSession({ channel, mustChangePassword: true })));
      const body = await s.get({}, await s.t.userSession({ channel }));
      expect(body.visibility.department.extension).toBe("login");
      expect(body.visibility.department).not.toHaveProperty("email");
      expect(body.departments[0]?.extension).toBe("2101");
      expect(body.departments[0]).not.toHaveProperty("email");
    }
    // cookie de sessão inválido (malformado ou desconhecido) = visitante
    const session = await s.t.userSession({ channel: "site" });
    expectHidden(await s.get({}, { ...session, token: "invalido" }));
    expectHidden(await s.get({}, { ...session, token: "x".repeat(43) }));
  });

  it("sessão de usuário desativado ou vencida = visitante", async () => {
    const s = await setup();
    s.department({ name: "Tecnologia", acronym: "TI", extension: "2101" });
    s.show("department", "extension", "login");
    const extension = async (session: TestSession) => (await s.get({}, session)).departments[0]?.extension;
    for (const channel of ["panel", "site"] as const) {
      const disabled = await s.t.userSession({ channel });
      expect(await extension(disabled)).toBe("2101");
      s.run("UPDATE access_users SET status = 'disabled' WHERE id = ?", disabled.user.id);
      expect(await extension(disabled)).toBeUndefined();

      const expired = await s.t.userSession({ channel });
      expect(await extension(expired)).toBe("2101");
      s.t.clock.advance(30 * 24 * 60 * 60_000);
      expect(await extension(expired)).toBeUndefined();
    }
  });

  it("nunca responde 304 nem com ETag: cada resposta é montada para quem pede", async () => {
    const { t } = await setup();
    const res = await t.request("GET", "/public/directory", { headers: { "if-none-match": "*" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBeNull();
    expect(res.headers.get("last-modified")).toBeNull();
  });

  it("nenhum campo oculto sai, nem para o Administrador", async () => {
    const s = await setup();
    const dc = s.category("department", "SEGREDO-categoria-d");
    const sc = s.category("system", "SEGREDO-categoria-s");
    const top = s.department({
      name: "Topo",
      acronym: "SEGREDO1",
      categoryId: dc,
      phone: "99999",
      extension: "99999",
      email: "segredo@exemplo.gov.br",
      location: "SEGREDO",
      hours: "SEGREDO",
      manager: "SEGREDO",
    });
    const sub = s.department({ name: "Sub", acronym: "SEGREDO2", parentId: top });
    const sis = s.system({
      name: "Sistema",
      url: "https://segredo.gov.br",
      categoryId: sc,
      description: "SEGREDO",
      departmentId: top,
    });
    s.run("UPDATE directory_field_visibility SET visibility = 'hidden'");
    expect(await s.get({}, await s.t.userSession({ role: "admin" }))).toEqual({
      visibility: { department: {}, system: {} },
      categories: [],
      departments: [
        { id: sub, name: "Sub" },
        { id: top, name: "Topo" },
      ],
      systems: [{ id: sis, name: "Sistema" }],
    });
    // vínculo visível com a sigla oculta: só o nome
    s.show("department", "parent", "public");
    s.show("system", "department", "public");
    const linked = await s.get();
    expect(linked.departments[0]?.parent).toEqual({ id: top, name: "Topo" });
    expect(linked.systems[0]?.department).toEqual({ id: top, name: "Topo" });
  });

  it("linha de visibilidade ausente = campo oculto", async () => {
    const s = await setup();
    s.department({ name: "Tecnologia", acronym: "TI", phone: "3333" });
    s.run("DELETE FROM directory_field_visibility WHERE field = 'phone'");
    expect((await s.get()).departments[0]).not.toHaveProperty("phone");
  });

  it("só ativos; a referência a departamento inativo é omitida", async () => {
    const s = await setup();
    const cat = s.category("department", "Só inativos");
    const off = s.department({ name: "Extinto", acronym: "EXT", categoryId: cat, active: false });
    s.department({ name: "Filho", acronym: "FIL", parentId: off });
    s.system({ name: "Ativo", url: SYSTEM_URL, departmentId: off });
    s.system({ name: "Desligado", url: SYSTEM_URL, active: false });
    const body = await s.get();
    expect(names(body.departments)).toEqual(["Filho"]);
    expect(names(body.systems)).toEqual(["Ativo"]);
    expect(JSON.stringify(body)).not.toMatch(/Extinto|EXT|Desligado|Só inativos/);
  });

  it("url e email inválidos no banco são omitidos, e o item continua", async () => {
    const s = await setup();
    s.department({ name: "Tecnologia", acronym: "TI" });
    s.system({ name: "SEI", url: SYSTEM_URL });
    s.run("UPDATE directory_departments SET email = ?, location = ' '", "x@y.gov.br?bcc=z@w.com");
    s.run("UPDATE directory_systems SET url = ?", "https://user:senha@exemplo.gov.br");
    const body = await s.get();
    expect(body.departments[0]).toEqual({ id: expect.any(Number), name: "Tecnologia", acronym: "TI" });
    expect(body.systems[0]).toEqual({ id: expect.any(Number), name: "SEI", internal: true });
  });

  it("ordem por categoria, position e nome; sem categoria no fim", async () => {
    const s = await setup();
    const a = s.category("department", "Z primeira");
    const b = s.category("department", "A segunda");
    s.department({ name: "Solto", acronym: "S" });
    s.department({ name: "B2", acronym: "B2", categoryId: b, position: 2 });
    s.department({ name: "Órgão", acronym: "B1", categoryId: b, position: 1 });
    s.department({ name: "Arquivo", acronym: "B0", categoryId: b, position: 1 });
    s.department({ name: "Último", acronym: "A", categoryId: a, position: 9 });
    const body = await s.get();
    expect(names(body.departments)).toEqual(["Último", "Arquivo", "Órgão", "B2", "Solto"]);
    expect(names(body.categories)).toEqual(["Z primeira", "A segunda"]);
    // categoria oculta: a ordem não a revela
    s.show("department", "category", "hidden");
    expect(names((await s.get()).departments)).toEqual(["Solto", "Arquivo", "Órgão", "B2", "Último"]);
  });

  it("kinds e categories filtram; vazios valem como ausentes", async () => {
    const s = await setup();
    const a = s.category("department", "A");
    const b = s.category("department", "B");
    const c = s.category("system", "C");
    s.department({ name: "DA", acronym: "DA", categoryId: a });
    s.department({ name: "DB", acronym: "DB", categoryId: b });
    s.department({ name: "D0", acronym: "D0" });
    s.system({ name: "SC", url: SYSTEM_URL, categoryId: c });
    s.system({ name: "S0", url: SYSTEM_URL });
    const list = async (q: Record<string, string>) => {
      const r = await s.get(q);
      return [r.categories, r.departments, r.systems].map((items) => names(items).join(" "));
    };
    expect(await list({ kinds: "", categories: "" })).toEqual(["A B C", "DA DB D0", "SC S0"]);
    expect(await list({ kinds: "department" })).toEqual(["A B", "DA DB D0", ""]);
    expect(await list({ kinds: "system" })).toEqual(["C", "", "SC S0"]);
    expect(await list({ categories: `${a}` })).toEqual(["A", "DA", ""]);
    expect(await list({ categories: `${b},${c}` })).toEqual(["B C", "DB", "SC"]);
    expect(await list({ kinds: "system", categories: `${a}` })).toEqual(["", "", ""]);
    expect(await list({ categories: "999999" })).toEqual(["", "", ""]);
  });

  it("categoria invisível: o filtro não revela a categoria de cada item", async () => {
    const s = await setup();
    const a = s.category("department", "A");
    const b = s.category("department", "B");
    s.department({ name: "DA", acronym: "DA", categoryId: a });
    s.department({ name: "DB", acronym: "DB", categoryId: b });
    s.system({ name: "S0", url: SYSTEM_URL });
    s.show("department", "category", "login");
    const ofA = await s.get({ categories: `${a}` });
    expect(names(ofA.departments)).toEqual(["DA", "DB"]);
    expect(ofA.categories).toEqual([]);
    expect(ofA.systems).toEqual([]);
    expect(await s.get({ categories: `${b}` })).toEqual(ofA);
    // só categorias de sistema (ou inexistentes): nenhum departamento
    const c = s.category("system", "C");
    for (const categories of [`${c}`, "999999"])
      expect((await s.get({ categories })).departments).toEqual([]);
    const logged = await s.get({ categories: `${a}` }, await s.t.userSession({ channel: "site" }));
    expect(names(logged.departments)).toEqual(["DA"]);
  });

  it("consulta inválida → 400 validation; Vary: Cookie e no-store também no erro", async () => {
    const { t } = await setup();
    const check = async (query: Record<string, string>, status: number) => {
      const res = await t.request("GET", "/public/directory", { query });
      expect(res.status, JSON.stringify(query)).toBe(status);
      expect(res.headers.get("vary")).toContain("Cookie");
      expect(res.headers.get("cache-control")).toBe("no-store");
      return (await res.json()) as { error?: { code: string } };
    };
    await check({}, 200);
    for (const query of [
      { kinds: "area" },
      { kinds: "department,department,system" },
      { categories: "0" },
      { categories: "-1" },
      { categories: "1,abc" },
      { categories: "1 OR 1=1" },
      { categories: "9".repeat(20) },
      { categories: Array(101).fill("1").join(",") },
    ] as Array<Record<string, string>>) {
      expect((await check(query, 400)).error?.code).toBe("validation");
    }
  });

  it("fica fora das faixas de IP do painel", async () => {
    const t = await createTestApp({ remoteAddress: "203.0.113.9" });
    expect((await t.request("GET", "/public/directory")).status).toBe(200);
  });
});
