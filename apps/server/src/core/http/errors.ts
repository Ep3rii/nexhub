import { ERROR_CODES, type ErrorBody, type ErrorCode, type ErrorReason } from "@mi/shared";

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
}

/** Erro de aplicação com o formato `{ code, reason?, message, fields?, ref }` (contracts/api.md). */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly reason: ErrorReason | undefined;
  readonly fields: Record<string, string> | undefined;
  readonly retryAfterSeconds: number | undefined;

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

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
