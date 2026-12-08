/**
 * Cliente HTTP do site público (T106; contracts/api.md, "Site público" e "Login no site público";
 * research R15, R15a, R16).
 *
 * Fica no bundle do casco: sem Zod e sem nada do painel (`bundle.test.ts`). As respostas são
 * conferidas à mão, só no que o casco usa; o resto (documentos, menu) segue **não confiável** e é
 * conferido de novo por quem exibe (`renderDoc`, `Nav`). Erros viram `PublicApiError`, com o
 * `code`/`reason` do formato de erro da 001; a mensagem exibida vem sempre de
 * `siteMessages` (lista fechada, SC-003), nunca do servidor, exceto a da política de senha.
 */

export const API_BASE = "/api/v1";

/** Códigos de erro tratados pelo casco (os da 001 mais os do cliente). */
export type PublicErrorCode =
  | "validation"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "locked"
  | "maintenance"
  | "internal"
  | "network"
  | "bad_response";

const STATUS_CODE: Record<number, PublicErrorCode> = {
  400: "validation",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  429: "locked",
  503: "maintenance",
};

export class PublicApiError extends Error {
  readonly status: number;
  readonly code: PublicErrorCode;
  readonly reason: string | undefined;
  readonly retryAfterSeconds: number | undefined;
  /** Mensagem do servidor (usada só onde o texto depende de um valor, como a política de senha). */
  readonly serverMessage: string | undefined;

  constructor(init: {
    status: number;
    code: PublicErrorCode;
    reason?: string | undefined;
    retryAfterSeconds?: number | undefined;
    serverMessage?: string | undefined;
  }) {
    super(init.reason ? `${init.code}/${init.reason}` : init.code);
    this.name = "PublicApiError";
    this.status = init.status;
    this.code = init.code;
    this.reason = init.reason;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.serverMessage = init.serverMessage;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

async function toError(res: Response): Promise<PublicApiError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // corpo vazio ou não-JSON (ex.: proxy)
  }
  const e = isObject(body) && isObject(body.error) ? body.error : {};
  const header = Number(res.headers.get("retry-after"));
  const retry =
    typeof e.retryAfterSeconds === "number" && Number.isFinite(e.retryAfterSeconds) && e.retryAfterSeconds > 0
      ? e.retryAfterSeconds
      : Number.isFinite(header) && header > 0
        ? header
        : undefined;
  return new PublicApiError({
    status: res.status,
    code: STATUS_CODE[res.status] ?? (res.status >= 500 ? "internal" : "bad_response"),
    reason: str(e.reason),
    retryAfterSeconds: retry,
    serverMessage: str(e.message),
  });
}

interface SendOptions {
  body?: unknown;
  csrfToken?: string | undefined;
  signal?: AbortSignal | undefined;
  /** Sem o cookie da sessão: a resposta é a de um visitante sem login. */
  anonymous?: boolean | undefined;
}

async function send(method: "GET" | "POST", path: string, o: SendOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (o.body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && o.csrfToken) headers["X-CSRF-Token"] = o.csrfToken;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: o.anonymous ? "omit" : "same-origin",
      cache: "no-store",
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
      ...(o.signal ? { signal: o.signal } : {}),
    });
  } catch (cause) {
    if ((cause as Error)?.name === "AbortError") throw cause;
    throw new PublicApiError({ status: 0, code: "network" });
  }
  if (!res.ok) throw await toError(res);
  return res;
}

async function json(res: Response): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new PublicApiError({ status: res.status, code: "bad_response" });
  }
  if (!isObject(body)) throw new PublicApiError({ status: res.status, code: "bad_response" });
  return body;
}

/** `GET` de dados públicos conferidos por quem exibe (bloco Diretório). */
export async function fetchPublicJson(
  path: string,
  options: Pick<SendOptions, "signal" | "anonymous">,
): Promise<Record<string, unknown>> {
  return json(await send("GET", path, options));
}

const bad = (status: number) => new PublicApiError({ status, code: "bad_response" });

// ---------------------------------------------------------------- nome do site

/** `GET /public/site` → nome do site (FR-026); `null` se vier vazio. */
export async function fetchSiteName(signal?: AbortSignal): Promise<string | null> {
  const body = await json(await send("GET", "/public/site", { signal }));
  const name = typeof body.name === "string" ? body.name.trim() : "";
  return name || null;
}

// ---------------------------------------------------------------- casco: menu, cabeçalho, rodapé

/** Endereços das folhas geradas (`/site-css/…`); o formato é conferido por `styles.ts`. */
export interface ChromeStyles {
  theme: string | null;
  header: string | null;
  footer: string | null;
}

export interface Chrome {
  /** `NavItemPublic[]`, não confiável (conferido pelo `Nav`). */
  nav: unknown;
  /** Documentos não confiáveis (conferidos pelo `renderDoc`). */
  header: unknown;
  footer: unknown;
  styles: ChromeStyles;
  loginAvailable: boolean;
  session: { displayName: string } | null;
}

const sheet = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** `GET /public/chrome` (buscado ao carregar e a cada navegação; FR-037, SC-002). */
export async function fetchChrome(signal?: AbortSignal): Promise<Chrome> {
  const res = await send("GET", "/public/chrome", { signal });
  const body = await json(res);
  const styles = isObject(body.styles) ? body.styles : {};
  const session =
    isObject(body.session) && typeof body.session.displayName === "string"
      ? { displayName: body.session.displayName }
      : null;
  return {
    nav: Array.isArray(body.nav) ? body.nav : [],
    header: body.header ?? null,
    footer: body.footer ?? null,
    styles: { theme: sheet(styles.theme), header: sheet(styles.header), footer: sheet(styles.footer) },
    loginAvailable: body.loginAvailable === true,
    session,
  };
}

// ---------------------------------------------------------------- páginas

export interface PublicPage {
  id: number;
  slug: string;
  title: string;
  loginOnly: boolean;
  isHome: boolean;
  /** Documento resolvido, não confiável (conferido pelo `renderDoc`). */
  doc: unknown;
  styles: { page: string | null };
}

/**
 * `GET /public/pages/home` (com `slug = null`) ou `GET /public/pages/:slug`. `404` para
 * inexistente, rascunho e despublicada; `401 login_required` ou `must_change_password` para a
 * página restrita (FR-037a, FR-038).
 */
export async function fetchPage(slug: string | null, signal?: AbortSignal): Promise<PublicPage> {
  const path = slug === null ? "/public/pages/home" : `/public/pages/${encodeURIComponent(slug)}`;
  const res = await send("GET", path, { signal });
  const body = await json(res);
  const p = body.page;
  if (!isObject(p) || typeof p.id !== "number" || typeof p.slug !== "string" || typeof p.title !== "string") {
    throw bad(res.status);
  }
  const styles = isObject(p.styles) ? p.styles : {};
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    loginOnly: p.loginOnly === true,
    isHome: p.isHome === true,
    doc: p.doc ?? null,
    styles: { page: sheet(styles.page) },
  };
}

// ---------------------------------------------------------------- login do site

export type SessionInfo =
  | { authenticated: false }
  | { authenticated: true; displayName: string; csrfToken: string; mustChangePassword: boolean };

/** `GET /public/auth/session` (sempre ativa; nunca traz permissões, id ou perfil). */
export async function fetchSession(signal?: AbortSignal): Promise<SessionInfo> {
  const res = await send("GET", "/public/auth/session", { signal });
  const body = await json(res);
  if (body.authenticated !== true) return { authenticated: false };
  if (typeof body.displayName !== "string" || typeof body.csrfToken !== "string") throw bad(res.status);
  return {
    authenticated: true,
    displayName: body.displayName,
    csrfToken: body.csrfToken,
    mustChangePassword: body.mustChangePassword === true,
  };
}

/**
 * `GET /public/auth/csrf`: token pré-sessão novo (R15a). Chamado logo antes de cada envio do
 * login; cada chamada troca o par (o cookie anterior deixa de valer).
 */
export async function fetchPreSessionCsrf(): Promise<string> {
  const res = await send("GET", "/public/auth/csrf");
  const token = (await json(res)).csrfToken;
  if (typeof token !== "string" || token === "") throw bad(res.status);
  return token;
}

export interface LoginResult {
  displayName: string;
  csrfToken: string;
  mustChangePassword: boolean;
}

/** `POST /public/auth/login`, com o token pré-sessão buscado na hora (FR-037b). */
export async function login(username: string, password: string): Promise<LoginResult> {
  const csrfToken = await fetchPreSessionCsrf();
  const res = await send("POST", "/public/auth/login", { body: { username, password }, csrfToken });
  const body = await json(res);
  if (typeof body.displayName !== "string" || typeof body.csrfToken !== "string") throw bad(res.status);
  return {
    displayName: body.displayName,
    csrfToken: body.csrfToken,
    mustChangePassword: body.mustChangePassword === true,
  };
}

/** `POST /public/auth/logout` (sempre ativa; exige o token da sessão). */
export async function logout(csrfToken: string): Promise<void> {
  await send("POST", "/public/auth/logout", { csrfToken });
}

/** `POST /public/auth/password`: só a troca obrigatória (sessão `site`). */
export async function changePassword(
  csrfToken: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await send("POST", "/public/auth/password", { body: { currentPassword, newPassword }, csrfToken });
}
