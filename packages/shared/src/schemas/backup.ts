import { z } from "zod";
import { backupScheduleSchema } from "./settings.ts";

/** Regra fixa da senha de backup (FR-042a): independe de `security.params.minPasswordLength`. */
export const BACKUP_PASSWORD_MIN_LENGTH = 12;
export const backupPasswordSchema = z
  .string()
  .min(
    BACKUP_PASSWORD_MIN_LENGTH,
    `A senha de backup deve ter no mínimo ${BACKUP_PASSWORD_MIN_LENGTH} caracteres`,
  )
  .max(256);

export const BACKUP_KINDS = ["scheduled", "manual", "safety", "uploaded"] as const;
export const backupKindSchema = z.enum(BACKUP_KINDS);
export type BackupKind = z.infer<typeof backupKindSchema>;

export const backupRunSchema = z.object({
  id: z.number().int(),
  kind: backupKindSchema,
  status: z.enum(["running", "completed", "failed"]),
  fileName: z.string().nullable(),
  sizeBytes: z.number().int().nullable(),
  appVersion: z.string(),
  signature: z.enum(["valid", "unverified"]),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  error: z.string().nullable(),
});
export type BackupRun = z.infer<typeof backupRunSchema>;

export const backupListResponseSchema = z.object({
  items: z.array(backupRunSchema),
  schedule: backupScheduleSchema,
  scheduleVersion: z.number().int(),
  lastSuccessAt: z.string().nullable(),
  alert: z.enum(["last_failed", "stale"]).nullable(),
  /** Há um backup ou uma restauração em andamento. */
  running: z.boolean(),
});
export type BackupListResponse = z.infer<typeof backupListResponseSchema>;

export const backupStartResponseSchema = z.object({ id: z.number().int() });
export const backupUploadResponseSchema = z.object({
  id: z.number().int(),
  signature: z.enum(["valid", "unverified"]),
});
export const restoreStartResponseSchema = z.object({ restoreId: z.string() });
export const backupScheduleResponseSchema = z.object({
  schedule: backupScheduleSchema,
  version: z.number().int(),
});

export const backupScheduleRequestSchema = backupScheduleSchema.extend({
  version: z.number().int().min(1),
});

export const backupPasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: backupPasswordSchema,
});

export const restoreRequestSchema = z.object({
  confirm: z.literal("RESTAURAR", { error: "Digite RESTAURAR para confirmar" }),
  backupPassword: z.string().min(1).max(256),
  acceptUnverified: z.boolean().optional(),
});
export type RestoreRequest = z.infer<typeof restoreRequestSchema>;
