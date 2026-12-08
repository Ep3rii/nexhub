/**
 * Bloco `Directory` (T124; FR-028, FR-030, FR-037c): carga sob demanda, busca a cada tecla sem nova
 * requisição, quantidade anunciada, campos vazios fora da tela, links por `hrefFor`, estados de
 * erro e troca de sessão.
 */
import type { PublicDirectory } from "@nexhub/shared/site/directory-public";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../public/session.ts";
import type { RenderContext } from "../render/registry.ts";
import { renderDoc } from "../render/renderDoc.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA: PublicDirectory = {
  visibility: { department: {}, system: {} },
  categories: [
    { id: 1, kind: "department", name: "Secretarias", position: 0 },
    { id: 2, kind: "system", name: "Atendimento", position: 0 },
  ],
  departments: [
    {
      id: 1,
      name: "Administração",
      acronym: "ADM",
      categoryId: 1,
      phone: "(11) 3333-4444",
      extension: "2101",
      email: "adm@exemplo.gov.br",
    },
    { id: 2, name: "Saúde", acronym: "SMS", parent: { id: 1, name: "Administração", acronym: "ADM" } },
  ],
  systems: [
    { id: 1, name: "Protocolo", categoryId: 2, url: "https://protocolo.exemplo.gov.br/", internal: true },
    { id: 2, name: "Sistema antigo", url: "javascript:alert(1)" },
  ],
};
const NONE: PublicDirectory = { ...DATA, categories: [], departments: [], systems: [] };

/** Resposta para quem entrou: o ramal é "só com login". */
const SECRET: PublicDirectory = {
  ...NONE,
  visibility: { department: { extension: "login" }, system: {} },
  departments: [{ id: 1, name: "Saúde", extension: "9999" }],
};
const OPEN: PublicDirectory = { ...NONE, departments: [{ id: 1, name: "Saúde" }] };

type Reply = () => Response | Promise<Response>;
const ok =
  (body: unknown): Reply =>
  () =>
    new Response(JSON.stringify(body), { status: 200 });

let reply: Reply;
let calls: { url: string; credentials: RequestCredentials | undefined }[];
const roots: Root[] = [];

beforeEach(() => {
  calls = [];
  reply = ok(DATA);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, credentials: init?.credentials });
      return reply();
    }),
  );
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  act(() => session.signOut());
  vi.unstubAllGlobals();
});

const wait = () => act(async () => new Promise((r) => setTimeout(r, 0)));
async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await wait();
  expect(check()).toBe(true);
}

async function mount(props: Record<string, unknown> = {}, ctx: Partial<RenderContext> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const node = {
    id: "dir00001",
    type: "Directory",
    props: { kinds: ["department", "system"], categoryIds: [], ...props },
  };
  const doc = { format: 1, scope: "page", types: {}, nodes: [node] };
  await act(async () => root.render(renderDoc(doc, { siteName: "Portal", ...ctx })));
  return host;
}

const status = (host: HTMLElement) => host.querySelector('[role="status"]')?.textContent ?? "";
const items = (host: HTMLElement) =>
  [...host.querySelectorAll("li > p:first-child")].map((p) => p.textContent);
const links = (host: HTMLElement) => [...host.querySelectorAll("a")].map((a) => a.getAttribute("href"));

function search(host: HTMLElement, value: string) {
  const input = host.querySelector<HTMLInputElement>('input[type="search"]');
  if (!input) throw new Error("campo de busca não encontrado");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function ready(props?: Record<string, unknown>, ctx?: Partial<RenderContext>) {
  const host = await mount(props, ctx);
  await until(() => /resultado/.test(status(host)));
  return host;
}

describe("bloco Diretório", () => {
  it("busca por nome, sigla, ramal, telefone e sistema a cada tecla, sem nova requisição", async () => {
    const host = await ready({ title: "Contatos", searchPlaceholder: "Nome ou ramal" });
    expect(status(host)).toBe("4 resultados");
    expect(host.querySelector('[role="status"]')?.getAttribute("aria-live")).toBe("polite");
    const input = host.querySelector("input") as HTMLInputElement;
    expect(host.querySelector(`label[for="${input.id}"]`)?.textContent).toBe("Buscar");
    expect(input.placeholder).toBe("Nome ou ramal");

    for (const [term, first] of [
      ["administracao", "Administração (ADM)"],
      ["sms", "Saúde (SMS)"],
      ["2101", "Administração (ADM)"],
      ["33334444", "Administração (ADM)"],
      ["PROTOC", "Protocolo (abre em nova aba)"],
    ] as const) {
      search(host, term);
      expect(items(host), term).toEqual([first]);
      expect(status(host)).toBe("1 resultado");
    }
    search(host, "xyz");
    expect(status(host)).toBe('Nada encontrado para "xyz"');
    expect(items(host)).toEqual([]);
    search(host, "");
    expect(status(host)).toBe("4 resultados");
    expect(calls).toHaveLength(1);
  });

  it("campos vazios não aparecem e os links passam por hrefFor", async () => {
    const host = await ready();
    expect(links(host)).toEqual([
      "tel:1133334444",
      "mailto:adm@exemplo.gov.br",
      "https://protocolo.exemplo.gov.br/",
    ]);
    const saude = [...host.querySelectorAll("li")].find((li) => li.textContent?.startsWith("Saúde"));
    expect(saude?.textContent).toBe("Saúde (SMS)Vinculado a: Administração (ADM)");
    expect(items(host)).toContain("Sistema antigo");
  });

  it("os itens sem categoria vêm antes dos subtítulos, e os títulos seguem a ordem dos níveis", async () => {
    const host = await ready({ title: "Contatos" });
    expect([...host.querySelectorAll("h2, h3, h4")].map((h) => `${h.tagName} ${h.textContent}`)).toEqual([
      "H2 Contatos",
      "H3 Departamentos",
      "H4 Secretarias",
      "H3 Sistemas",
      "H4 Atendimento",
    ]);
    expect(items(host).slice(0, 2)).toEqual(["Saúde (SMS)", "Administração (ADM)"]);
  });

  it("só busca os dados quando entra na tela, com os filtros do bloco", async () => {
    let enter = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
          enter = () => cb([{ isIntersecting: true }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    const host = await mount({ kinds: ["department"], categoryIds: [1, 3] });
    await wait();
    expect(calls).toEqual([]);
    expect(status(host)).toBe("Carregando…");
    act(() => enter());
    await until(() => calls.length === 1);
    expect(calls[0]).toEqual({
      url: "/api/v1/public/directory?kinds=department&categories=1,3",
      credentials: "same-origin",
    });
  });

  it("diretório vazio: explica e não mostra a busca", async () => {
    reply = ok(NONE);
    const host = await mount();
    await until(() => status(host) === "Nenhum item no diretório.");
    expect(host.querySelector("input")).toBeNull();
  });

  it.each([
    [
      "sem rede",
      () => Promise.reject(new TypeError("falhou")),
      "Sem conexão. Verifique a rede e tente de novo.",
    ],
    [
      "404 (módulo desligado)",
      () => new Response("{}", { status: 404 }),
      "Não foi possível carregar o conteúdo. Tente de novo em instantes.",
    ],
    ["resposta inesperada", ok({}), "Não foi possível carregar o conteúdo. Tente de novo em instantes."],
  ] as [string, Reply, string][])("%s: mostra o erro e tenta de novo", async (_name, failure, message) => {
    reply = failure;
    const host = await mount({ title: "Contatos" });
    await until(() => host.querySelector('[role="alert"]') !== null);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(host.querySelector("h2")?.textContent).toBe("Contatos");
    reply = ok(DATA);
    const retry = host.querySelector("button") as HTMLButtonElement;
    expect(retry.textContent).toBe("Tentar de novo");
    act(() => retry.click());
    await until(() => status(host) === "4 resultados");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("ao entrar busca de novo; ao sair, os campos do login somem antes da resposta", async () => {
    const secret = SECRET;
    const open = { ...NONE, departments: [{ id: 1, name: "Saúde" }] };
    reply = ok(open);
    const host = await ready();
    expect(host.textContent).not.toContain("9999");

    reply = ok(secret);
    act(() => session.signedIn({ displayName: "Ana", csrfToken: "t", mustChangePassword: false }));
    await until(() => host.textContent?.includes("9999") === true);

    let answer: (r: Response) => void = () => {};
    reply = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    act(() => session.signOut());
    expect(host.textContent).not.toContain("9999");
    expect(status(host)).toBe("Carregando…");
    answer(new Response(JSON.stringify(open)));
    await until(() => status(host) === "1 resultado");
    expect(host.textContent).not.toContain("9999");
  });

  it("uma resposta pedida com login e recebida depois de sair é descartada", async () => {
    const secret = SECRET;
    act(() => session.signedIn({ displayName: "Ana", csrfToken: "t", mustChangePassword: false }));
    let late: (r: Response) => void = () => {};
    reply = () =>
      new Promise((resolve) => {
        late = resolve;
      });
    const host = await mount();
    await until(() => calls.length === 1);
    reply = ok(NONE);
    act(() => session.signOut());
    late(new Response(JSON.stringify(secret)));
    await until(() => status(host) === "Nenhum item no diretório.");
    await wait();
    expect(host.textContent).not.toContain("9999");
  });

  it("campos do login recebidos sem sessão na aba (o Sair não chegou ao servidor) nunca aparecem", async () => {
    act(() => session.signOut());
    // o cookie ainda vale: só o pedido sem ele volta como visitante
    reply = () => ok(calls.at(-1)?.credentials === "omit" ? OPEN : SECRET)();
    const host = await mount();
    let seen = false;
    const watch = new MutationObserver(() => {
      seen ||= host.textContent?.includes("9999") === true;
    });
    watch.observe(host, { subtree: true, childList: true, characterData: true });
    await until(() => status(host) === "1 resultado");
    await wait();
    watch.disconnect();
    expect(seen).toBe(false);
    expect(host.textContent).not.toContain("9999");
    expect(calls.map((c) => c.credentials)).toEqual(["same-origin", "omit"]);
  });

  it("sessão expirada: a resposta de outro bloco tira os campos do login do primeiro", async () => {
    act(() => session.signedIn({ displayName: "Ana", csrfToken: "t", mustChangePassword: false }));
    reply = ok(SECRET);
    const first = await ready();
    expect(first.textContent).toContain("9999");
    expect(calls).toHaveLength(1);

    reply = () => ok(calls.at(-1)?.url.endsWith("/public/auth/session") ? { authenticated: false } : OPEN)();
    const second = await mount();
    await until(() => session.getState().status === "anonymous");
    await until(() => status(first) === "1 resultado" && status(second) === "1 resultado");
    expect(first.textContent).not.toContain("9999");
  });

  it("dois blocos na mesma página: buscas independentes e ids próprios", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const node = (id: string, title: string) => ({
      id,
      type: "Directory",
      props: { title, kinds: ["department", "system"], categoryIds: [] },
    });
    const doc = {
      format: 1,
      scope: "page",
      types: {},
      nodes: [node("dir00001", "A"), node("dir00002", "B")],
    };
    await act(async () => root.render(renderDoc(doc, { siteName: "Portal" })));
    const blocks = [...host.querySelectorAll<HTMLElement>(".nx-directory")];
    const [a, b] = blocks as [HTMLElement, HTMLElement];
    await until(() => blocks.every((el) => status(el) === "4 resultados"));
    search(a, "protocolo");
    expect(status(a)).toBe("1 resultado");
    expect(status(b)).toBe("4 resultados");
    const ids = [...host.querySelectorAll("[id]")].map((el) => el.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });

  it("no painel, com login: usa a sessão do painel e não lê a do site", async () => {
    reply = ok(SECRET);
    const host = await ready({}, { panel: { editing: false, anonymous: false } });
    expect(host.textContent).toContain("9999");
    expect(host.querySelector("[inert]")).toBeNull();
    expect(calls.map((c) => c.credentials)).toEqual(["same-origin"]);
  });

  it("no canvas: dados de visitante sem login e controles desligados", async () => {
    const host = await ready({}, { panel: { editing: true, anonymous: true } });
    expect(calls[0]?.credentials).toBe("omit");
    expect(host.querySelector("input")?.closest("[inert]")).not.toBeNull();
  });
});
