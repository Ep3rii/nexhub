import type { MeResponse } from "@mi/shared";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminApp from "../index.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Casca do painel (T067/T069) com `fetch` simulado por rota. */

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
});

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const err = (code: string, extra: Record<string, unknown> = {}) => ({
  error: { code, message: "Mensagem do servidor.", ref: "ref-1", ...extra },
});

function me(overrides: Partial<MeResponse> = {}): MeResponse {
  return {
    user: {
      id: 1,
      username: "admin",
      displayName: "Ana Admin",
      role: { id: 1, name: "Administrador", isSystem: true },
    },
    isAdmin: true,
    permissions: [],
    csrfToken: "csrf-1",
    mustChangePassword: false,
    passwordPolicy: { minLength: 12 },
    ...overrides,
  };
}

type Handler = (init: RequestInit | undefined) => Response;

/** `fetch` que responde por `MÉTODO /caminho`; uma rota pode trocar de resposta a cada chamada. */
function fakeFetch(routes: Record<string, Handler | Handler[]>) {
  const calls: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname.replace(/^\/api\/v1/, "");
    const key = `${init?.method ?? "GET"} ${path}`;
    calls.push(key);
    const route = routes[key];
    const handler = Array.isArray(route) ? (route.length > 1 ? route.shift() : route[0]) : route;
    if (!handler) throw new Error(`rota não simulada: ${key}`);
    return handler(init);
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, calls };
}

async function flush() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** Espera a tela chegar a um estado (telas preguiçosas carregam em outro chunk). */
async function until(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i++) await flush();
}

async function render(path: string): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<AdminApp path={path} />));
  await flush();
  return host;
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submitLogin(el: HTMLElement, username: string, password: string) {
  type(el.querySelector('input[name="username"]') as HTMLInputElement, username);
  type(el.querySelector('input[name="password"]') as HTMLInputElement, password);
  act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
  await flush();
}

const text = (el: HTMLElement) => el.textContent ?? "";
const menuLabels = (el: HTMLElement) =>
  [...el.querySelectorAll('nav[aria-label="Menu do painel"] a')].map((a) => a.textContent);

describe("casca do painel", () => {
  it("sem sessão mostra o login; senha errada dá mensagem genérica e limpa a senha", async () => {
    fakeFetch({
      "GET /auth/me": () => json(401, err("unauthenticated")),
      "POST /auth/login": () => json(401, err("unauthenticated", { message: "Usuário ou senha inválidos." })),
    });
    const el = await render("/admin");
    expect(text(el)).toContain("Entrar no painel");
    expect(document.title).toBe("Entrar · Painel");
    expect(document.activeElement).toBe(el.querySelector('input[name="username"]'));

    await submitLogin(el, "admin", "errada");
    expect(text(el)).toContain("Usuário ou senha inválidos.");
    expect((el.querySelector('input[name="password"]') as HTMLInputElement).value).toBe("");
    expect(text(el)).not.toContain("Sua sessão terminou");
  });

  it("login certo abre o painel com nome, perfil e menu de administrador", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": [() => json(401, err("unauthenticated")), () => json(200, me())],
      "POST /auth/login": () =>
        json(200, { user: me().user, csrfToken: "csrf-1", mustChangePassword: false }),
    });
    const el = await render("/admin");
    await submitLogin(el, "admin", "Senha-Correta-2026");

    expect(text(el)).toContain("Olá, Ana Admin");
    expect(text(el)).toContain("(Administrador)");
    expect(menuLabels(el)).toEqual(["Início", "Configurações"]);
    expect(el.querySelector('[aria-current="page"]')?.textContent).toBe("Início");
    const login = fetch.mock.calls.find(
      ([u, i]) => String(u).endsWith("/auth/login") && i?.method === "POST",
    );
    expect(JSON.parse(String(login?.[1]?.body))).toEqual({
      username: "admin",
      password: "Senha-Correta-2026",
    });
  });

  it("bloqueio mostra a contagem regressiva e desativa o botão", async () => {
    fakeFetch({
      "GET /auth/me": () => json(401, err("unauthenticated")),
      "POST /auth/login": () => json(429, err("locked", { retryAfterSeconds: 125 })),
    });
    const el = await render("/admin");
    await submitLogin(el, "admin", "qualquer");

    expect(text(el)).toContain("bloqueado temporariamente");
    expect(text(el)).toContain("Tente novamente em 2 min 05 s");
    expect((el.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it("troca obrigatória esconde o menu e mostra só a tela de senha", async () => {
    fakeFetch({ "GET /auth/me": () => json(200, me({ mustChangePassword: true })) });
    const el = await render("/admin/configuracoes");

    expect(el.querySelector('nav[aria-label="Menu do painel"]')).toBeNull();
    expect(document.title).toBe("Defina uma nova senha · Painel");
    expect(text(el)).toContain("12");
    expect(el.querySelectorAll('input[type="password"]').length).toBeGreaterThanOrEqual(2);
    expect(text(el)).not.toContain("Olá,");
    expect(el.querySelector('a[href="#/admin/senha"]')).toBeNull();
  });

  it("quem não é administrador não vê Configurações nem abre a tela pelo endereço", async () => {
    fakeFetch({
      "GET /auth/me": () =>
        json(
          200,
          me({ isAdmin: false, user: { ...me().user, role: { id: 2, name: "Editor", isSystem: false } } }),
        ),
    });
    const el = await render("/admin/configuracoes");

    expect(menuLabels(el)).toEqual(["Início"]);
    expect(text(el)).toContain("Você não tem permissão para acessar esta tela.");
  });

  it("endereço desconhecido mostra página não encontrada", async () => {
    fakeFetch({ "GET /auth/me": () => json(200, me()) });
    const el = await render("/admin/nao-existe");
    expect(text(el)).toContain("Página não encontrada");
    expect(document.title).toBe("Página não encontrada · Painel");
  });

  it("sair chama o logout com o token CSRF e volta ao login", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "POST /auth/logout": () => new Response(null, { status: 204 }),
    });
    const el = await render("/admin");
    const sair = [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Sair"));
    act(() => sair?.click());
    await flush();

    expect(text(el)).toContain("Entrar no painel");
    expect(text(el)).not.toContain("Sua sessão terminou");
    const logout = fetch.mock.calls.find(([u]) => String(u).endsWith("/auth/logout"));
    expect(new Headers(logout?.[1]?.headers).get("x-csrf-token")).toBe("csrf-1");
  });

  it("sessão que expira no meio do uso volta ao login com aviso", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /settings": () => json(401, err("unauthenticated")),
    });
    const el = await render("/admin/configuracoes");
    await until(() => text(el).includes("Entrar no painel"));
    expect(text(el)).toContain("Entrar no painel");
    expect(text(el)).toContain("Sua sessão terminou. Entre novamente.");
  });
});

describe("configurações", () => {
  const settings = {
    site: { name: "Intranet" },
    security: {
      idleMinutes: 480,
      maxSessionHours: 168,
      maxAttempts: 5,
      lockWindowMinutes: 15,
      minPasswordLength: 12,
    },
    ipRanges: [{ cidr: "10.0.0.0/8", description: "Rede interna" }],
    versions: { site: 1, security: 1, ipRanges: 1 },
    currentIp: "10.1.2.3",
  };

  const byId = (el: HTMLElement, id: string) => el.querySelector(`[id="${id}"]`) as HTMLInputElement;
  const submit = async (el: HTMLElement) => {
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await flush();
  };
  const openAccessTab = async (el: HTMLElement) => {
    const tab = [...el.querySelectorAll('[role="tab"]')].find((t) => t.textContent === "Acesso ao painel");
    act(() => {
      tab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    await flush();
  };

  it("envia só o que mudou, com a versão, e recusa valor fora da faixa sem chamar o servidor", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /settings": () => json(200, settings),
      "PATCH /settings/security": () =>
        json(200, { security: { ...settings.security, idleMinutes: 60 }, version: 2 }),
    });
    const el = await render("/admin/configuracoes");
    await until(() => !!byId(el, "idleMinutes"));

    type(byId(el, "maxAttempts"), "50");
    await submit(el);
    expect(text(el)).toContain("Informe um número inteiro de 3 a 10.");
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith("/settings/security"))).toBe(false);

    type(byId(el, "maxAttempts"), "5");
    type(byId(el, "idleMinutes"), "60");
    await submit(el);
    const patch = fetch.mock.calls.find(([u]) => String(u).endsWith("/settings/security"));
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ idleMinutes: 60, version: 1 });
    expect(document.body.textContent).toContain("Parâmetros de segurança salvos");
  });

  it("faixas: mostra o IP atual, valida o CIDR e exibe a recusa de auto-bloqueio", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /settings": () => json(200, settings),
      "PUT /settings/ip-ranges": () =>
        json(
          409,
          err("conflict", { reason: "self_lockout", message: "Seu endereço 10.1.2.3 ficaria fora." }),
        ),
    });
    const el = await render("/admin/configuracoes");
    await until(() => !!el.querySelector('[role="tab"]'));
    await openAccessTab(el);
    expect(text(el)).toContain("10.1.2.3");

    type(byId(el, "ranges.0.cidr"), "10.0.0.0/33");
    await submit(el);
    expect(text(el)).toContain("Faixa 1: use o formato");
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith("/settings/ip-ranges"))).toBe(false);

    type(byId(el, "ranges.0.cidr"), "192.168.0.0/16");
    await submit(el);
    expect(text(el)).toContain("Seu endereço 10.1.2.3 ficaria fora.");
    const put = fetch.mock.calls.find(([u]) => String(u).endsWith("/settings/ip-ranges"));
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      ranges: [{ cidr: "192.168.0.0/16", description: "Rede interna" }],
      version: 1,
    });
  });
});
