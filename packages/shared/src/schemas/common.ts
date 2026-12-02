import { z } from "zod";

/** Códigos genéricos de erro (contracts/api.md, Convenções). */
export const ERROR_CODES = {
  validation: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  unprocessable: 422,
  locked: 429,
  internal: 500,
  maintenance: 503,
} as const;
export type ErrorCode = keyof typeof ERROR_CODES;
export const errorCodeSchema = z.enum(Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]]);

/** Motivos específicos (enum fechado nesta fase). */
export const ERROR_REASONS = [
  "version_mismatch",
  "last_admin",
  "role_in_use",
  "area_in_use",
  "self_lockout",
  "busy",
  "bad_backup_password",
  "invalid_backup",
  "newer_version",
  "unverified_backup",
  "password_policy",
  "must_change_password",
] as const;
export const errorReasonSchema = z.enum(ERROR_REASONS);
export type ErrorReason = z.infer<typeof errorReasonSchema>;

export const errorBodySchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    reason: errorReasonSchema.optional(),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
    ref: z.string(),
    retryAfterSeconds: z.number().int().nonnegative().optional(),
  }),
});
export type ErrorBody = z.infer<typeof errorBodySchema>;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  });
}

export const versionSchema = z.number().int().min(1);
