import type { MeResponse } from "@nexhub/shared";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, onTestFinished, vi } from "vitest";
import AdminApp from "./index.tsx";

/** Utilitários dos testes do painel: `fetch` simulado por rota e montagem da casca. */

// o jsdom não tem ResizeObserver (usado pelo Checkbox do Radix para medir o controle)
if (!("ResizeObserver" in globalThis)) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Casca do painel (T067/T069) com `fetch` simulado por rota. */

let root: Root | null = null;
let host: HTMLElement | null = null;

/** Desmonta a tela atual (para reabri-la no mesmo teste). */
export function unmount() {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
}

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

export function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export const err = (code: string, extra: Record<string, unknown> = {}) => ({
  error: { code, message: "Mensagem do servidor.", ref: "ref-1", ...extra },
});

export function me(overrides: Partial<MeResponse> = {}): MeResponse {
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

export type Handler = (init: RequestInit | undefined) => Response | Promise<Response>;

/** `fetch` que responde por `MÉTODO /caminho`; uma rota pode trocar de resposta a cada chamada. */
export function fakeFetch(routes: Record<string, Handler | Handler[]>) {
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

export async function flush() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/**
 * Espera a tela chegar a um estado (telas preguiçosas carregam em outro chunk). O limite é de tempo,
 * não de voltas: com a suíte inteira disputando a máquina, carregar um chunk pode levar segundos.
 */
export async function until(check: () => boolean, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!check() && Date.now() < deadline) await flush();
}

export async function render(path: string): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<AdminApp path={path} />));
  await flush();
  return host;
}

export function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

export async function submitLogin(el: HTMLElement, username: string, password: string) {
  type(el.querySelector('input[name="username"]') as HTMLInputElement, username);
  type(el.querySelector('input[name="password"]') as HTMLInputElement, password);
  act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
  await flush();
}

export const text = (el: HTMLElement) => el.textContent ?? "";
export const menuLabels = (el: HTMLElement) =>
  [...el.querySelectorAll('nav[aria-label="Menu do painel"] a')].map((a) => a.textContent);

/** Captura os downloads feitos por `saveFile` e `saveUrl` (o jsdom não tem `URL.createObjectURL`). */
export function captureDownloads() {
  const saved: { name: string; blob?: Blob; href?: string }[] = [];
  const blobs = new Map<string, Blob>();
  let n = 0;
  const urlStatic = URL as unknown as {
    createObjectURL?: (b: Blob) => string;
    revokeObjectURL?: (u: string) => void;
  };
  const original = { create: urlStatic.createObjectURL, revoke: urlStatic.revokeObjectURL };
  urlStatic.createObjectURL = (b: Blob) => {
    const href = `blob:teste/${++n}`;
    blobs.set(href, b);
    return href;
  };
  urlStatic.revokeObjectURL = (u: string) => {
    blobs.delete(u);
  };
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const blob = blobs.get(this.href);
    if (blob) saved.push({ name: this.download, blob });
    else if (this.download) saved.push({ name: this.download, href: this.getAttribute("href") ?? "" });
  });
  onTestFinished(() => {
    click.mockRestore();
    urlStatic.createObjectURL = original.create;
    urlStatic.revokeObjectURL = original.revoke;
  });
  return saved;
}

export const buttonByText = (label: string, scope: ParentNode = document.body) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
