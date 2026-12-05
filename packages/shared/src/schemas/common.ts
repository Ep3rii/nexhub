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

/**
 * Motivos específicos (enum fechado). Os da 001 e, depois, os "`reason` novos" da 002
 * (specs/002-site-builder/contracts/api.md, Convenções novas). O `code` não muda.
 */
export const ERROR_REASONS = [
  // 001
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
  // 002 — site
  "slug_taken",
  "slug_reserved",
  "slug_locked",
  "is_home",
  "home_login_only",
  "rev_mismatch",
  "review_state",
  "content_invalid",
  "content_limits",
  "contrast_insufficient",
  "contrast_image_overlay",
  "section_root",
  "limit_reached",
  "unsupported_type",
  "image_dimensions",
  "image_animated",
  "image_corrupt",
  "image_in_use",
  "login_required",
  "template_not_found",
  // 002 — autenticação
  "csrf",
  "site_login_disabled",
  // 002 — diretório
  "category_in_use",
  "category_kind",
  "department_cycle",
  "acronym_taken",
  "name_taken",
  "csv_invalid",
  "csv_too_large",
  "plan_changed",
  "order_mismatch",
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
