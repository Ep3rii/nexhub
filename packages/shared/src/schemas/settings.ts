import { z } from "zod";

// Esquemas de `system_settings.value` (data-model.md, chaves e faixas). Chave desconhecida é recusada.

export const siteNameSchema = z
  .string()
  .trim()
  .min(1, "Informe o nome do site.")
  .max(120, "Use no máximo 120 caracteres.");

/** `PATCH /settings/site` (US6, T106). */
export const sitePatchSchema = z.object({ name: siteNameSchema, version: z.number().int().min(1) }).strict();
export const sitePatchResponseSchema = z.object({
  site: z.object({ name: z.string() }),
  version: z.number().int(),
});
/** `GET /public/site` (FR-060): só o nome, nada interno. */
export const publicSiteSchema = z.object({ name: z.string() });

export const securityParamsSchema = z.object({
  idleMinutes: z.number().int().min(15).max(1440).default(480),
  maxSessionHours: z.number().int().min(1).max(720).default(168),
  maxAttempts: z.number().int().min(3).max(10).default(5),
  lockWindowMinutes: z.number().int().min(5).max(60).default(15),
  minPasswordLength: z.number().int().min(10).max(64).default(12),
});
export type SecurityParams = z.infer<typeof securityParamsSchema>;
export const DEFAULT_SECURITY_PARAMS: SecurityParams = securityParamsSchema.parse({});

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** Validação sintática de CIDR IPv4/IPv6 (a avaliação fica no servidor). */
export function isCidr(value: string): boolean {
  const [addr, prefix, extra] = value.split("/");
  if (!addr || prefix === undefined || extra !== undefined || !/^\d{1,3}$/.test(prefix)) return false;
  const bits = Number(prefix);
  if (IPV4.test(addr)) return bits <= 32;
  if (!/^[0-9a-fA-F:]+$/.test(addr) || !addr.includes(":")) return false;
  const doubles = addr.split("::").length - 1;
  if (doubles > 1) return false;
  const groups = addr.split(":").filter((g) => g !== "");
  if (groups.some((g) => g.length > 4)) return false;
  if (doubles === 0 ? groups.length !== 8 : groups.length > 7) return false;
  return bits <= 128;
}

export const ipRangeSchema = z.object({
  cidr: z.string().trim().refine(isCidr, "Faixa CIDR inválida"),
  description: z.string().trim().max(120).default(""),
});
export const ipRangesSchema = z.array(ipRangeSchema).min(1, "Informe ao menos uma faixa").max(200);
export type IpRange = z.infer<typeof ipRangeSchema>;
export const DEFAULT_IP_RANGES: IpRange[] = [
  { cidr: "127.0.0.0/8", description: "Este servidor (IPv4)" },
  { cidr: "::1/128", description: "Este servidor (IPv6)" },
  { cidr: "10.0.0.0/8", description: "Rede privada" },
  { cidr: "172.16.0.0/12", description: "Rede privada" },
  { cidr: "192.168.0.0/16", description: "Rede privada" },
  { cidr: "fc00::/7", description: "Rede privada IPv6" },
];

export const backupScheduleSchema = z.object({
  enabled: z.boolean().default(true),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário no formato HH:MM")
    .default("02:00"),
  retentionDays: z.number().int().min(1).max(365).default(14),
});
export type BackupSchedule = z.infer<typeof backupScheduleSchema>;

const b64 = z.string().regex(/^[A-Za-z0-9+/_-]+={0,2}$/, "base64 inválido");

/** Chave cifrada por senha (backup-format.md, `WrappedKey`). */
export const wrappedKeySchema = z.object({
  kdf: z.object({
    name: z.literal("scrypt"),
    salt: b64,
    N: z
      .number()
      .int()
      .min(2 ** 14)
      .max(2 ** 17),
    r: z.literal(8),
    p: z.literal(1),
  }),
  nonce: b64,
  ciphertext: b64,
  tag: b64,
});
export type WrappedKey = z.infer<typeof wrappedKeySchema>;

export const backupKeyringSchema = z.object({
  currentKeyId: z.string().min(1),
  keys: z
    .array(
      z.object({
        keyId: z.string().min(1),
        publicKey: b64,
        createdAt: z.string(),
        exportWrap: wrappedKeySchema,
      }),
    )
    .min(1),
  vault: wrappedKeySchema,
});
export type BackupKeyring = z.infer<typeof backupKeyringSchema>;

export const jobsLastRunSchema = z.record(z.string(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

/** Registro fechado de chaves de configuração. */
export const settingSchemas = {
  "site.name": siteNameSchema,
  "security.params": securityParamsSchema,
  "access.ipRanges": ipRangesSchema,
  "backup.schedule": backupScheduleSchema,
  "backup.keyring": backupKeyringSchema,
  "jobs.lastRun": jobsLastRunSchema,
} as const;
export type SettingKey = keyof typeof settingSchemas;
export type SettingValue<K extends SettingKey> = z.infer<(typeof settingSchemas)[K]>;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(settingSchemas, key);
}

/** Padrões das chaves que têm valor inicial. */
export const settingDefaults: Partial<{ [K in SettingKey]: SettingValue<K> }> = {
  "site.name": "Modelo Intranet",
  "security.params": DEFAULT_SECURITY_PARAMS,
  "access.ipRanges": DEFAULT_IP_RANGES,
  "backup.schedule": backupScheduleSchema.parse({}),
  "jobs.lastRun": {},
};

// ------------------------------------------------------------------ requisições do painel

/** `PATCH /settings/security`: só os campos enviados mudam; limites de FR-016a. */
export const securityPatchSchema = z
  .object({
    idleMinutes: z.number().int().min(15).max(1440).optional(),
    maxSessionHours: z.number().int().min(1).max(720).optional(),
    maxAttempts: z.number().int().min(3).max(10).optional(),
    lockWindowMinutes: z.number().int().min(5).max(60).optional(),
    minPasswordLength: z.number().int().min(10).max(64).optional(),
    version: z.number().int().min(1),
  })
  .strict();
export type SecurityPatch = z.infer<typeof securityPatchSchema>;

/** `PUT /settings/ip-ranges` (FR-010b). */
export const ipRangesPutSchema = z
  .object({
    ranges: ipRangesSchema,
    version: z.number().int().min(1),
  })
  .strict();
export type IpRangesPut = z.infer<typeof ipRangesPutSchema>;

export const settingsResponseSchema = z.object({
  site: z.object({ name: z.string() }),
  security: securityParamsSchema,
  ipRanges: ipRangesSchema,
  versions: z.object({ site: z.number().int(), security: z.number().int(), ipRanges: z.number().int() }),
  /** IP de quem está vendo, para o aviso de auto-bloqueio no editor de faixas. */
  currentIp: z.string(),
});
export type SettingsResponse = z.infer<typeof settingsResponseSchema>;

export const securityPatchResponseSchema = z.object({
  security: securityParamsSchema,
  version: z.number().int(),
});
export const ipRangesPutResponseSchema = z.object({ ipRanges: ipRangesSchema, version: z.number().int() });
