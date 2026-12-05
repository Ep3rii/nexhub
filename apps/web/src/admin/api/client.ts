import { type ErrorCode, type ErrorReason, errorBodySchema } from "@nexhub/shared";

/**
 * Cliente HTTP tipado do painel (T039): valida respostas com os esquemas do `shared`, envia
 * `X-CSRF-Token` automaticamente e converte erros em `ApiError` com mensagem em pt-BR.
 */

export const API_BASE = "/api/v1";

type ClientCode = ErrorCode | "network" | "bad_response";

/** Mensagens de reserva quando a resposta não traz uma (FR-052: amigáveis, sem detalhes). */
const FALLBACK: Record<ClientCode, string> = {
  validation: "Verifique os dados informados.",
  unauthenticated: "Sua sessão terminou. Entre novamente.",
  forbidden: "Você não tem permissão para esta ação.",
  not_found: "O item não foi encontrado.",
  conflict: "Não foi possível concluir por um conflito com os dados atuais.",
  payload_too_large: "O conteúdo enviado é grande demais.",
  unprocessable: "Não foi possível processar a solicitação.",
  locked: "Muitas tentativas. Aguarde e tente novamente.",
  internal: "Ocorreu um erro inesperado. Tente novamente.",
  maintenance: "O sistema está em manutenção. Tente novamente em instantes.",
  network: "Não foi possível conectar ao servidor. Verifique sua conexão.",
  bad_response: "O servidor enviou uma resposta inesperada. Recarregue a página.",
};

const REASON_MESSAGES: Partial<Record<ErrorReason, string>> = {
  version_mismatch:
    "Outra pessoa alterou este item enquanto você editava. Recarregue para ver a versão atual.",
  busy: "Já há um backup ou uma restauração em andamento. Aguarde terminar.",
};

const STATUS_CODE: Record<number, ErrorCode> = {
  400: "validation",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "payload_too_large",
  422: "unprocessable",
  429: "locked",
  503: "maintenance",
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: ClientCode;
  readonly reason: ErrorReason | undefined;
  readonly fields: Record<string, string> | undefined;
  /**
   * `fields` em **lista** (recusas de conteúdo do site, como `content_invalid` e
   * `contrast_insufficient`, com o caminho do nó; specs/002-site-builder/contracts/api.md).
   */
  readonly issues: unknown[] | undefined;
  /** Outras chaves do objeto `error` (ex.: `theme`, o tema publicado atual; research R25). */
  readonly details: Readonly<Record<string, unknown>> | undefined;
  /** Código de referência a mostrar ao usuário (FR-052). */
  readonly ref: string | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(init: {
    status: number;
    code: ClientCode;
    message: string;
    reason?: ErrorReason | undefined;
    fields?: Record<string, string> | undefined;
    issues?: unknown[] | undefined;
    details?: Record<string, unknown> | undefined;
    ref?: string | undefined;
    retryAfterSeconds?: number | undefined;
  }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.reason = init.reason;
    this.fields = init.fields;
    this.issues = init.issues;
    this.details = init.details;
    this.ref = init.ref;
    this.retryAfterSeconds = init.retryAfterSeconds;
  }
}

interface Schema<T> {
  parse(value: unknown): T;
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  /** 401: sessão inexistente ou expirada → tela de login. */
  onUnauthenticated?: (err: ApiError) => void;
  /** 403 `must_change_password` → tela de troca obrigatória. */
  onMustChangePassword?: (err: ApiError) => void;
  /** 503 `maintenance` → aviso global de manutenção. */
  onMaintenance?: (err: ApiError) => void;
  /** Resposta de sucesso (ex.: para tirar o aviso de manutenção). */
  onSuccess?: () => void;
}

/** Arquivo baixado pela API: conteúdo, nome sugerido pelo servidor e cabeçalhos da resposta. */
export interface DownloadedFile {
  blob: Blob;
  fileName: string | undefined;
  headers: Headers;
}

/** Nome do arquivo em `Content-Disposition` (`filename*=UTF-8''…` tem prioridade). */
export function fileNameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // codificação inválida: tenta o nome simples
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/.exec(header);
  const name = (plain?.[2] ?? plain?.[1])?.trim();
  return name || undefined;
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Token CSRF desta requisição no lugar do da sessão (o pré-sessão do login, T051). */
  csrfToken?: string;
  /**
   * `fetch` com `keepalive`: a requisição continua depois de a aba fechar (salvamento automático
   * na saída, research R25). O navegador limita o corpo a 64 KiB; quem chama confere o tamanho.
   */
  keepalive?: boolean;
}

const KNOWN_ERROR_KEYS = new Set(["code", "reason", "message", "fields", "ref", "retryAfterSeconds"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Resposta de `GET /auth/csrf`: o token pré-sessão (o cookie vem junto, HttpOnly). */
const preSessionCsrfSchema: Schema<{ csrfToken: string }> = {
  parse(value) {
    const token = (value as { csrfToken?: unknown } | null)?.csrfToken;
    if (typeof token !== "string" || token === "") throw new Error("csrfToken ausente");
    return { csrfToken: token };
  },
};

const SAFE = new Set(["GET", "HEAD"]);

export function createApiClient(opts: ApiClientOptions = {}) {
  const base = opts.baseUrl ?? API_BASE;
  const doFetch =
    opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  let csrfToken: string | null = null;

  function url(path: string, query?: RequestOptions["query"]): string {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    }
    const s = qs.toString();
    return `${base}${path}${s ? `?${s}` : ""}`;
  }

  async function toError(res: Response): Promise<ApiError> {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // corpo vazio ou não-JSON (ex.: proxy)
    }
    // `fields` em lista (recusas de conteúdo do site) não cabe no mapa da 001: sai à parte
    const raw = isRecord(body) && isRecord(body.error) ? body.error : undefined;
    const issues = Array.isArray(raw?.fields) ? (raw.fields as unknown[]) : undefined;
    const parsed = errorBodySchema.safeParse(issues && raw ? { error: { ...raw, fields: undefined } } : body);
    // `fromEntries` cria propriedades próprias: uma chave `__proto__` não troca o protótipo
    const extra = Object.entries(raw ?? {}).filter(([k]) => !KNOWN_ERROR_KEYS.has(k));
    const details = extra.length > 0 ? Object.fromEntries(extra) : undefined;
    const retryHeader = Number(res.headers.get("retry-after"));
    if (parsed.success) {
      const e = parsed.data.error;
      return new ApiError({
        status: res.status,
        code: e.code,
        message: (e.reason && REASON_MESSAGES[e.reason]) || e.message || FALLBACK[e.code],
        reason: e.reason,
        fields: e.fields,
        issues,
        details,
        ref: e.ref,
        retryAfterSeconds:
          e.retryAfterSeconds ?? (Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : undefined),
      });
    }
    const code: ClientCode = STATUS_CODE[res.status] ?? (res.status >= 500 ? "internal" : "bad_response");
    return new ApiError({
      status: res.status,
      code,
      message: FALLBACK[code],
      ref: res.headers.get("x-request-id") ?? undefined,
    });
  }

  function notify(err: ApiError) {
    if (err.code === "unauthenticated") {
      csrfToken = null;
      opts.onUnauthenticated?.(err);
    } else if (err.code === "forbidden" && err.reason === "must_change_password") {
      opts.onMustChangePassword?.(err);
    } else if (err.code === "maintenance") {
      opts.onMaintenance?.(err);
    }
  }

  /** Envia a requisição e devolve a resposta de sucesso; erros viram `ApiError`. */
  async function send(
    method: string,
    path: string,
    body: unknown,
    o: RequestOptions,
    accept = "application/json",
  ): Promise<Response> {
    const headers: Record<string, string> = { Accept: accept };
    const raw = body instanceof Blob;
    if (body !== undefined) headers["Content-Type"] = raw ? "application/octet-stream" : "application/json";
    const csrf = o.csrfToken ?? csrfToken;
    if (!SAFE.has(method) && csrf) headers["X-CSRF-Token"] = csrf;
    let res: Response;
    try {
      res = await doFetch(url(path, o.query), {
        method,
        headers,
        credentials: "same-origin",
        cache: "no-store",
        ...(body !== undefined ? { body: raw ? body : JSON.stringify(body) } : {}),
        ...(o.signal ? { signal: o.signal } : {}),
        ...(o.keepalive ? { keepalive: true } : {}),
      });
    } catch (cause) {
      if ((cause as Error)?.name === "AbortError") throw cause;
      throw new ApiError({ status: 0, code: "network", message: FALLBACK.network });
    }
    if (!res.ok) {
      const err = await toError(res);
      notify(err);
      throw err;
    }
    opts.onSuccess?.();
    return res;
  }

  async function request<T>(
    method: string,
    path: string,
    schema: Schema<T> | null,
    body: unknown,
    o: RequestOptions = {},
  ): Promise<T> {
    const res = await send(method, path, body, o);
    if (res.status === 204 || schema === null) return undefined as T;
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new ApiError({ status: res.status, code: "bad_response", message: FALLBACK.bad_response });
    }
    try {
      return schema.parse(json);
    } catch {
      throw new ApiError({
        status: res.status,
        code: "bad_response",
        message: FALLBACK.bad_response,
        ref: res.headers.get("x-request-id") ?? undefined,
      });
    }
  }

  return {
    /** Token recebido em `/auth/login` ou `/auth/me`. */
    setCsrfToken(token: string | null) {
      csrfToken = token;
    },
    /**
     * Busca um token CSRF pré-sessão novo (`GET /auth/csrf`, T051; research R15a). O login chama
     * logo antes de cada envio: cada chamada troca o par (o cookie anterior deixa de valer).
     */
    preSessionCsrf: async (path = "/auth/csrf"): Promise<string> =>
      (await request("GET", path, preSessionCsrfSchema, undefined)).csrfToken,
    get: <T>(path: string, schema: Schema<T>, o?: RequestOptions) =>
      request("GET", path, schema, undefined, o),
    post: <T>(path: string, body: unknown, schema: Schema<T> | null, o?: RequestOptions) =>
      request("POST", path, schema, body, o),
    put: <T>(path: string, body: unknown, schema: Schema<T> | null, o?: RequestOptions) =>
      request("PUT", path, schema, body, o),
    patch: <T>(path: string, body: unknown, schema: Schema<T> | null, o?: RequestOptions) =>
      request("PATCH", path, schema, body, o),
    delete: (path: string, o?: RequestOptions) => request<void>("DELETE", path, null, undefined, o),
    /** Envia um arquivo como corpo bruto (`PUT`, `application/octet-stream`). */
    upload: <T>(path: string, file: Blob, schema: Schema<T>, o?: RequestOptions) =>
      request("PUT", path, schema, file, o),
    /**
     * Baixa um arquivo (`GET`) para a memória. Diferente de um link `download`, um erro da API
     * vira `ApiError` em vez de ser salvo como arquivo.
     */
    download: async (path: string, o: RequestOptions = {}): Promise<DownloadedFile> => {
      const res = await send("GET", path, undefined, o, "*/*");
      let blob: Blob;
      try {
        blob = await res.blob();
      } catch (cause) {
        if ((cause as Error)?.name === "AbortError") throw cause;
        throw new ApiError({ status: 0, code: "network", message: FALLBACK.network });
      }
      return {
        blob,
        fileName: fileNameFromDisposition(res.headers.get("content-disposition")),
        headers: res.headers,
      };
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** Texto completo para exibir um erro, com o código de referência quando houver. */
export function describeError(err: unknown): { message: string; reference: string | undefined } {
  if (err instanceof ApiError) return { message: err.message, reference: err.ref };
  return { message: FALLBACK.internal, reference: undefined };
}
