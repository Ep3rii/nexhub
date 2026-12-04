import type { MeResponse, RoleDetail, UserDto } from "@nexhub/shared";
import { act } from "react";
import { describe, expect, it } from "vitest";
import { err, fakeFetch, json, me, menuLabels, render, text, type, until } from "../test-utils.tsx";

/** Telas de usuários, perfis e áreas (T079–T082) contra a API simulada. */

type Perm = MeResponse["permissions"][number];
const perm = (resource: string, action: string): Perm => ({
  resource,
  action,
  scope: "all",
  allAreas: true,
  areaIds: [],
});

/** Sessão de quem não é administrador, com as permissões dadas. */
const editor = (...permissions: Perm[]) =>
  me({
    isAdmin: false,
    permissions,
    user: {
      ...me().user,
      id: 7,
      displayName: "Edu Editor",
      role: { id: 2, name: "Editor", isSystem: false },
    },
  });

function user(overrides: Partial<UserDto> = {}): UserDto {
  return {
    id: 3,
    username: "bia",
    displayName: "Bia Souza",
    email: null,
    role: { id: 2, name: "Editor", isSystem: false },
    status: "active",
    mustChangePassword: false,
    lastLoginAt: null,
    createdAt: "2026-11-01T12:00:00.000Z",
    version: 1,
    ...overrides,
  };
}

const page = (items: UserDto[]) => ({ items, page: 1, pageSize: 25, total: items.length });
const roleOptions = {
  items: [
    { id: 1, name: "Administrador", isSystem: true },
    { id: 2, name: "Editor", isSystem: false },
  ],
};

const body = (init: RequestInit | undefined) => JSON.parse(String(init?.body));
const byText = (selector: string, label: string) =>
  [...document.body.querySelectorAll<HTMLElement>(selector)].find((b) => b.textContent?.trim() === label);

describe("usuários", () => {
  it("quem só pode ver lista usuários, mas não vê o botão de criar", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, editor(perm("access.users", "view"))),
      "GET /users": () => json(200, page([user()])),
      "GET /users/role-options": () => json(200, roleOptions),
    });
    const el = await render("/admin/usuarios");
    await until(() => text(el).includes("Bia Souza"));

    expect(menuLabels(el)).toEqual(["Início", "Usuários"]);
    expect(text(el)).toContain("Bia Souza");
    expect(byText("button", "Novo usuário")).toBeUndefined();
    expect(calls).toContain("GET /users");
  });

  it("a busca manda o termo para a API e volta à primeira página", async () => {
    const queries: string[] = [];
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /users/role-options": () => json(200, roleOptions),
    });
    // a rota de lista precisa da query string: troca o fetch simulado por um que a registra
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/users")) {
        queries.push(url.search);
        return json(200, page([user()]));
      }
      return original(input, init);
    }) as typeof fetch;

    const el = await render("/admin/usuarios");
    await until(() => text(el).includes("Bia Souza"));
    type(el.querySelector("#busca-usuarios") as HTMLInputElement, "  bia ");
    act(() => (el.querySelector("search form") as HTMLFormElement).requestSubmit());
    await until(() => queries.length > 1);

    expect(queries.at(-1)).toContain("q=bia");
    expect(queries.at(-1)).toContain("page=1");
  });

  it("novo usuário sem perfil escolhido não é enviado", async () => {
    let sent: unknown;
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /users/role-options": () => json(200, roleOptions),
      "POST /users": (init) => {
        sent = body(init);
        return json(
          201,
          user({ id: 9, username: "caio", displayName: "Caio Lima", mustChangePassword: true }),
        );
      },
    });
    const el = await render("/admin/usuarios/novo");
    await until(() => el.querySelector("#username") !== null);

    type(el.querySelector("#username") as HTMLInputElement, "Caio");
    type(el.querySelector("#displayName") as HTMLInputElement, "Caio Lima");
    type(el.querySelector("#password") as HTMLInputElement, "senha-inicial-123");
    // sem perfil escolhido o formulário não envia
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("Escolha um perfil."));
    expect(sent).toBeUndefined();
  });

  it("quem não é administrador vê a conta de administrador só para leitura", async () => {
    fakeFetch({
      "GET /auth/me": () =>
        json(
          200,
          editor(perm("access.users", "view"), perm("access.users", "edit"), perm("access.users", "delete")),
        ),
      "GET /users/1": () => json(200, user({ id: 1, displayName: "Ana Admin", role: roleOptions.items[0] })),
      "GET /users/role-options": () => json(200, roleOptions),
    });
    const el = await render("/admin/usuarios/1");
    await until(() => text(el).includes("Ana Admin"));

    expect(text(el)).toContain("Contas de administrador só podem ser alteradas por um administrador.");
    for (const label of ["Desativar", "Gerar senha temporária", "Excluir"]) {
      expect(byText("button", label), label).toBeUndefined();
    }
  });

  it("a senha temporária continua visível depois da recarga com a versão nova (revisão T114)", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /users/3": [
        () => json(200, user()),
        () => json(200, user({ version: 2, mustChangePassword: true })),
      ],
      "GET /users/role-options": () => json(200, roleOptions),
      "POST /users/3/reset-password": () => json(200, { temporaryPassword: "Tmp-abc-123-xyz" }),
    });
    await render("/admin/usuarios/3");
    await until(() => byText("button", "Gerar senha temporária") !== undefined);
    act(() => byText("button", "Gerar senha temporária")?.click());
    await until(() => text(document.body).includes("Gerar senha temporária?"));
    const confirm = [...document.body.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find(
      (b) => b.textContent?.trim() === "Gerar senha",
    );
    act(() => confirm?.click());
    await until(() => text(document.body).includes("Tmp-abc-123-xyz"));
    // a ficha recarregou (versão 2) e a senha segue na tela
    await new Promise((r) => setTimeout(r, 50));
    expect(text(document.body)).toContain("Tmp-abc-123-xyz");
  });

  it("edição concorrente: o aviso de conflito continua depois da recarga com a versão nova (revisão T114)", async () => {
    const sent: unknown[] = [];
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /users/3": [
        () => json(200, user()),
        () => json(200, user({ displayName: "Bia Lima", version: 2 })),
      ],
      "GET /users/role-options": () => json(200, roleOptions),
      "PATCH /users/3": [
        (init) => {
          sent.push(body(init));
          return json(409, err("conflict", { reason: "version_mismatch" }));
        },
        (init) => {
          sent.push(body(init));
          return json(200, user({ displayName: "Bia Nova", version: 3 }));
        },
      ],
    });
    const el = await render("/admin/usuarios/3");
    await until(() => el.querySelector("#displayName") !== null);
    type(el.querySelector("#displayName") as HTMLInputElement, "Bia Nova");
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());

    // o formulário remontou com a versão 2 e o aviso segue na tela
    await until(() => (el.querySelector("#displayName") as HTMLInputElement).value === "Bia Lima");
    expect(text(el)).toContain("Outra pessoa alterou este usuário enquanto você editava.");

    type(el.querySelector("#displayName") as HTMLInputElement, "Bia Nova");
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await until(() => sent.length === 2);
    expect(sent).toEqual([
      { version: 1, displayName: "Bia Nova" },
      { version: 2, displayName: "Bia Nova" },
    ]);
    // salvo com sucesso, o aviso some
    await until(() => !text(el).includes("Outra pessoa alterou este usuário"));
  });

  it("edição concorrente: gerar senha temporária depois do conflito tira o aviso", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /users/3": [
        () => json(200, user()),
        () => json(200, user({ displayName: "Bia Lima", version: 2 })),
        () => json(200, user({ displayName: "Bia Lima", version: 3, mustChangePassword: true })),
      ],
      "GET /users/role-options": () => json(200, roleOptions),
      "PATCH /users/3": () => json(409, err("conflict", { reason: "version_mismatch" })),
      "POST /users/3/reset-password": () => json(200, { temporaryPassword: "Tmp-abc-123-xyz" }),
    });
    const el = await render("/admin/usuarios/3");
    await until(() => el.querySelector("#displayName") !== null);
    type(el.querySelector("#displayName") as HTMLInputElement, "Bia Nova");
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("Outra pessoa alterou este usuário enquanto você editava."));

    act(() => byText("button", "Gerar senha temporária")?.click());
    await until(() => text(document.body).includes("Gerar senha temporária?"));
    const confirm = [...document.body.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find(
      (b) => b.textContent?.trim() === "Gerar senha",
    );
    act(() => confirm?.click());
    await until(() => text(document.body).includes("Tmp-abc-123-xyz"));
    await until(() => text(el).includes("troca de senha pendente"));
    expect(text(el)).not.toContain("Outra pessoa alterou este usuário");
  });

  it("desativar pede confirmação e manda a versão atual", async () => {
    let sent: unknown;
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /users/3": () => json(200, user()),
      "GET /users/role-options": () => json(200, roleOptions),
      "PATCH /users/3": (init) => {
        sent = body(init);
        return json(200, user({ status: "disabled", version: 2 }));
      },
    });
    await render("/admin/usuarios/3");
    await until(() => byText("button", "Desativar") !== undefined);

    act(() => byText("button", "Desativar")?.click());
    await until(() => text(document.body).includes("Desativar conta?"));
    const confirm = [
      ...document.body.querySelectorAll<HTMLElement>('[role="alertdialog"] button, [role="dialog"] button'),
    ].find((b) => b.textContent?.trim() === "Desativar");
    act(() => confirm?.click());
    await until(() => sent !== undefined);

    expect(sent).toEqual({ status: "disabled", version: 1 });
  });
});

const catalog = {
  items: [
    {
      id: "access.users",
      label: "Usuários",
      actions: ["view", "create", "edit", "delete"],
      ownable: false,
      areaScoped: false,
    },
    { id: "news", label: "Notícias", actions: ["view", "create", "edit"], ownable: true, areaScoped: true },
  ],
  areas: [
    { id: 1, name: "RH", active: true, version: 1 },
    { id: 2, name: "Comunicação", active: true, version: 1 },
  ],
};

function role(overrides: Partial<RoleDetail> = {}): RoleDetail {
  return {
    id: 5,
    name: "Comunicação",
    description: "",
    isSystem: false,
    userCount: 0,
    version: 3,
    permissions: [{ resource: "access.users", action: "view", scope: "all", allAreas: true, areaIds: [] }],
    ...overrides,
  };
}

function choose(label: string, value: string) {
  const select = document.body.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  if (!select) throw new Error(`sem select ${label}`);
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("perfis", () => {
  it("salva a matriz inteira com a versão; células em Nenhum não vão", async () => {
    let sent: { permissions: unknown[]; version: number } | undefined;
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /roles/5": () => json(200, role()),
      "GET /resources": () => json(200, catalog),
      "PUT /roles/5": (init) => {
        sent = body(init);
        return json(200, role({ version: 4 }));
      },
    });
    const el = await render("/admin/perfis/5");
    await until(() => el.querySelector("select") !== null);

    choose("Notícias: Editar", "own");
    choose("Usuários: Ver", "none");
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await until(() => sent !== undefined);

    expect(sent?.version).toBe(3);
    expect(sent?.permissions).toEqual([
      { resource: "news", action: "edit", scope: "own", allAreas: true, areaIds: [] },
    ]);
    // "Criar" não oferece "Próprios"
    const create = el.querySelector<HTMLSelectElement>('select[aria-label="Notícias: Criar"]');
    expect([...(create?.options ?? [])].map((o) => o.value)).toEqual(["none", "all"]);
  });

  it("edição concorrente mostra o aviso de conflito com opção de recarregar", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /roles/5": () => json(200, role()),
      "GET /resources": () => json(200, catalog),
      "PUT /roles/5": () => json(409, err("conflict", { reason: "version_mismatch" })),
    });
    const el = await render("/admin/perfis/5");
    await until(() => el.querySelector("form") !== null);
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("Outra pessoa salvou este perfil"));

    expect(byText("button", "Recarregar")).toBeDefined();
    // só o aviso próprio, sem repetir a mensagem genérica de conflito
    expect(text(el)).not.toContain("Recarregue para ver a versão atual.");
  });

  it("quem só pode ver perfis vê a matriz travada e sem botão de salvar", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, editor(perm("access.roles", "view"))),
      "GET /roles/5": () => json(200, role()),
      "GET /resources": () => json(200, catalog),
    });
    const el = await render("/admin/perfis/5");
    await until(() => el.querySelector("select") !== null);

    expect([...el.querySelectorAll("select")].every((s) => s.disabled)).toBe(true);
    expect(byText("button", "Salvar perfil")).toBeUndefined();
    expect(byText("button", "Excluir perfil")).toBeUndefined();
  });

  it("o perfil Administrador não mostra a matriz", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /roles/1": () =>
        json(200, role({ id: 1, name: "Administrador", isSystem: true, permissions: [] })),
      "GET /resources": () => json(200, catalog),
    });
    const el = await render("/admin/perfis/1");
    await until(() => text(el).includes("acesso total"));

    expect(el.querySelector("select")).toBeNull();
  });
});

describe("áreas", () => {
  it("área em uso: a exclusão mostra a mensagem do servidor", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /areas": () => json(200, { items: catalog.areas }),
      "DELETE /areas/1": () =>
        json(409, err("conflict", { reason: "area_in_use", message: "A área está em uso. Desative-a." })),
    });
    const el = await render("/admin/areas");
    await until(() => text(el).includes("RH"));

    act(() => el.querySelector<HTMLButtonElement>('button[aria-label="Excluir RH"]')?.click());
    await until(() => text(document.body).includes("Excluir a área RH?"));
    const confirm = [...document.body.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find(
      (b) => b.textContent?.trim() === "Excluir",
    );
    act(() => confirm?.click());
    await until(() => text(el).includes("A área está em uso. Desative-a."));

    expect(text(el)).toContain("A área está em uso. Desative-a.");
  });

  it("sem permissão de criar não aparece o campo de nova área", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, editor(perm("access.areas", "view"))),
      "GET /areas": () => json(200, { items: catalog.areas }),
    });
    const el = await render("/admin/areas");
    await until(() => text(el).includes("Comunicação"));

    expect(el.querySelector("#area-name")).toBeNull();
    expect(el.querySelector('button[aria-label="Excluir RH"]')).toBeNull();
  });

  it("renomear com conflito recarrega a lista e o próximo envio usa a versão nova (revisão T118 e)", async () => {
    const sent: unknown[] = [];
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /areas": [
        () => json(200, { items: catalog.areas }),
        () =>
          json(200, {
            items: [{ ...catalog.areas[0], name: "Recursos Humanos", version: 2 }, catalog.areas[1]],
          }),
      ],
      "PATCH /areas/1": [
        (init) => {
          sent.push(body(init));
          return json(409, err("conflict", { reason: "version_mismatch" }));
        },
        (init) => {
          sent.push(body(init));
          return json(200, { ...catalog.areas[0], name: "Gente", version: 3 });
        },
      ],
    });
    const el = await render("/admin/areas");
    await until(() => text(el).includes("RH"));
    act(() => el.querySelector<HTMLButtonElement>('button[aria-label="Renomear RH"]')?.click());
    await until(() => document.body.querySelector("#rename-area") !== null);
    type(document.body.querySelector("#rename-area") as HTMLInputElement, "Gente");
    const salvar = () => byText('[role="dialog"] button', "Salvar");
    act(() => salvar()?.click());
    await until(() => text(el).includes("Recursos Humanos"));
    expect(text(document.body)).toContain("Outra pessoa alterou este item");
    expect((document.body.querySelector("#rename-area") as HTMLInputElement).value).toBe("Gente");

    act(() => salvar()?.click());
    await until(() => sent.length === 2);
    expect(sent).toEqual([
      { name: "Gente", version: 1 },
      { name: "Gente", version: 2 },
    ]);
  });

  it("o resumo de erros leva ao campo de nova área; Desativar fica bloqueado durante o envio (revisão T118 d)", async () => {
    let answer: (r: Response) => void = () => {};
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /areas": () => json(200, { items: catalog.areas }),
    });
    const original = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PATCH"
        ? new Promise<Response>((r) => {
            answer = r;
          })
        : original(input, init)) as typeof fetch;
    const el = await render("/admin/areas");
    await until(() => text(el).includes("RH"));
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("Nome: Informe o nome da área."));
    act(() => el.querySelector<HTMLAnchorElement>('[role="alert"] a')?.click());
    expect(document.activeElement?.id).toBe("area-name");

    act(() => el.querySelector<HTMLButtonElement>('button[aria-label="Desativar RH"]')?.click());
    await until(
      () =>
        el.querySelector<HTMLButtonElement>('button[aria-label="Desativar Comunicação"]')?.disabled === true,
    );
    await act(async () => answer(json(200, { ...catalog.areas[0], active: false, version: 2 })));
    await until(
      () =>
        el.querySelector<HTMLButtonElement>('button[aria-label="Desativar Comunicação"]')?.disabled === false,
    );
  });
});

describe("própria conta (revisão T118 i)", () => {
  it("editar o próprio nome recarrega a sessão e atualiza o cabeçalho", async () => {
    fakeFetch({
      "GET /auth/me": [
        () => json(200, me()),
        () => json(200, me({ user: { ...me().user, displayName: "Ana Nova" } })),
      ],
      "GET /users/1": () =>
        json(
          200,
          user({
            id: 1,
            username: "admin",
            displayName: "Ana Admin",
            role: { id: 1, name: "Administrador", isSystem: true },
          }),
        ),
      "GET /users/role-options": () => json(200, roleOptions),
      "PATCH /users/1": () =>
        json(
          200,
          user({
            id: 1,
            username: "admin",
            displayName: "Ana Nova",
            version: 2,
            role: { id: 1, name: "Administrador", isSystem: true },
          }),
        ),
    });
    const el = await render("/admin/usuarios/1");
    await until(() => el.querySelector("#displayName") !== null);
    type(el.querySelector("#displayName") as HTMLInputElement, "Ana Nova");
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await until(() => (el.querySelector("header")?.textContent ?? "").includes("Ana Nova"));
    expect(el.querySelector("header")?.textContent).toContain("Ana Nova");
  });
});
