import {
  departmentDtoSchema,
  departmentPageSchema,
  directoryCategoryListSchema,
  systemDtoSchema,
  systemPageSchema,
} from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { createTestApp, type TestSession } from "../../../test/helpers/app.ts";
import { createDirectoryRepo } from "./repo.ts";

/**
 * T118 (parte do cadastro): categorias, departamentos, sistemas, ordem e opções de área, pela API
 * (contracts/api.md, "Diretório"). A visibilidade e o CSV têm testes próprios.
 */

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;

const URL_OK = "https://sistema.exemplo.gov.br/entrar";

async function setup() {
  const t = await createTestApp();
  const admin = await t.userSession({ role: "admin" });
  /** Chama `/directory…`, confere o status e devolve o corpo. */
  async function api(
    method: string,
    path: string,
    status: number,
    body?: unknown,
    session: TestSession = admin,
  ): Promise<Json> {
    const res = await t.request(method, `/directory${path}`, {
      session,
      ...(body !== undefined ? { body } : {}),
    });
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBe(status);
    return text ? (JSON.parse(text) as Json) : {};
  }
  const create = async (path: string, body: Json) => (await api("POST", path, 201, body)).id as number;
  const refuse = async (method: string, path: string, status: number, body?: unknown) =>
    (await api(method, path, status, body)).error as Json;
  return {
    t,
    admin,
    api,
    refuse,
    category: (kind: "department" | "system", name: string) => create("/categories", { kind, name }),
    department: (acronym: string, extra: Json = {}) =>
      create("/departments", { name: `Departamento ${acronym}`, acronym, ...extra }),
    system: (name: string, extra: Json = {}) => create("/systems", { name, url: URL_OK, ...extra }),
    events: (action: string) =>
      (
        t.db
          .get()
          .prepare("SELECT item_id, summary FROM audit_events WHERE action = ? ORDER BY id")
          .all(action) as Array<{ item_id: string | null; summary: string }>
      ).map((e) => ({ itemId: e.item_id, summary: JSON.parse(e.summary) as Json })),
  };
}

describe("diretório: categorias", () => {
  it("cria no fim da ordem do tipo, lista, renomeia e exclui com version", async () => {
    const s = await setup();
    const a = await s.category("department", "Zeladoria");
    const b = await s.category("department", "  Administração  ");
    const sys = await s.category("system", "Zeladoria"); // o mesmo nome vale em outro tipo

    const list = directoryCategoryListSchema.parse(await s.api("GET", "/categories?kind=department", 200));
    expect(list.items).toEqual([
      { id: a, kind: "department", name: "Zeladoria", position: 0, itemCount: 0, version: 1 },
      { id: b, kind: "department", name: "Administração", position: 1, itemCount: 0, version: 1 },
    ]);
    expect((await s.api("GET", "/categories", 200)).items.map((c: Json) => c.id)).toEqual([a, b, sys]);

    expect(await s.api("PATCH", `/categories/${a}`, 200, { name: "Apoio", version: 1 })).toEqual({
      id: a,
      version: 2,
    });
    expect((await s.refuse("PATCH", `/categories/${a}`, 409, { name: "X", version: 1 })).reason).toBe(
      "version_mismatch",
    );
    expect((await s.refuse("DELETE", `/categories/${a}?version=1`, 409)).reason).toBe("version_mismatch");
    await s.api("DELETE", `/categories/${a}`, 400);
    await s.api("DELETE", `/categories/${a}?version=2`, 204);
    await s.api("DELETE", `/categories/${a}?version=2`, 404);
    await s.api("GET", "/categories?kind=outro", 400);
  });

  it("name_taken no mesmo tipo, sem diferenciar maiúsculas, inclusive acentuadas", async () => {
    const s = await setup();
    await s.category("department", "Órgãos");
    const other = await s.category("department", "Outra");
    const error = await s.refuse("POST", "/categories", 409, { kind: "department", name: "ÓRGÃOS" });
    expect(error).toMatchObject({ code: "conflict", reason: "name_taken" });
    expect(error.fields.name).toBeTruthy();
    expect(
      (await s.refuse("PATCH", `/categories/${other}`, 409, { name: "órgãos", version: 1 })).reason,
    ).toBe("name_taken");
    // trocar só as maiúsculas do próprio nome é permitido
    await s.api("PATCH", `/categories/${other}`, 200, { name: "OUTRA", version: 1 });
  });

  it("category_in_use: categoria com itens, mesmo inativos, não é excluída", async () => {
    const s = await setup();
    const dep = await s.category("department", "Unidades");
    const sys = await s.category("system", "Sistemas");
    const d = await s.department("ADM", { categoryId: dep, active: false });
    await s.system("Protocolo", { categoryId: sys });
    const items = (await s.api("GET", "/categories", 200)).items as Json[];
    expect(items.map((c) => c.itemCount)).toEqual([1, 1]);
    for (const id of [dep, sys]) {
      expect((await s.refuse("DELETE", `/categories/${id}?version=1`, 409)).reason).toBe("category_in_use");
    }
    await s.api("PATCH", `/departments/${d}`, 200, { categoryId: null, version: 1 });
    await s.api("DELETE", `/categories/${dep}?version=1`, 204);
  });
});

describe("diretório: departamentos", () => {
  it("cria com os padrões, lê, altera só os campos enviados e limpa com vazio", async () => {
    const s = await setup();
    const area = s.t.createArea("Saúde");
    const category = await s.category("department", "Unidades");
    const parent = await s.department("GAB");
    const id = await s.department("SEC/S.1-A", {
      name: "  Secretaria de Saúde ",
      parentId: parent,
      categoryId: category,
      areaId: area,
      phone: "+55 (11) 4000-1234",
      extension: "1234 / 1235",
      email: "saude@exemplo.gov.br",
      location: "Térreo",
      hours: "8h às 17h",
      manager: "Maria",
      position: 3,
    });
    const item = departmentDtoSchema.strict().parse(await s.api("GET", `/departments/${id}`, 200));
    expect(item).toMatchObject({
      name: "Secretaria de Saúde",
      acronym: "SEC/S.1-A",
      parentId: parent,
      parent: { id: parent, acronym: "GAB", name: "Departamento GAB" },
      category: { id: category, name: "Unidades" },
      areaId: area,
      phone: "+55 (11) 4000-1234",
      position: 3,
      active: true,
      childCount: 0,
      systemCount: 0,
      version: 1,
    });
    expect(await s.api("GET", `/departments/${parent}`, 200)).toMatchObject({
      parent: null,
      category: null,
      areaId: null,
      phone: null,
      position: 0,
      active: true,
      childCount: 1,
    });

    const saved = await s.api("PATCH", `/departments/${id}`, 200, { phone: "  ", active: false, version: 1 });
    expect(saved).toEqual({ id, version: 2 });
    const after = departmentDtoSchema.parse(await s.api("GET", `/departments/${id}`, 200));
    expect(after).toEqual({ ...item, phone: null, active: false, version: 2, updatedAt: after.updatedAt });
    expect((await s.refuse("PATCH", `/departments/${id}`, 409, { active: true, version: 1 })).reason).toBe(
      "version_mismatch",
    );
    await s.api("GET", "/departments/9999", 404);
    await s.api("PATCH", "/departments/9999", 404, { active: true, version: 1 });
  });

  it("recusa formatos inválidos com o campo", async () => {
    const s = await setup();
    for (const [field, value] of [
      ["name", " "],
      ["name", "x".repeat(121)],
      ["name", "duas\nlinhas"],
      ["manager", "a\u202eb"],
      ["acronym", "A B"],
      ["acronym", "x".repeat(21)],
      ["phone", "ramal 12"],
      ["extension", "12a"],
      ["email", "sem-arroba"],
      ["position", 10000],
      ["position", 1.5],
    ] as const) {
      const error = await s.refuse("POST", "/departments", 400, { name: "N", acronym: "N", [field]: value });
      expect(Object.keys(error.fields), `${field}=${value}`).toEqual([field]);
    }
  });

  it("acronym_taken sem diferenciar maiúsculas, inclusive acentuadas", async () => {
    const s = await setup();
    const id = await s.department("SAÚDE");
    const other = await s.department("ADM");
    const error = await s.refuse("POST", "/departments", 409, { name: "X", acronym: "saúde" });
    expect(error).toMatchObject({ code: "conflict", reason: "acronym_taken" });
    expect(error.fields.acronym).toBeTruthy();
    const patch = { acronym: "Saúde", version: 1 };
    expect((await s.refuse("PATCH", `/departments/${other}`, 409, patch)).reason).toBe("acronym_taken");
    await s.api("PATCH", `/departments/${id}`, 200, patch);
    expect(s.events("directory.department.create")).toHaveLength(2);
  });

  it("department_cycle: ele mesmo, filho e neto; superior inexistente é erro do campo", async () => {
    const s = await setup();
    const a = await s.department("A");
    const b = await s.department("B", { parentId: a });
    const c = await s.department("C", { parentId: b });
    for (const parentId of [a, b, c]) {
      const error = await s.refuse("PATCH", `/departments/${a}`, 400, { parentId, version: 1 });
      expect(error).toMatchObject({ code: "validation", reason: "department_cycle" });
      expect(error.fields.parentId).toBeTruthy();
    }
    await s.api("PATCH", `/departments/${c}`, 200, { parentId: a, version: 1 });
    const error = await s.refuse("PATCH", `/departments/${a}`, 400, { parentId: 9999, version: 1 });
    expect(error.reason).toBeUndefined();
    expect(error.fields.parentId).toBeTruthy();
  });

  it("department_cycle e version_mismatch com alterações simultâneas: só uma passa", async () => {
    const s = await setup();
    const a = await s.department("A");
    const b = await s.department("B");
    const patch = async (id: number, body: Json) => {
      const res = await s.t.request("PATCH", `/directory/departments/${id}`, {
        session: s.admin,
        body: { ...body, version: 1 },
      });
      return res.status === 200 ? "ok" : ((await res.json()) as Json).error.reason;
    };
    // cada item está na própria version 1: só a conferência do ciclo na transação segura
    const moves = await Promise.all([patch(a, { parentId: b }), patch(b, { parentId: a })]);
    expect(moves.sort()).toEqual(["department_cycle", "ok"]);
    const c = await s.department("C");
    const edits = await Promise.all([patch(c, { name: "Um" }), patch(c, { name: "Dois" })]);
    expect(edits.sort()).toEqual(["ok", "version_mismatch"]);
    expect(s.events("directory.department.update")).toHaveLength(2);
  });

  it("category_kind: só categoria do tipo do item", async () => {
    const s = await setup();
    const dep = await s.category("department", "Unidades");
    const sys = await s.category("system", "Sistemas");
    const d = await s.department("ADM");
    const y = await s.system("Protocolo");
    for (const error of [
      await s.refuse("POST", "/departments", 400, { name: "X", acronym: "X", categoryId: sys }),
      await s.refuse("PATCH", `/departments/${d}`, 400, { categoryId: sys, version: 1 }),
      await s.refuse("POST", "/systems", 400, { name: "X", url: URL_OK, categoryId: dep }),
      await s.refuse("PATCH", `/systems/${y}`, 400, { categoryId: dep, version: 1 }),
    ]) {
      expect(error).toMatchObject({ code: "validation", reason: "category_kind" });
      expect(error.fields.categoryId).toBeTruthy();
    }
  });

  it("área: só ativa num vínculo novo; a atual desativada depois pode ficar", async () => {
    const s = await setup();
    const ti = s.t.createArea("TI");
    const rh = s.t.createArea("RH");
    const id = await s.department("ADM", { areaId: ti });
    s.t.db.get().prepare("UPDATE access_areas SET active = 0 WHERE id = ?").run(ti);

    expect(await s.api("GET", "/area-options", 200)).toEqual({ items: [{ id: rh, name: "RH" }] });
    await s.api("PATCH", `/departments/${id}`, 200, { areaId: ti, name: "Outro", version: 1 });
    for (const areaId of [ti, 9999]) {
      const error = await s.refuse("POST", "/departments", 400, { name: "X", acronym: "X", areaId });
      expect(error.fields.areaId).toBeTruthy();
    }
    await s.api("PATCH", `/departments/${id}`, 200, { areaId: rh, version: 2 });
  });

  it("excluir deixa filhos e sistemas sem vínculo, com as contagens antes", async () => {
    const s = await setup();
    const id = await s.department("ADM");
    const child = await s.department("PRO", { parentId: id });
    const sys = await s.system("Protocolo", { departmentId: id });
    expect(await s.api("GET", `/departments/${id}`, 200)).toMatchObject({ childCount: 1, systemCount: 1 });
    expect((await s.refuse("DELETE", `/departments/${id}?version=7`, 409)).reason).toBe("version_mismatch");
    await s.api("DELETE", `/departments/${id}?version=1`, 204);
    await s.api("GET", `/departments/${id}`, 404);
    expect(await s.api("GET", `/departments/${child}`, 200)).toMatchObject({ parentId: null, parent: null });
    expect(await s.api("GET", `/systems/${sys}`, 200)).toMatchObject({
      departmentId: null,
      department: null,
    });
  });

  it("lista: ordem por categoria, position e nome; busca sem acento; filtros e páginas", async () => {
    const s = await setup();
    const c1 = await s.category("department", "Zebra");
    const c2 = await s.category("department", "Alfa");
    const none = await s.department("SEM", { name: "Água" });
    const second = await s.department("C2", { categoryId: c2, extension: "4321" });
    const late = await s.department("L", { categoryId: c1, name: "Aaa", position: 5 });
    const e = await s.department("E", { categoryId: c1, name: "Érica", active: false });
    const f = await s.department("F", { categoryId: c1, name: "Faro" });
    const ids = async (qs: string) =>
      departmentPageSchema.parse(await s.api("GET", `/departments${qs}`, 200)).items.map((d) => d.id);

    expect(await ids("")).toEqual([e, f, late, second, none]);
    expect(await ids("?q=AGUA")).toEqual([none]);
    expect(await ids("?q=432")).toEqual([second]);
    expect(await ids("?q=%25")).toEqual([]);
    expect(await ids(`?categoryId=${c2}`)).toEqual([second]);
    expect(await ids("?categoryId=none")).toEqual([none]);
    expect(await ids("?active=false")).toEqual([e]);
    expect(await ids("?active=true")).toEqual([f, late, second, none]);
    const page = await s.api("GET", "/departments?page=2&pageSize=2", 200);
    expect(page).toMatchObject({ page: 2, pageSize: 2, total: 5 });
    expect(page.items.map((d: Json) => d.id)).toEqual([late, second]);
    await s.api("GET", "/departments?categoryId=x", 400);
  });
});

describe("diretório: sistemas", () => {
  it("CRUD com version, padrões e departamento responsável", async () => {
    const s = await setup();
    const dep = await s.department("ADM");
    const id = await s.system("Protocolo", { departmentId: dep, description: "Processos" });
    expect(systemDtoSchema.strict().parse(await s.api("GET", `/systems/${id}`, 200))).toMatchObject({
      name: "Protocolo",
      url: URL_OK,
      description: "Processos",
      department: { id: dep, acronym: "ADM", name: "Departamento ADM" },
      internal: true,
      position: 0,
      active: true,
      version: 1,
    });
    await s.api("PATCH", `/systems/${id}`, 200, { internal: false, active: false, version: 1 });
    const list = systemPageSchema.parse(await s.api("GET", "/systems?q=processos&active=false", 200));
    expect(list.items).toMatchObject([{ id, internal: false, active: false, version: 2 }]);
    const unknown = await s.refuse("PATCH", `/systems/${id}`, 400, { departmentId: 9999, version: 2 });
    expect(unknown.fields.departmentId).toBeTruthy();
    expect((await s.refuse("PATCH", `/systems/${id}`, 409, { active: true, version: 1 })).reason).toBe(
      "version_mismatch",
    );
    expect((await s.refuse("DELETE", `/systems/${id}?version=1`, 409)).reason).toBe("version_mismatch");
    await s.api("DELETE", `/systems/${id}?version=2`, 204);
    await s.api("GET", `/systems/${id}`, 404);
  });

  it("recusa endereço que não é http(s)", async () => {
    const s = await setup();
    for (const url of [
      "javascript:alert(1)",
      "ftp://x.gov.br",
      "sistema.gov.br",
      "https://u:p@x.gov.br",
      "",
    ]) {
      expect((await s.refuse("POST", "/systems", 400, { name: "X", url })).fields.url, url).toBeTruthy();
    }
  });

  it("name_taken sem diferenciar maiúsculas, inclusive acentuadas", async () => {
    const s = await setup();
    await s.system("Gestão Única");
    const other = await s.system("Outro");
    const error = await s.refuse("POST", "/systems", 409, { name: "GESTÃO ÚNICA", url: URL_OK });
    expect(error).toMatchObject({ code: "conflict", reason: "name_taken" });
    expect(error.fields.name).toBeTruthy();
    const patch = { name: "gestão única", version: 1 };
    expect((await s.refuse("PATCH", `/systems/${other}`, 409, patch)).reason).toBe("name_taken");
  });
});

describe("diretório: violação do UNIQUE que passa da conferência", () => {
  it("vira 409 com o motivo, nunca 500, e não grava nem audita", async () => {
    const s = await setup();
    // um gatilho grava a chave repetida logo antes do INSERT, depois da conferência do serviço
    s.t.db.get().exec(`
      CREATE TRIGGER corrida_sigla BEFORE INSERT ON directory_departments WHEN new.name = 'Corrida' BEGIN
        INSERT INTO directory_departments (name, acronym, created_at, updated_at)
        VALUES ('Outra', lower(new.acronym), new.created_at, new.updated_at);
      END;
      CREATE TRIGGER corrida_sistema BEFORE INSERT ON directory_systems WHEN new.description = 'corrida' BEGIN
        INSERT INTO directory_systems (name, url, created_at, updated_at)
        VALUES (lower(new.name), new.url, new.created_at, new.updated_at);
      END;`);
    expect((await s.refuse("POST", "/departments", 409, { name: "Corrida", acronym: "ABC" })).reason).toBe(
      "acronym_taken",
    );
    const system = { name: "ABC", url: URL_OK, description: "corrida" };
    expect((await s.refuse("POST", "/systems", 409, system)).reason).toBe("name_taken");
    expect((await s.api("GET", "/departments", 200)).total).toBe(0);
    expect((await s.api("GET", "/systems", 200)).total).toBe(0);
    expect(s.events("directory.department.create")).toEqual([]);
    expect(s.events("directory.system.create")).toEqual([]);
  });
});

describe("diretório: ordem", () => {
  it("grava a ordem por categoria, sem categoria e na coleção inteira", async () => {
    const s = await setup();
    const cat = await s.category("department", "Unidades");
    const a = await s.department("A", { categoryId: cat });
    const b = await s.department("B", { categoryId: cat, active: false });
    const c = await s.department("C");
    const d = await s.department("D");
    const ids = async () => (await s.api("GET", "/departments", 200)).items.map((x: Json) => x.id);

    await s.api("PUT", "/departments/order", 204, { scope: { categoryId: cat }, ids: [b, a] });
    await s.api("PUT", "/departments/order", 204, { scope: { categoryId: null }, ids: [d, c] });
    expect(await ids()).toEqual([b, a, d, c]);
    await s.api("PUT", "/departments/order", 204, { scope: {}, ids: [a, b, c, d] });
    expect(await ids()).toEqual([a, b, c, d]);
    expect(s.events("directory.reorder")).toEqual([
      { itemId: null, summary: { colecao: "departments", quantidade: 2 } },
      { itemId: null, summary: { colecao: "departments", quantidade: 2 } },
      { itemId: null, summary: { colecao: "departments", quantidade: 4 } },
    ]);
  });

  it("sobe a version só de quem mudou de posição", async () => {
    const s = await setup();
    const ids = [await s.category("system", "A"), await s.category("system", "B")];
    ids.push(await s.category("system", "C"));
    const [a, b, c] = ids;
    await s.api("PUT", "/categories/order", 204, { scope: { kind: "system" }, ids: [a, c, b] });
    const items = (await s.api("GET", "/categories?kind=system", 200)).items as Json[];
    expect(items.map((x) => [x.id, x.position, x.version])).toEqual([
      [a, 0, 1],
      [c, 1, 2],
      [b, 2, 2],
    ]);
  });

  it("order_mismatch com id faltando, sobrando, repetido ou de outro escopo; nada muda", async () => {
    const s = await setup();
    const cat = await s.category("system", "Categoria");
    const a = await s.system("A");
    const b = await s.system("B");
    const other = await s.system("C", { categoryId: cat });
    for (const ids of [[b], [b, a, 9999], [b, b], [b, a, a], [b, other], []]) {
      const body = { scope: { categoryId: null }, ids };
      expect((await s.refuse("PUT", "/systems/order", 409, body)).reason, String(ids)).toBe("order_mismatch");
    }
    const items = (await s.api("GET", "/systems", 200)).items as Json[];
    expect(items.map((x) => [x.id, x.position, x.version])).toEqual([
      [other, 0, 1],
      [a, 0, 1],
      [b, 0, 1],
    ]);
    expect(s.events("directory.reorder")).toEqual([]);
    await s.api("PUT", "/outra/order", 404, { scope: {}, ids: [] });
    await s.api("PUT", "/categories/order", 400, { scope: {}, ids: [cat] });
  });

  it("falha no meio da gravação desfaz tudo", async () => {
    const s = await setup();
    const a = await s.system("A");
    const b = await s.system("B");
    const c = await s.system("C");
    s.t.db.get().exec(`CREATE TRIGGER falha BEFORE UPDATE ON directory_systems WHEN new.id = ${a} BEGIN
      SELECT RAISE(ABORT, 'falha de teste'); END`);
    await s.api("PUT", "/systems/order", 500, { scope: {}, ids: [c, b, a] });
    const rows = createDirectoryRepo(() => s.t.db.get()).systems();
    expect(rows.map((r) => r.position)).toEqual([0, 0, 0]);
  });
});

describe("diretório: permissões e auditoria", () => {
  it("Editor cria, altera e exclui (P12); Autor não vê; só view não grava", async () => {
    const s = await setup();
    const seeded = async (key: string) => {
      const row = s.t.db.get().prepare("SELECT id FROM access_roles WHERE seed_key = ?").get(key);
      return s.t.userSession({ role: (row as { id: number }).id });
    };
    const editor = await seeded("editor");
    const { id } = await s.api("POST", "/departments", 201, { name: "X", acronym: "X" }, editor);
    await s.api("PATCH", `/departments/${id}`, 200, { active: false, version: 1 }, editor);
    await s.api("DELETE", `/departments/${id}?version=2`, 204, undefined, editor);
    await s.api("GET", "/departments", 403, undefined, await seeded("author"));

    const viewer = await s.t.userSession({
      role: [{ resource: "directory.entries", action: "view", scope: "all" }],
    });
    await s.api("GET", "/area-options", 200, undefined, viewer);
    await s.api("POST", "/systems", 403, { name: "X", url: URL_OK }, viewer);
    expect(s.events("directory.entries.create")).toHaveLength(1);
  });

  it("cada rota exige a própria ação: sem ela dá 403, mesmo com todas as outras", async () => {
    const s = await setup();
    const ACTIONS = ["view", "create", "edit", "delete"] as const;
    const sessions = new Map<string, TestSession>();
    for (const missing of ACTIONS) {
      const role = ACTIONS.filter((x) => x !== missing).map((action) => ({
        resource: "directory.entries",
        action,
        scope: "all" as const,
      }));
      sessions.set(missing, await s.t.userSession({ role }));
    }
    const routes: Array<[string, string, (typeof ACTIONS)[number]]> = [
      ["GET", "/area-options", "view"],
      ["PUT", "/categories/order", "edit"],
      ["PUT", "/departments/order", "edit"],
      ["PUT", "/systems/order", "edit"],
      ["GET", "/departments/1", "view"],
      ["GET", "/systems/1", "view"],
    ];
    for (const path of ["/categories", "/departments", "/systems"]) {
      routes.push(
        ["GET", path, "view"],
        ["POST", path, "create"],
        ["PATCH", `${path}/1`, "edit"],
        ["DELETE", `${path}/1?version=1`, "delete"],
      );
    }
    for (const [method, path, action] of routes) {
      const before = s.events(`directory.entries.${action}`).length;
      const body = method === "GET" || method === "DELETE" ? undefined : {};
      await s.api(method, path, 403, body, sessions.get(action));
      expect(s.events(`directory.entries.${action}`), `${method} ${path}`).toHaveLength(before + 1);
    }
  });

  it("falha ao auditar desfaz a gravação", async () => {
    const s = await setup();
    s.t.db.get().exec(`CREATE TRIGGER falha_auditoria BEFORE INSERT ON audit_events
      WHEN new.action = 'directory.department.create' BEGIN SELECT RAISE(ABORT, 'falha de teste'); END`);
    await s.api("POST", "/departments", 500, { name: "X", acronym: "X" });
    expect((await s.api("GET", "/departments", 200)).total).toBe(0);
  });

  it("update grava só o que mudou, com os vínculos pela sigla e pelo nome", async () => {
    const s = await setup();
    const cat = await s.category("department", "Unidades");
    const parent = await s.department("GAB");
    const id = await s.department("ADM", { phone: "4000-1234" });
    await s.api("PATCH", `/departments/${id}`, 200, {
      name: "Departamento ADM",
      phone: "4000-9999",
      parentId: parent,
      categoryId: cat,
      version: 1,
    });
    expect(s.events("directory.department.update")).toEqual([
      {
        itemId: String(id),
        summary: {
          sigla: "ADM",
          alteracoes: {
            parent: { de: null, para: "GAB" },
            category: { de: null, para: "Unidades" },
            phone: { de: "4000-1234", para: "4000-9999" },
          },
        },
      },
    ]);
  });
});
