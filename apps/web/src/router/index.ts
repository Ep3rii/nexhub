import { useSyncExternalStore } from "react";

/**
 * Roteador por hash mínimo (T036). Caminhos vivem depois do `#` (`#/admin/users/7`), então o
 * servidor só conhece `/` (as rotas do site e do painel não chegam ao servidor).
 */

export type Params = Record<string, string>;

export interface RouteDef<T> {
  /** Ex.: `/`, `/admin/users/:id`, `/admin/*` (curinga captura o resto em `params["*"]`). */
  path: string;
  value: T;
}

export interface Match<T> {
  value: T;
  params: Params;
}

/** Normaliza o hash para um caminho: `#/admin/?x=1` → `/admin`; vazio → `/`. */
export function pathFromHash(hash: string): string {
  let p = hash.startsWith("#") ? hash.slice(1) : hash;
  const q = p.indexOf("?");
  if (q >= 0) p = p.slice(0, q);
  if (!p.startsWith("/")) p = `/${p}`;
  p = p.replace(/\/{2,}/g, "/");
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p;
}

/** Parâmetros de consulta depois do `?` no hash. */
export function queryFromHash(hash: string): URLSearchParams {
  const q = hash.indexOf("?");
  return new URLSearchParams(q >= 0 ? hash.slice(q + 1) : "");
}

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** Casa um caminho com um padrão; `null` se não casar. */
export function matchPath(pattern: string, path: string): Params | null {
  const pp = pattern.split("/").filter(Boolean);
  const ps = path.split("/").filter(Boolean);
  const params: Params = {};
  for (let i = 0; i < pp.length; i++) {
    const seg = pp[i] as string;
    if (seg === "*") {
      const rest = safeDecode(ps.slice(i).join("/"));
      if (rest === null) return null;
      params["*"] = rest;
      return params;
    }
    const value = ps[i];
    if (value === undefined) return null;
    if (seg.startsWith(":")) {
      const decoded = safeDecode(value);
      if (decoded === null || decoded === "") return null;
      params[seg.slice(1)] = decoded;
    } else if (seg !== value) {
      return null;
    }
  }
  return pp.length === ps.length ? params : null;
}

/** Primeira rota que casa, na ordem declarada; `null` = 404. */
export function resolveRoute<T>(routes: RouteDef<T>[], path: string): Match<T> | null {
  for (const r of routes) {
    const params = matchPath(r.path, path);
    if (params) return { value: r.value, params };
  }
  return null;
}

/** `#/admin` e tudo abaixo dele pertencem ao painel (carregado sob demanda). */
export function isAdminPath(path: string): boolean {
  return path === "/admin" || path.startsWith("/admin/");
}

export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  const target = `#${path.startsWith("/") ? path : `/${path}`}`;
  if (opts.replace) {
    history.replaceState(history.state, "", target);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    window.location.hash = target;
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

const getHash = () => window.location.hash;

/** Hash atual (re-renderiza a cada `hashchange`). */
export function useHash(): string {
  return useSyncExternalStore(subscribe, getHash, () => "");
}

/** Caminho atual derivado do hash. */
export function useHashPath(): string {
  return pathFromHash(useHash());
}
