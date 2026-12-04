import { z } from "zod";
import { pageSchema, paginationQuerySchema } from "./common.ts";

// Auditoria (contracts/api.md "Auditoria", FR-030–032, data-model.md `audit_events`).

export const AUDIT_OUTCOMES = ["success", "denied", "error"] as const;
export const auditOutcomeSchema = z.enum(AUDIT_OUTCOMES);
export type AuditOutcome = z.infer<typeof auditOutcomeSchema>;

/** Máximo de linhas do CSV exportado. */
export const AUDIT_EXPORT_MAX_ROWS = 100_000;
/** Dias de retenção (FR-031). */
export const AUDIT_RETENTION_DAYS = 365;

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** Filtros: período em ISO 8601 (`from` inclusivo, `to` exclusivo), usuário, ação, recurso, resultado. */
export const auditFilterSchema = z
  .object({
    from: z.preprocess(blankToUndefined, z.iso.datetime({ offset: true }).optional()),
    to: z.preprocess(blankToUndefined, z.iso.datetime({ offset: true }).optional()),
    userId: z.preprocess(blankToUndefined, z.coerce.number().int().positive().optional()),
    action: z.preprocess(blankToUndefined, z.string().trim().max(120).optional()),
    resource: z.preprocess(blankToUndefined, z.string().trim().max(120).optional()),
    outcome: z.preprocess(blankToUndefined, auditOutcomeSchema.optional()),
  })
  // compara instantes: com fusos diferentes, a ordem do texto não é a ordem do tempo
  .refine((f) => !f.from || !f.to || Date.parse(f.from) < Date.parse(f.to), {
    message: "O fim do período deve ser depois do início.",
    path: ["to"],
  });
export type AuditFilter = z.infer<typeof auditFilterSchema>;

export const auditQuerySchema = z.intersection(auditFilterSchema, paginationQuerySchema);
export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditEventSchema = z.object({
  id: z.number().int(),
  at: z.string(),
  userId: z.number().int().nullable(),
  username: z.string(),
  ip: z.string(),
  action: z.string(),
  resource: z.string(),
  itemId: z.string().nullable(),
  outcome: auditOutcomeSchema,
  summary: z.record(z.string(), z.unknown()),
});
export type AuditEventDto = z.infer<typeof auditEventSchema>;

export const auditPageSchema = pageSchema(auditEventSchema);
export type AuditPage = z.infer<typeof auditPageSchema>;

/** Valores existentes para os filtros da tela. */
export const auditFacetsSchema = z.object({
  actions: z.array(z.string()),
  resources: z.array(z.string()),
  users: z.array(z.object({ id: z.number().int(), username: z.string() })),
});
export type AuditFacets = z.infer<typeof auditFacetsSchema>;
