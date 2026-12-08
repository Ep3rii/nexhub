import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { parseEnv } from "node:util";
import { isCidr } from "@nexhub/shared";
import { z } from "zod";

// Contrato: specs/001-platform-foundation/contracts/config.md

const secret32 = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "deve ter 32 bytes em base64url (43 caracteres)");

const port = z.coerce.number().int().min(1).max(65535);

const originSchema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    try {
      const u = new URL(v);
      if ((u.protocol !== "http:" && u.protocol !== "https:") || u.pathname !== "/" || u.search || u.hash) {
        throw new Error();
      }
      return u.origin;
    } catch {
      ctx.addIssue({ code: "custom", message: "deve ser uma origem como https://nexhub.org.local" });
      return z.NEVER;
    }
  });

const envSchema = z
  .object({
    NEXHUB_DATA_DIR: z.string().min(1).default("./data"),
    NEXHUB_HOST: z.string().min(1).default("0.0.0.0"),
    NEXHUB_PORT: port.default(8020),
    NEXHUB_TRANSPORT: z.enum(["http", "https", "proxy"], { error: "deve ser http, https ou proxy" }),
    NEXHUB_TLS_PFX: z.string().optional(),
    NEXHUB_TLS_PFX_PASSPHRASE: z.string().optional(),
    NEXHUB_TLS_CERT: z.string().optional(),
    NEXHUB_TLS_KEY: z.string().optional(),
    NEXHUB_HTTP_REDIRECT_PORT: z.preprocess((v) => (v === "" ? undefined : v), port.optional()),
    NEXHUB_TRUSTED_PROXIES: z
      .string()
      .default("")
      .transform((v) =>
        v
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      )
      .refine((list) => list.every(isCidr), "lista CIDR inválida"),
    NEXHUB_PUBLIC_ORIGIN: originSchema,
    NEXHUB_SESSION_SECRET: secret32,
    NEXHUB_BACKUP_SIGNING_SEED: secret32,
    NEXHUB_LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    NEXHUB_UPLOAD_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(1024 * 1024)
      .default(10 * 1024 ** 3),
    // fase 002: limite de envio de imagem do site (contracts/config.md da 001), 1 a 20 MiB
    NEXHUB_IMAGE_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(1024 * 1024)
      .max(20 * 1024 * 1024)
      .default(5 * 1024 * 1024),
  })
  .superRefine((e, ctx) => {
    if (e.NEXHUB_TRANSPORT === "https") {
      const pfx = Boolean(e.NEXHUB_TLS_PFX);
      const pem = Boolean(e.NEXHUB_TLS_CERT) || Boolean(e.NEXHUB_TLS_KEY);
      if (pfx === pem || (pem && !(e.NEXHUB_TLS_CERT && e.NEXHUB_TLS_KEY))) {
        ctx.addIssue({
          code: "custom",
          path: ["NEXHUB_TLS_PFX"],
          message: "em https, informe NEXHUB_TLS_PFX ou o par NEXHUB_TLS_CERT/NEXHUB_TLS_KEY",
        });
      }
    }
    if (e.NEXHUB_TRANSPORT === "proxy" && e.NEXHUB_TRUSTED_PROXIES.length === 0) {
      ctx.addIssue({ code: "custom", path: ["NEXHUB_TRUSTED_PROXIES"], message: "obrigatório em proxy" });
    }
    if (e.NEXHUB_HTTP_REDIRECT_PORT !== undefined && e.NEXHUB_TRANSPORT !== "https") {
      ctx.addIssue({ code: "custom", path: ["NEXHUB_HTTP_REDIRECT_PORT"], message: "só vale em https" });
    }
  });

export interface Config {
  dataDir: string;
  host: string;
  port: number;
  transport: "http" | "https" | "proxy";
  tls: { pfx?: string; passphrase?: string; cert?: string; key?: string };
  httpRedirectPort?: number;
  trustedProxies: string[];
  publicOrigin: string;
  /** Requisição "segura" (contracts/api.md): https, ou proxy com origem pública https. */
  secure: boolean;
  sessionSecret: string;
  backupSigningSeed: string;
  logLevel: "debug" | "info" | "warn" | "error";
  uploadMaxBytes: number;
  /** Fase 002: limite de envio de imagem do site (`NEXHUB_IMAGE_MAX_BYTES`). */
  imageMaxBytes: number;
}

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Configuração inválida:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

/** Valida as variáveis e devolve a configuração tipada. Caminhos relativos partem de `baseDir`. */
export function parseConfig(env: Record<string, string | undefined>, baseDir: string): Config {
  const picked: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith("NEXHUB_") && v !== undefined) picked[k] = v;
  }
  const result = envSchema.safeParse(picked);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((i) => `${i.path.join(".") || "(geral)"}: ${i.message}`));
  }
  const e = result.data;
  const abs = (p: string | undefined) => (p === undefined || isAbsolute(p) ? p : resolve(baseDir, p));
  const dataDir = abs(e.NEXHUB_DATA_DIR)!;
  const tlsPath = (p: string | undefined) =>
    p === undefined ? undefined : isAbsolute(p) ? p : resolve(baseDir, p);
  return {
    dataDir,
    host: e.NEXHUB_HOST,
    port: e.NEXHUB_PORT,
    transport: e.NEXHUB_TRANSPORT,
    tls: {
      ...(e.NEXHUB_TLS_PFX ? { pfx: tlsPath(e.NEXHUB_TLS_PFX) } : {}),
      ...(e.NEXHUB_TLS_PFX_PASSPHRASE ? { passphrase: e.NEXHUB_TLS_PFX_PASSPHRASE } : {}),
      ...(e.NEXHUB_TLS_CERT ? { cert: tlsPath(e.NEXHUB_TLS_CERT) } : {}),
      ...(e.NEXHUB_TLS_KEY ? { key: tlsPath(e.NEXHUB_TLS_KEY) } : {}),
    },
    ...(e.NEXHUB_HTTP_REDIRECT_PORT !== undefined ? { httpRedirectPort: e.NEXHUB_HTTP_REDIRECT_PORT } : {}),
    trustedProxies: e.NEXHUB_TRUSTED_PROXIES,
    publicOrigin: e.NEXHUB_PUBLIC_ORIGIN,
    secure:
      e.NEXHUB_TRANSPORT === "https" ||
      (e.NEXHUB_TRANSPORT === "proxy" && e.NEXHUB_PUBLIC_ORIGIN.startsWith("https://")),
    sessionSecret: e.NEXHUB_SESSION_SECRET,
    backupSigningSeed: e.NEXHUB_BACKUP_SIGNING_SEED,
    logLevel: e.NEXHUB_LOG_LEVEL,
    uploadMaxBytes: e.NEXHUB_UPLOAD_MAX_BYTES,
    imageMaxBytes: e.NEXHUB_IMAGE_MAX_BYTES,
  };
}

/** Lê o arquivo `.env` (sem sobrescrever variáveis já definidas no ambiente) e valida. */
export function loadConfig(envFile: string, processEnv = process.env): Config {
  const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
  const merged = { ...fromFile, ...processEnv } as Record<string, string | undefined>;
  return parseConfig(merged, resolve(envFile, ".."));
}
