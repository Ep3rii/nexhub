import { appendFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Chaves cujo valor nunca vai para o log (comparação sem diferenciar maiúsculas, por substring). */
const SENSITIVE = ["password", "senha", "token", "cookie", "secret", "authorization", "passphrase", "seed"];
const MAX_DEPTH = 6;

export function redact(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") return value;
  if (depth > MAX_DEPTH) return "[...]";
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const lower = k.toLowerCase();
    out[k] = SENSITIVE.some((s) => lower.includes(s)) ? "[redigido]" : redact(v, depth + 1);
  }
  return out;
}

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

export interface LoggerOptions {
  level: LogLevel;
  /** Diretório dos arquivos diários; sem ele, só stdout. */
  dir?: string;
  retentionDays?: number;
  stdout?: boolean;
  /** Destino alternativo (testes). */
  sink?: (line: string) => void;
  now?: () => Date;
}

export function createLogger(opts: LoggerOptions, bindings: Record<string, unknown> = {}): Logger {
  const now = opts.now ?? (() => new Date());
  const retention = opts.retentionDays ?? 30;
  if (opts.dir) mkdirSync(opts.dir, { recursive: true });
  let lastPruned = "";

  function prune(day: string) {
    if (!opts.dir || lastPruned === day) return;
    lastPruned = day;
    const limit = new Date(now().getTime() - retention * 86_400_000).toISOString().slice(0, 10);
    for (const f of readdirSync(opts.dir)) {
      const m = /^app-(\d{4}-\d{2}-\d{2})\.log$/.exec(f);
      if (m?.[1] && m[1] < limit) rmSync(join(opts.dir, f), { force: true });
    }
  }

  function write(level: LogLevel, msg: string, data?: Record<string, unknown>) {
    if (ORDER[level] < ORDER[opts.level]) return;
    const at = now();
    const entry = { at: at.toISOString(), level, msg, ...(redact({ ...bindings, ...data }) as object) };
    const line = `${JSON.stringify(entry)}\n`;
    if (opts.sink) opts.sink(line);
    if (opts.stdout ?? !opts.sink) process.stdout.write(line);
    if (opts.dir) {
      const day = at.toISOString().slice(0, 10);
      try {
        appendFileSync(join(opts.dir, `app-${day}.log`), line);
        prune(day);
      } catch {
        // falha de disco não pode derrubar a aplicação
      }
    }
  }

  return {
    debug: (m, d) => write("debug", m, d),
    info: (m, d) => write("info", m, d),
    warn: (m, d) => write("warn", m, d),
    error: (m, d) => write("error", m, d),
    child: (b) => createLogger(opts, { ...bindings, ...b }),
  };
}

/** Logger que descarta tudo (testes). */
export const silentLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child: () => silentLogger,
};
