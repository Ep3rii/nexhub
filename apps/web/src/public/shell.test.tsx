/**
 * Testes do casco público (T106): rotas, destino de volta seguro, título da aba, contêiner
 * `nx-site`, "Pular para o conteúdo", foco no `<main>` a cada navegação e `/public/chrome`
 * buscado de novo a cada navegação (FR-037, FR-040, FR-042; research R20).
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicApp, resolvePublicRoute, safeReturnPath } from "./index.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("resolvePublicRoute", () => {
  it("casa as rotas do casco e manda o resto para 404", () => {
    expect(resolvePublicRoute("/")).toEqual({ kind: "home" });
    expect(resolvePublicRoute("/p/servicos")).toEqual({ kind: "page", slug: "servicos" });
    expect(resolvePublicRoute("/entrar")).toEqual({ kind: "login" });
    expect(resolvePublicRoute("/trocar-senha")).toEqual({ kind: "change-password" });
    for (const p of ["/p", "/p/Servicos", "/p/a", "/p/x--y", "/p/servicos/mais", "/qualquer", "/p/%E0"]) {
      expect(resolvePublicRoute(p)).toEqual({ kind: "not-found" });
    }
  });
});

describe("safeReturnPath", () => {
  it("só aceita a página inicial ou uma página do site", () => {
    expect(safeReturnPath(null)).toBe("/");
    expect(safeReturnPath("/")).toBe("/");
    expect(safeReturnPath("/p/rh")).toBe("/p/rh");
    for (const v of [
      "/admin",
      "//evil.example",
      "https://evil.example",
      "/p/rh?x=1",
      "/p/RH",
      "/entrar",
      "",
    ]) {
      expect(safeReturnPath(v)).toBe("/");
    }
  });
});

// ---------------------------------------------------------------- casco montado

type Reply = { status: number; body: unknown };
const calls: string[] = [];
let replies: Record<string, Reply>;

function respond(url: string): Response {
  const path = url.replace(/^\/api\/v1/, "");
  calls.push(path);
  const r = replies[path] ?? { status: 404, body: { error: { code: "not_found" } } };
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: { "Content-Type": "application/json" },
  });
}

const roots: Root[] = [];
const hosts: HTMLElement[] = [];

async function mount(path: string): Promise<{ host: HTMLElement; rerender: (p: string) => Promise<void> }> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  hosts.push(host);
  await act(async () => root.render(<PublicApp path={path} />));
  await flush();
  return {
    host,
    rerender: async (p: string) => {
      await act(async () => root.render(<PublicApp path={p} />));
      await flush();
    },
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

beforeEach(() => {
  calls.length = 0;
  localStorage.clear();
  replies = {
    "/public/site": { status: 200, body: { name: "Portal Exemplo" } },
    "/public/auth/session": { status: 200, body: { authenticated: false } },
    "/public/chrome": {
      status: 200,
      body: {
        nav: [],
        header: null,
        footer: null,
        styles: { theme: null, header: null, footer: null },
        loginAvailable: false,
        session: null,
      },
    },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => respond(url)),
  );
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  for (const host of hosts.splice(0)) host.remove();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("PublicApp", () => {
  it("rota desconhecida: casco com nx-site, pular para o conteúdo, 404 e título da aba", async () => {
    window.location.hash = "#/qualquer";
    const { host } = await mount("/qualquer");
    const site = host.querySelector(".nx-site");
    expect(site).not.toBeNull();
    const skip = host.querySelector<HTMLAnchorElement>("a.nx-skip");
    expect(skip?.textContent).toBe("Pular para o conteúdo");
    const main = host.querySelector("main");
    expect(main?.getAttribute("tabindex")).toBe("-1");
    expect(main?.querySelector("h1")?.textContent).toBe("Página não encontrada");
    expect(document.title).toBe("Página não encontrada — Portal Exemplo");
    expect(localStorage.getItem("nexhub.site.name")).toBe("Portal Exemplo");

    act(() => skip?.click());
    expect(document.activeElement).toBe(main);
    expect(window.location.hash).toBe("#/qualquer");
  });

  it("página publicada: título da aba com o da página; chrome buscado de novo a cada navegação", async () => {
    replies["/public/pages/home"] = {
      status: 200,
      body: {
        page: {
          id: 1,
          slug: "inicio",
          title: "Início",
          loginOnly: false,
          isHome: true,
          doc: null,
          styles: {},
        },
      },
    };
    replies["/public/pages/contato"] = {
      status: 200,
      body: {
        page: {
          id: 2,
          slug: "contato",
          title: "Contato",
          loginOnly: false,
          isHome: false,
          doc: null,
          styles: {},
        },
      },
    };
    window.location.hash = "#/";
    const { host, rerender } = await mount("/");
    expect(document.title).toBe("Início — Portal Exemplo");
    const chromeCalls = () => calls.filter((c) => c === "/public/chrome").length;
    const before = chromeCalls();
    expect(before).toBeGreaterThanOrEqual(1);

    await act(async () => {
      window.location.hash = "#/p/contato";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await rerender("/p/contato");
    expect(chromeCalls()).toBeGreaterThan(before);
    expect(host.querySelector("main h1")?.textContent).toBe("Contato");
    expect(document.title).toBe("Contato — Portal Exemplo");
    expect(document.activeElement).toBe(host.querySelector("main"));
  });

  it("login desligado: #/entrar mostra 'Página não encontrada'", async () => {
    window.location.hash = "#/entrar";
    const { host } = await mount("/entrar");
    expect(host.querySelector("main h1")?.textContent).toBe("Página não encontrada");
  });

  it("login ligado: #/entrar mostra o formulário e o link Entrar aparece no cabeçalho", async () => {
    (replies["/public/chrome"]?.body as { loginAvailable: boolean }).loginAvailable = true;
    window.location.hash = "#/entrar";
    const { host } = await mount("/entrar");
    expect(host.querySelector("main h1")?.textContent).toBe("Entrar no site");
    expect(host.querySelector('input[autocomplete="username"]')).not.toBeNull();
    expect(host.querySelector('input[autocomplete="current-password"]')).not.toBeNull();
    expect(document.title).toBe("Entrar no site — Portal Exemplo");
    const entrar = [...host.querySelectorAll("header a")].find((a) => a.textContent === "Entrar");
    expect(entrar?.getAttribute("href")).toBe("#/entrar?volta=%2F");
  });
});
