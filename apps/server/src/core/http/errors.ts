import { ERROR_CODES, type ErrorBody, type ErrorCode, type ErrorReason } from "@nexhub/shared";

/** Mensagens padrão em pt-BR por código genérico. */
const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  validation: "Os dados enviados são inválidos.",
  unauthenticated: "Sua sessão expirou ou você não está conectado.",
  forbidden: "Você não tem permissão para esta ação.",
  not_found: "Não encontrado.",
  conflict: "A operação conflita com o estado atual. Recarregue e tente de novo.",
  payload_too_large: "O conteúdo enviado é grande demais.",
  unprocessable: "Não foi possível processar o conteúdo enviado.",
  locked: "Muitas tentativas. Aguarde e tente de novo.",
  internal: "Ocorreu um erro inesperado.",
  maintenance: "O sistema está em manutenção. Tente novamente em instantes.",
};

export interface AppErrorOptions {
  reason?: ErrorReason;
  message?: string;
  fields?: Record<string, string>;
  retryAfterSeconds?: number;
  cause?: unknown;
  /** A recusa já gravou o evento `denied` na auditoria (o tratador central não grava de novo). */
  audited?: boolean;
}

/** Erro de aplicação com o formato `{ code, reason?, message, fields?, ref }` (contracts/api.md). */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly reason: ErrorReason | undefined;
  readonly fields: Record<string, string> | undefined;
  readonly retryAfterSeconds: number | undefined;
  readonly audited: boolean;

  constructor(code: ErrorCode, opts: AppErrorOptions = {}) {
    super(
      opts.message ?? DEFAULT_MESSAGES[code],
      opts.cause === undefined ? undefined : { cause: opts.cause },
    );
    this.name = "AppError";
    this.code = code;
    this.reason = opts.reason;
    this.fields = opts.fields;
    this.retryAfterSeconds = opts.retryAfterSeconds;
    this.audited = opts.audited ?? false;
  }

  get status(): number {
    return ERROR_CODES[this.code];
  }

  toBody(ref: string): ErrorBody {
    return {
      error: {
        code: this.code,
        ...(this.reason ? { reason: this.reason } : {}),
        message: this.message,
        ...(this.fields ? { fields: this.fields } : {}),
        ref,
        ...(this.retryAfterSeconds !== undefined ? { retryAfterSeconds: this.retryAfterSeconds } : {}),
      },
    };
  }
}
