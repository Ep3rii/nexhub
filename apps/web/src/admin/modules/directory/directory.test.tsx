import type { MeResponse } from "@nexhub/shared";
import type { DepartmentDto, DirectoryCategoryDto, SystemDto } from "@nexhub/shared/schemas/directory";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buttonByText,
  err,
  flush,
  json,
  me,
  menuLabels,
  render,
  text,
  type,
  until,
} from "../../test-utils.tsx";

/** Telas do diretório (T134, FR-027) contra a API simulada. */

const perm = (action: string): MeResponse["permissions"][number] => ({
  resource: "directory.entries",
  action,
  scope: "all",
  allAreas: true,
  areaIds: [],
});
const withActions = (...actions: string[]) => me({ isAdmin: false, permissions: actions.map(perm) });

const category = (over: Partial<DirectoryCategoryDto> = {}): DirectoryCategoryDto => ({
  id: 1,
  kind: "department",
  name: "Secretarias",
  position: 0,
  itemCount: 0,
  version: 1,
  ...over,
});

function department(over: Partial<DepartmentDto> = {}): DepartmentDto {
  return {
    id: 3,
    name: "Protocolo",
    acronym: "PROT",
    parentId: null,
    parent: null,
    categoryId: 1,
    category: { id: 1, name: "Secretarias" },
    areaId: null,
    phone: "5555-0000",
    extension: "2101",
    email: null,
    location: null,
    hours: null,
    manager: null,
    position: 0,
    active: true,
    childCount: 0,
    systemCount: 0,
    version: 1,
    createdAt: "2026-12-08T10:00:00.000Z",
    updatedAt: "2026-12-08T10:00:00.000Z",
    ...over,
  };
}

const system = (over: Partial<SystemDto> = {}): SystemDto => ({
  id: 5,
  name: "Folha",
  url: "https://folha.exemplo.gov.br",
  categoryId: null,
  category: null,
  description: null,
  departmentId: null,
  department: null,
  internal: true,
  position: 0,
  active: true,
  version: 1,
  createdAt: "2026-12-08T10:00:00.000Z",
  updatedAt: "2026-12-08T10:00:00.000Z",
  ...over,
});

const pageOf = <T,>(items: T[], over: Record<string, number> = {}) =>
  json(200, { items, page: 1, pageSize: 25, total: items.length, ...over });

interface Call {
  key: string;
  query: URLSearchParams;
  body: unknown;
}
type Route = (call: Call) => Response | Promise<Response>;

/** API simulada com a consulta e o corpo de cada chamada. */
function api(session: MeResponse, routes: Record<string, Route>) {
  const calls: Call[] = [];
  const all: Record<string, Route> = {
    "GET /auth/me": () => json(200, session),
    "GET /directory/categories": () => json(200, { items: [category()] }),
    "GET /directory/area-options": () => json(200, { items: [] }),
    ...routes,
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const call: Call = {
      key: `${init?.method ?? "GET"} ${url.pathname.replace(/^\/api\/v1/, "")}`,
      query: url.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    const route = all[call.key];
    if (!route) throw new Error(`rota não simulada: ${call.key}`);
    calls.push(call);
    return route(call);
  });
  return { calls, sent: (key: string) => calls.filter((c) => c.key === key) };
}

const button = (label: string) =>
  document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const errorOf = (id: string) => document.getElementById(`${id}-error`)?.textContent;
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const submit = (el: ParentNode) => act(() => el.querySelector<HTMLFormElement>("main form")?.requestSubmit());
const rowNames = (el: ParentNode) => [...el.querySelectorAll("tbody th")].map((th) => th.textContent);
const statuses = (el: ParentNode) => [...el.querySelectorAll('[role="status"]')].map((s) => s.textContent);

function choose(id: string, value: string) {
  const select = document.getElementById(id) as HTMLSelectElement;
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

/** Resposta que só chega quando o teste chama `release`. */
function held() {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release: () => act(async () => release()) };
}

afterEach(() => {
  window.location.hash = "";
});

const LIST = "/admin/diretorio/departamentos";

describe("lista de departamentos", () => {
  it("só com ver: menu do grupo, dados e nenhum controle de alteração", async () => {
    api(withActions("view"), { "GET /directory/departments": () => pageOf([department()]) });
    const el = await render(LIST);
    await until(() => rowNames(el).length === 1);
    expect(menuLabels(el)).toEqual(["Início", "Departamentos", "Sistemas", "Categorias", "Planilhas (CSV)"]);
    expect(el.querySelector("tbody")?.textContent).toContain("PROT");
    expect(buttonByText("Novo departamento", el)).toBeUndefined();
    choose("filtro-categoria", "1");
    await flush();
    for (const label of ["Desativar Protocolo", "Excluir Protocolo", "Subir Protocolo"])
      expect(button(label)).toBeNull();
  });

  it("cada permissão libera só os próprios controles", async () => {
    api(withActions("view", "delete"), { "GET /directory/departments": () => pageOf([department()]) });
    const el = await render(LIST);
    await until(() => button("Excluir Protocolo") !== null);
    expect(button("Desativar Protocolo")).toBeNull();
    expect(buttonByText("Novo departamento", el)).toBeUndefined();
  });

  it("lista vazia sem categorias orienta a criar uma categoria; com filtro, diz que nada foi achado", async () => {
    const { calls } = api(me(), {
      "GET /directory/categories": () => json(200, { items: [] }),
      "GET /directory/departments": () => pageOf([]),
    });
    const el = await render(LIST);
    await until(() => text(el).includes("Nenhum departamento cadastrado ainda."));
    const link = [...el.querySelectorAll("a")].find((a) => a.textContent === "crie primeiro uma categoria");
    expect(link?.getAttribute("href")).toBe("#/admin/diretorio/categorias");

    type(input("busca-diretorio"), " ramal ");
    submit(el);
    choose("filtro-situacao", "false");
    choose("filtro-categoria", "none");
    await until(() => text(el).includes("Nenhum departamento encontrado com esses filtros."));
    expect(Object.fromEntries(calls.at(-1)?.query ?? [])).toEqual({
      q: "ramal",
      categoryId: "none",
      active: "false",
      page: "1",
      pageSize: "25",
    });
  });

  it("desativar manda a versão; num conflito explica e recarrega a lista", async () => {
    let current = department();
    let refuse = true;
    const { sent } = api(me(), {
      "GET /directory/departments": () => pageOf([current]),
      "PATCH /directory/departments/3": () => {
        current = department({ version: 2, active: refuse });
        return refuse
          ? json(409, err("conflict", { reason: "version_mismatch" }))
          : json(200, { id: 3, version: 3 });
      },
    });
    const el = await render(LIST);
    await until(() => button("Desativar Protocolo") !== null);
    act(() => button("Desativar Protocolo")?.click());
    await until(() => text(el).includes("Outra pessoa alterou este item, e a sua ação não foi feita."));
    await flush();
    refuse = false;
    act(() => button("Desativar Protocolo")?.click());
    await until(() => button("Ativar Protocolo") !== null);
    expect(sent("PATCH /directory/departments/3").map((c) => c.body)).toEqual([
      { active: false, version: 1 },
      { active: false, version: 2 },
    ]);
  });

  it("excluir avisa dos vínculos atuais, manda a versão e leva o foco ao título", async () => {
    let items = [department()];
    const { sent } = api(me(), {
      "GET /directory/departments": () => pageOf(items),
      "GET /directory/departments/3": () =>
        json(200, department({ childCount: 1, systemCount: 2, version: 4 })),
      "DELETE /directory/departments/3": () => {
        items = [];
        return json(204, undefined);
      },
    });
    const el = await render(LIST);
    await until(() => button("Excluir Protocolo") !== null);
    act(() => button("Excluir Protocolo")?.focus());
    act(() => button("Excluir Protocolo")?.click());
    await until(() => (dialog()?.textContent ?? "").includes("ficará"));
    expect(dialog()?.textContent).toContain(
      "1 departamento ficará sem departamento superior e 2 sistemas ficarão sem departamento responsável.",
    );
    act(() => buttonByText("Excluir", dialog() as HTMLElement)?.click());
    await until(() => dialog() === null);
    await until(() => document.activeElement?.tagName === "H1");
    expect(sent("DELETE /directory/departments/3")[0]?.query.get("version")).toBe("4");
    expect(rowNames(el)).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Departamentos");
  });
});

describe("lista desatualizada", () => {
  it("item já excluído por outra pessoa: desativar explica e a linha some", async () => {
    let items = [department()];
    api(me(), {
      "GET /directory/departments": () => pageOf(items),
      "PATCH /directory/departments/3": () => {
        items = [];
        return json(404, err("not_found"));
      },
    });
    const el = await render(LIST);
    await until(() => button("Desativar Protocolo") !== null);
    act(() => button("Desativar Protocolo")?.focus());
    act(() => button("Desativar Protocolo")?.click());
    await until(() => rowNames(el).length === 0);
    expect(rowNames(el)).toEqual([]);
    await until(() => el.querySelector('[role="alert"]') !== null);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Mensagem do servidor.");
    await until(() => document.activeElement?.tagName === "H1");
    expect(document.activeElement?.tagName).toBe("H1");
  });

  it("item já excluído: o diálogo não deixa confirmar e, ao fechar, a linha some", async () => {
    let items = [department()];
    api(me(), {
      "GET /directory/departments": () => pageOf(items),
      "GET /directory/departments/3": () => {
        items = [];
        return json(404, err("not_found"));
      },
    });
    const el = await render(LIST);
    await until(() => button("Excluir Protocolo") !== null);
    act(() => button("Excluir Protocolo")?.click());
    await until(() => (dialog()?.textContent ?? "").includes("Mensagem do servidor."));
    expect(buttonByText("Excluir", dialog() as HTMLElement)?.disabled).toBe(true);
    act(() => buttonByText("Cancelar", dialog() as HTMLElement)?.click());
    await until(() => rowNames(el).length === 0);
    expect(rowNames(el)).toEqual([]);
  });

  it("excluir o único item da última página volta uma página", async () => {
    let items = Array.from({ length: 26 }, (_, i) => department({ id: i + 1, name: `D${i + 1}` }));
    api(me(), {
      "GET /directory/departments": ({ query }) => {
        const page = Number(query.get("page"));
        return pageOf(items.slice((page - 1) * 25, page * 25), { page, total: items.length });
      },
      "GET /directory/departments/26": () => json(200, department({ id: 26, name: "D26" })),
      "DELETE /directory/departments/26": () => {
        items = items.slice(0, 25);
        return json(204, undefined);
      },
    });
    const el = await render(LIST);
    await until(() => rowNames(el).length === 25);
    act(() => buttonByText("Próxima", el)?.click());
    await until(() => button("Excluir D26") !== null);
    act(() => button("Excluir D26")?.click());
    await until(() => buttonByText("Excluir", dialog() as HTMLElement)?.disabled === false);
    act(() => buttonByText("Excluir", dialog() as HTMLElement)?.click());
    await until(() => rowNames(el).length === 25);
    expect(rowNames(el)).toHaveLength(25);
    expect(text(el)).toContain("Página 1 de 1");
  });
});

describe("reordenar", () => {
  /** Servidor com três departamentos numa categoria, que guarda a ordem recebida. */
  function ordered() {
    let items = ["A", "B", "C"].map((n, i) => department({ id: i + 1, name: n, acronym: n }));
    let refuse = false;
    const server = api(me(), {
      "GET /directory/departments": () => pageOf(items),
      "PUT /directory/departments/order": ({ body }) => {
        if (refuse) return json(409, err("conflict", { reason: "order_mismatch" }));
        const { ids } = body as { ids: number[] };
        items = ids.map((id) => items.find((d) => d.id === id) as DepartmentDto);
        return json(204, undefined);
      },
    });
    return {
      ...server,
      refuse: () => {
        refuse = true;
      },
    };
  }

  async function openCategory() {
    const el = await render(LIST);
    await until(() => rowNames(el).length === 3);
    expect(button("Descer A")).toBeNull(); // sem categoria escolhida não há ordem única
    await until(() => document.querySelector('#filtro-categoria option[value="1"]') !== null);
    choose("filtro-categoria", "1");
    await until(() => button("Descer A") !== null && !el.querySelector("[aria-busy]"));
    return el;
  }

  it("grava a ordem da categoria, mantém o foco no item e anuncia a posição", async () => {
    const { sent } = ordered();
    const el = await openCategory();
    expect(button("Subir A")?.disabled).toBe(true);
    expect(button("Descer C")?.disabled).toBe(true);

    act(() => button("Descer A")?.focus());
    act(() => button("Descer A")?.click());
    await until(() => statuses(el).includes("A: agora na posição 2 de 3."));
    expect(rowNames(el)).toEqual(["B", "A", "C"]);
    expect(document.activeElement).toBe(button("Descer A"));
    expect(sent("PUT /directory/departments/order")[0]?.body).toEqual({
      scope: { categoryId: 1 },
      ids: [2, 1, 3],
    });

    const full = sent("GET /directory/departments").find(
      (c) => c.query.get("pageSize") === "100" && c.query.has("categoryId"),
    );
    expect(Object.fromEntries(full?.query ?? [])).toEqual({ categoryId: "1", page: "1", pageSize: "100" });

    // na última posição "Descer" fica desabilitado: o foco vai para "Subir" do mesmo item
    act(() => button("Descer A")?.click());
    await until(() => statuses(el).includes("A: agora na posição 3 de 3."));
    expect(rowNames(el)).toEqual(["B", "C", "A"]);
    expect(document.activeElement).toBe(button("Subir A"));
  });

  it("order_mismatch: explica, recarrega e o foco continua no botão", async () => {
    const server = ordered();
    const el = await openCategory();
    server.refuse();
    act(() => button("Subir B")?.focus());
    act(() => button("Subir B")?.click());
    await until(() => text(el).includes("A lista mudou enquanto você reordenava"));
    await flush();
    expect(rowNames(el)).toEqual(["A", "B", "C"]);
    expect(document.activeElement).toBe(button("Subir B"));
  });

  it("categoria com mais de 100 itens: envia todos, e o clique repetido não envia de novo", async () => {
    const items = Array.from({ length: 130 }, (_, i) => department({ id: i + 1, name: `D${i + 1}` }));
    const gate = held();
    const { sent } = api(me(), {
      "GET /directory/departments": ({ query }) => {
        const page = Number(query.get("page"));
        const pageSize = Number(query.get("pageSize"));
        return pageOf(items.slice((page - 1) * pageSize, page * pageSize), {
          page,
          pageSize,
          total: items.length,
        });
      },
      "PUT /directory/departments/order": async () => {
        await gate.wait;
        return json(204, undefined);
      },
    });
    const el = await render(LIST);
    await until(() => document.querySelector('#filtro-categoria option[value="1"]') !== null);
    choose("filtro-categoria", "1");
    await until(() => button("Descer D1") !== null && !el.querySelector("[aria-busy]"));
    act(() => button("Descer D1")?.click());
    act(() => button("Descer D1")?.click());
    await until(() => sent("PUT /directory/departments/order").length > 0);
    act(() => button("Descer D1")?.click());
    await flush();
    await gate.release();
    await flush();
    const puts = sent("PUT /directory/departments/order");
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toEqual({
      scope: { categoryId: 1 },
      ids: [2, 1, ...items.slice(2).map((d) => d.id)],
    });
  });

  it("item que passa para outra página: a tela vai junto, com o foco nele", async () => {
    let items = Array.from({ length: 26 }, (_, i) =>
      department({ id: i + 1, name: `D${i + 1}`, acronym: `D${i + 1}` }),
    );
    api(me(), {
      "GET /directory/departments": ({ query }) => {
        const page = Number(query.get("page"));
        const pageSize = Number(query.get("pageSize"));
        return json(200, {
          items: items.slice((page - 1) * pageSize, page * pageSize),
          page,
          pageSize,
          total: items.length,
        });
      },
      "PUT /directory/departments/order": ({ body }) => {
        const { ids } = body as { ids: number[] };
        items = ids.map((id) => items.find((d) => d.id === id) as DepartmentDto);
        return json(204, undefined);
      },
    });
    const el = await render(LIST);
    await until(() => document.querySelector('#filtro-categoria option[value="1"]') !== null);
    choose("filtro-categoria", "1");
    await until(() => button("Descer D25") !== null && !el.querySelector("[aria-busy]"));
    act(() => button("Descer D25")?.focus());
    act(() => button("Descer D25")?.click());
    await until(() => rowNames(el).length === 1);
    expect(rowNames(el)).toEqual(["D25"]);
    expect(document.activeElement).toBe(button("Subir D25"));
  });
});

describe("formulário de departamento", () => {
  it("valida antes de enviar, mostra acronym_taken na sigla sem perder o que foi digitado e cria", async () => {
    let taken = true;
    const { sent } = api(me(), {
      "GET /directory/departments": () => pageOf([department()]),
      "POST /directory/departments": () =>
        taken ? json(409, err("conflict", { reason: "acronym_taken" })) : json(201, { id: 9, version: 1 }),
    });
    const el = await render(`${LIST}/novo`);
    await until(() => input("acronym") !== null);
    expect(el.querySelector("h1")?.textContent).toBe("Novo departamento");
    type(input("email"), "errado");
    submit(el);
    expect(errorOf("name")).toBe("Informe o nome.");
    expect(errorOf("acronym")).toBe("Informe a sigla.");
    expect(errorOf("email")).toBe("E-mail inválido.");
    expect(sent("POST /directory/departments")).toHaveLength(0);

    type(input("name"), "Ouvidoria");
    type(input("acronym"), "OUV");
    type(input("email"), "");
    await until(() => document.querySelector('#parentId option[value="3"]') !== null);
    choose("parentId", "3");
    submit(el);
    await until(() => errorOf("acronym") !== undefined && errorOf("name") === undefined);
    expect(errorOf("acronym")).toBe("Já existe um departamento com esta sigla. Use outra.");
    expect(input("name").value).toBe("Ouvidoria");
    expect(input("parentId").value).toBe("3");

    taken = false;
    type(input("acronym"), "OUV-2");
    submit(el);
    await until(() => window.location.hash === `#${LIST}`);
    expect(sent("POST /directory/departments")[1]?.body).toEqual({
      name: "Ouvidoria",
      acronym: "OUV-2",
      categoryId: null,
      parentId: 3,
      areaId: null,
      phone: null,
      extension: null,
      email: null,
      location: null,
      hours: null,
      manager: null,
      active: true,
    });
  });

  it.each([
    ["department_cycle", "parentId", "O departamento superior não pode ser o próprio departamento"],
    ["category_kind", "categoryId", "Esta categoria não é de departamentos. Escolha outra."],
  ])("%s aparece ao lado do campo", async (reason, field, message) => {
    api(me(), {
      "GET /directory/departments": () => pageOf([department()]),
      "GET /directory/departments/3": () => json(200, department()),
      "PATCH /directory/departments/3": () => json(409, err("conflict", { reason })),
    });
    const el = await render(`${LIST}/3`);
    await until(() => input("phone") !== null);
    type(input("phone"), "1234");
    submit(el);
    await until(() => errorOf(field) !== undefined);
    expect(errorOf(field)).toContain(message);
    expect(input("phone").value).toBe("1234");
  });

  it("conflito de versão: mantém o digitado, atualiza o resto e mostra o que a outra pessoa mudou", async () => {
    let current = department();
    const { sent } = api(me(), {
      "GET /directory/departments": () => pageOf([current]),
      "GET /directory/departments/3": () => json(200, current),
      "PATCH /directory/departments/3": ({ body }) => {
        if ((body as { version: number }).version === 2) return json(200, { id: 3, version: 3 });
        current = department({ version: 2, phone: "9999-0000", location: "Bloco B" });
        return json(409, err("conflict", { reason: "version_mismatch" }));
      },
    });
    const el = await render(`${LIST}/3`);
    await until(() => input("phone") !== null);
    type(input("phone"), "1111-0000");
    type(input("hours"), "8h às 17h");
    submit(el);
    await until(() => text(el).includes("Outra pessoa alterou este departamento"));
    expect(input("phone").value).toBe("1111-0000");
    expect(input("hours").value).toBe("8h às 17h");
    expect(input("location").value).toBe("Bloco B");
    expect(text(el)).toContain("Telefone: 9999-0000");

    submit(el);
    await until(() => sent("PATCH /directory/departments/3").length === 2);
    expect(sent("PATCH /directory/departments/3").map((c) => c.body)).toEqual([
      { phone: "1111-0000", hours: "8h às 17h", version: 1 },
      { phone: "1111-0000", hours: "8h às 17h", version: 2 },
    ]);
  });

  it("digitar durante a leitura do conflito: nada se perde, o choque é avisado e não dá para salvar antes", async () => {
    let current = department();
    let gate: ReturnType<typeof held> | null = null;
    const { sent } = api(me(), {
      "GET /directory/departments": () => pageOf([current]),
      "GET /directory/departments/3": async () => {
        await gate?.wait;
        return json(200, current);
      },
      "PATCH /directory/departments/3": () => {
        gate = held();
        current = department({ version: 2, location: "Bloco B" });
        return json(409, err("conflict", { reason: "version_mismatch" }));
      },
    });
    const el = await render(`${LIST}/3`);
    await until(() => input("phone") !== null);
    type(input("phone"), "1111-0000");
    submit(el);
    await until(() => sent("GET /directory/departments/3").length === 2);
    await flush();
    type(input("location"), "Bloco C");
    submit(el);
    await flush();
    expect(sent("PATCH /directory/departments/3")).toHaveLength(1);
    await (gate as ReturnType<typeof held> | null)?.release();
    await until(() => text(el).includes("Outra pessoa alterou este departamento"));
    expect(input("location").value).toBe("Bloco C");
    expect(text(el)).toContain("Local: Bloco B");
    expect(buttonByText("Salvar alterações", el)?.disabled).toBe(false);
  });

  it("limpar campos opcionais e vínculos envia null; envio repetido é ignorado", async () => {
    const gate = held();
    const { sent } = api(me(), {
      "GET /directory/departments": () => pageOf([department()]),
      "GET /directory/departments/3": () =>
        json(200, department({ parentId: 7, parent: { id: 7, name: "Gabinete", acronym: "GAB" } })),
      "PATCH /directory/departments/3": async () => {
        await gate.wait;
        return json(200, { id: 3, version: 2 });
      },
    });
    const el = await render(`${LIST}/3`);
    await until(() => input("phone") !== null);
    // fora dos resultados da busca, o superior gravado continua na lista
    expect(document.querySelector('#parentId option[value="7"]')?.textContent).toBe("Gabinete (GAB)");
    type(input("phone"), "  ");
    choose("parentId", "");
    choose("categoryId", "");
    submit(el);
    submit(el);
    await flush();
    await gate.release();
    await until(() => window.location.hash === `#${LIST}`);
    expect(sent("PATCH /directory/departments/3").map((c) => c.body)).toEqual([
      { phone: null, parentId: null, categoryId: null, version: 1 },
    ]);
  });

  it("departamento superior além dos 100 primeiros: avisa e acha pela busca", async () => {
    const many = Array.from({ length: 100 }, (_, i) => department({ id: i + 10, name: `D${i}` }));
    const { sent } = api(me(), {
      "GET /directory/departments": ({ query }) =>
        query.get("q") === "zelo"
          ? pageOf([department({ id: 500, name: "Zeladoria", acronym: "ZEL" })])
          : pageOf(many, { pageSize: 100, total: 101 }),
    });
    const el = await render(`${LIST}/novo`);
    await until(() => statuses(el).some((s) => s?.includes("Mostrando 100 de 101 departamentos")));
    expect(statuses(el).some((s) => s?.includes("Mostrando 100 de 101 departamentos"))).toBe(true);
    type(input("parentId-busca"), "zelo");
    await until(() => document.querySelector('#parentId option[value="500"]') !== null);
    choose("parentId", "500");
    type(input("parentId-busca"), "");
    await until(() => document.querySelector('#parentId option[value="10"]') !== null);
    expect(input("parentId").value).toBe("500");
    expect(sent("GET /directory/departments").length).toBeGreaterThanOrEqual(3);
  });

  it("ao abrir um item, o foco fica no título depois da carga", async () => {
    const gate = held();
    api(me(), {
      "GET /directory/departments": () => pageOf([department()]),
      "GET /directory/departments/3": async () => {
        await gate.wait;
        return json(200, department());
      },
    });
    const el = await render(`${LIST}/3`);
    await until(() => document.activeElement?.textContent === "Departamento");
    expect(document.activeElement?.textContent).toBe("Departamento");
    await gate.release();
    await until(() => input("phone") !== null);
    expect(document.activeElement).toBe(el.querySelector("h1"));
    expect(document.activeElement?.textContent).toBe("Protocolo");
  });

  it("área desativada (fora das opções) continua selecionada e não é apagada ao salvar", async () => {
    const { sent } = api(me(), {
      "GET /directory/departments": () => pageOf([department()]),
      "GET /directory/area-options": () => json(200, { items: [{ id: 1, name: "RH" }] }),
      "GET /directory/departments/3": () => json(200, department({ areaId: 8 })),
      "PATCH /directory/departments/3": () => json(200, { id: 3, version: 2 }),
    });
    const el = await render(`${LIST}/3`);
    await until(() => text(el).includes("Área atual (desativada ou excluída)"));
    expect(input("areaId").value).toBe("8");
    type(input("phone"), "1234");
    submit(el);
    await until(() => sent("PATCH /directory/departments/3").length === 1);
    expect(sent("PATCH /directory/departments/3")[0]?.body).toEqual({ phone: "1234", version: 1 });
  });

  it("sem permissão de editar, mostra os dados sem deixar alterar", async () => {
    api(withActions("view"), { "GET /directory/departments/3": () => json(200, department()) });
    const el = await render(`${LIST}/3`);
    await until(() => input("phone") !== null);
    expect(input("name").readOnly).toBe(true);
    expect(input("categoryId").disabled).toBe(true);
    expect(buttonByText("Salvar alterações", el)).toBeUndefined();
  });
});

describe("sistemas", () => {
  it("name_taken aparece no nome; cria com endereço, tipo e responsável", async () => {
    let taken = true;
    const { sent } = api(me(), {
      "GET /directory/departments": () => pageOf([department()]),
      "GET /directory/systems": () => pageOf([system()]),
      "POST /directory/systems": () =>
        taken ? json(409, err("conflict", { reason: "name_taken" })) : json(201, { id: 6, version: 1 }),
    });
    const el = await render("/admin/diretorio/sistemas/novo");
    await until(() => document.querySelector('#departmentId option[value="3"]') !== null);
    type(input("name"), "Folha");
    type(input("url"), "folha");
    submit(el);
    expect(errorOf("url")).toBe("Informe um endereço completo começando por http:// ou https://.");
    type(input("url"), "https://folha.exemplo.gov.br");
    choose("departmentId", "3");
    choose("internal", "externo");
    submit(el);
    await until(() => errorOf("name") !== undefined);
    expect(errorOf("name")).toBe("Já existe um sistema com este nome. Use outro.");
    taken = false;
    type(input("name"), "Folha 2");
    submit(el);
    await until(() => window.location.hash === "#/admin/diretorio/sistemas");
    expect(sent("POST /directory/systems")[1]?.body).toEqual({
      name: "Folha 2",
      url: "https://folha.exemplo.gov.br",
      description: null,
      categoryId: null,
      departmentId: 3,
      internal: false,
      active: true,
    });
  });

  it("lista com responsável, tipo e situação", async () => {
    api(me(), {
      "GET /directory/systems": () =>
        pageOf([system({ active: false, department: { id: 3, name: "Protocolo", acronym: "PROT" } })]),
    });
    const el = await render("/admin/diretorio/sistemas");
    await until(() => rowNames(el).length === 1);
    const row = el.querySelector("tbody")?.textContent;
    for (const part of ["PROT", "Interno", "Sem categoria", "Inativo"]) expect(row).toContain(part);
    expect(button("Ativar Folha")).not.toBeNull();
  });
});

describe("categorias", () => {
  const PATH = "/admin/diretorio/categorias";
  const three = [
    category(),
    category({ id: 2, name: "Órgãos", itemCount: 2 }),
    category({ id: 3, kind: "system", name: "Gestão" }),
  ];

  it("busca sem acento, filtro por tipo e ordem só dentro do tipo", async () => {
    let items = three;
    const { sent } = api(me(), {
      "GET /directory/categories": ({ query }) =>
        json(200, { items: items.filter((c) => !query.get("kind") || c.kind === query.get("kind")) }),
      "PUT /directory/categories/order": () => {
        items = [three[1], three[0], three[2]] as DirectoryCategoryDto[];
        return json(204, undefined);
      },
    });
    const el = await render(PATH);
    await until(() => rowNames(el).length === 3);
    expect(button("Descer Órgãos")?.disabled).toBe(true);
    expect(button("Subir Gestão")?.disabled).toBe(true);
    act(() => button("Subir Órgãos")?.focus());
    act(() => button("Subir Órgãos")?.click());
    await until(() => statuses(el).includes("Órgãos: agora na posição 1 de 2."));
    expect(sent("PUT /directory/categories/order")[0]?.body).toEqual({
      scope: { kind: "department" },
      ids: [2, 1],
    });
    expect(document.activeElement).toBe(button("Descer Órgãos"));

    type(input("busca-categorias"), "orgaos");
    expect(rowNames(el)).toEqual(["Órgãos"]);
    expect(statuses(el)).toContain("1 resultado.");
    expect(button("Descer Órgãos")).toBeNull();
    type(input("busca-categorias"), "");
    choose("filtro-tipo", "system");
    expect(rowNames(el)).toEqual(["Gestão"]);
  });

  it("criar: nome repetido aparece no campo e o texto fica", async () => {
    let items: DirectoryCategoryDto[] = [];
    let taken = true;
    const { sent } = api(me(), {
      "GET /directory/categories": () => json(200, { items }),
      "POST /directory/categories": () => {
        if (taken) return json(409, err("conflict", { reason: "name_taken" }));
        items = [category({ kind: "system", name: "Gestão" })];
        return json(201, { id: 1, version: 1 });
      },
    });
    const el = await render(PATH);
    await until(() => text(el).includes("Nenhuma categoria criada ainda. Use “Nova categoria”"));
    act(() => buttonByText("Nova categoria", el)?.click());
    choose("categoria-tipo", "system");
    type(input("categoria-nome"), "Gestão");
    act(() => buttonByText("Criar categoria")?.click());
    await until(() => errorOf("categoria-nome") !== undefined);
    expect(errorOf("categoria-nome")).toBe("Já existe uma categoria deste tipo com este nome. Use outro.");
    expect(input("categoria-nome").value).toBe("Gestão");
    taken = false;
    act(() => buttonByText("Criar categoria")?.click());
    await until(() => rowNames(el).length === 1);
    expect(sent("POST /directory/categories")[1]?.body).toEqual({ kind: "system", name: "Gestão" });
  });

  it("renomear com conflito: mostra o nome gravado, mantém o digitado e salva com a versão nova", async () => {
    let items = [category()];
    const { sent } = api(me(), {
      "GET /directory/categories": () => json(200, { items }),
      "PATCH /directory/categories/1": ({ body }) => {
        if ((body as { version: number }).version === 2) return json(200, { id: 1, version: 3 });
        items = [category({ name: "Setores", version: 2 })];
        return json(409, err("conflict", { reason: "version_mismatch" }));
      },
    });
    await render(PATH);
    await until(() => button("Renomear Secretarias") !== null);
    act(() => button("Renomear Secretarias")?.click());
    type(input("categoria-nome"), "Unidades");
    act(() => buttonByText("Salvar")?.click());
    await until(() => (dialog()?.textContent ?? "").includes("O nome gravado agora é “Setores”"));
    expect(input("categoria-nome").value).toBe("Unidades");
    act(() => buttonByText("Salvar")?.click());
    await until(() => dialog() === null);
    expect(sent("PATCH /directory/categories/1").at(-1)?.body).toEqual({ name: "Unidades", version: 2 });
  });

  it("renomear: uma recarga da lista com o diálogo aberto não troca a versão que a pessoa viu", async () => {
    let items = [category(), category({ id: 2, name: "Outra" })];
    let gate: ReturnType<typeof held> | null = null;
    const { sent } = api(me(), {
      "GET /directory/categories": async () => {
        await gate?.wait;
        return json(200, { items });
      },
      "PATCH /directory/categories/2": () => {
        // outra pessoa renomeia a 1 antes de a lista recarregar
        items = [category({ name: "Setores", version: 2 }), category({ id: 2, name: "Nova", version: 2 })];
        gate = held();
        return json(200, { id: 2, version: 2 });
      },
      "PATCH /directory/categories/1": () => json(409, err("conflict", { reason: "version_mismatch" })),
    });
    const el = await render(PATH);
    await until(() => button("Renomear Outra") !== null);
    act(() => button("Renomear Outra")?.click());
    type(input("categoria-nome"), "Nova");
    act(() => buttonByText("Salvar")?.click());
    await until(() => gate !== null && dialog() === null);
    act(() => button("Renomear Secretarias")?.click());
    await (gate as ReturnType<typeof held> | null)?.release();
    await until(() => rowNames(el).includes("Setores"));
    type(input("categoria-nome"), "Unidades");
    act(() => buttonByText("Salvar")?.click());
    await until(() => (dialog()?.textContent ?? "").includes("O nome gravado agora é “Setores”"));
    expect(dialog()?.textContent).toContain("O nome gravado agora é “Setores”");
    expect(sent("PATCH /directory/categories/1")[0]?.body).toEqual({ name: "Unidades", version: 1 });
  });

  it("excluir: bloqueada com itens; category_in_use do servidor vira mensagem clara", async () => {
    api(me(), {
      "GET /directory/categories": () => json(200, { items: three }),
      "DELETE /directory/categories/1": () => json(409, err("conflict", { reason: "category_in_use" })),
    });
    const el = await render(PATH);
    await until(() => button("Excluir Órgãos") !== null);
    act(() => button("Excluir Órgãos")?.click());
    await flush();
    expect(dialog()?.textContent).toContain("Esta categoria tem 2 itens e não pode ser excluída.");
    expect(buttonByText("Excluir", dialog() as HTMLElement)?.disabled).toBe(true);
    act(() => buttonByText("Cancelar", dialog() as HTMLElement)?.click());
    await flush();

    act(() => button("Excluir Secretarias")?.click());
    await until(() => buttonByText("Excluir", dialog() as HTMLElement)?.disabled === false);
    act(() => buttonByText("Excluir", dialog() as HTMLElement)?.click());
    await until(() => text(el).includes("Esta categoria ainda tem itens."));
    expect(dialog()).toBeNull();
  });
});
