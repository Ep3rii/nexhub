import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { AppError } from "../http/errors.ts";

// research R5: scrypt N=2^17, r=8, p=1 → 128 MiB por hash; maxmem padrão do Node (32 MiB) falha.

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 };
export const SCRYPT_MAXMEM = 256 * 1024 * 1024;
const KEY_LEN = 32;
const SALT_LEN = 16;
/** Limites aceitos ao ler parâmetros guardados ou vindos de arquivo (memória do plano). */
const MAX_N = 2 ** 17;
const MIN_N = 2 ** 14;

export function assertScryptParams({ N, r, p }: ScryptParams): void {
  const powerOfTwo = Number.isInteger(N) && N > 1 && (N & (N - 1)) === 0;
  if (!powerOfTwo || N < MIN_N || N > MAX_N || r !== 8 || p !== 1) {
    throw new Error("Parâmetros de scrypt fora dos limites aceitos");
  }
}

/** Semáforo de 1 hash por vez com fila limitada (research R5). */
export class ScryptQueue {
  #running = false;
  readonly #waiting: Array<() => void> = [];
  readonly maxQueue: number;

  constructor(maxQueue = 20) {
    this.maxQueue = maxQueue;
  }

  get pending(): number {
    return this.#waiting.length + (this.#running ? 1 : 0);
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#running) {
      if (this.#waiting.length >= this.maxQueue) {
        throw new AppError("locked", {
          message: "Muitas tentativas simultâneas. Tente novamente em instantes.",
          retryAfterSeconds: 1,
        });
      }
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
    this.#running = true;
    try {
      return await fn();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running = false;
    }
  }
}

/** Fila única do processo. */
export const scryptQueue = new ScryptQueue();

/** Deriva `keyLen` bytes com scrypt pela fila do processo. */
export function scryptDerive(
  secret: string | Buffer,
  salt: Buffer,
  params: ScryptParams = DEFAULT_SCRYPT,
  keyLen = KEY_LEN,
): Promise<Buffer> {
  assertScryptParams(params);
  return scryptQueue.run(
    () =>
      new Promise<Buffer>((resolve, reject) => {
        scrypt(secret, salt, keyLen, { ...params, maxmem: SCRYPT_MAXMEM }, (err, key) =>
          err ? reject(err) : resolve(key),
        );
      }),
  );
}

/** Formato `scrypt$N$r$p$salt$hash` (data-model `access_users.password_hash`). */
export async function hashPassword(password: string, params: ScryptParams = DEFAULT_SCRYPT): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const key = await scryptDerive(password.normalize("NFKC"), salt, params);
  return ["scrypt", params.N, params.r, params.p, salt.toString("base64url"), key.toString("base64url")].join(
    "$",
  );
}

interface ParsedHash {
  params: ScryptParams;
  salt: Buffer;
  key: Buffer;
}

function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const salt = Buffer.from(parts[4]!, "base64url");
  const key = Buffer.from(parts[5]!, "base64url");
  if (salt.length < 16 || key.length !== KEY_LEN) return null;
  try {
    assertScryptParams({ N, r, p });
  } catch {
    return null;
  }
  return { params: { N, r, p }, salt, key };
}

export interface VerifyResult {
  ok: boolean;
  /** Parâmetros guardados diferem dos atuais: gravar novo hash após login. */
  needsRehash: boolean;
}

export async function verifyPassword(password: string, stored: string): Promise<VerifyResult> {
  const parsed = parseHash(stored);
  if (!parsed) {
    await verifyDummy(password);
    return { ok: false, needsRehash: false };
  }
  const key = await scryptDerive(password.normalize("NFKC"), parsed.salt, parsed.params);
  const ok = timingSafeEqual(key, parsed.key);
  const p = parsed.params;
  const needsRehash =
    ok && (p.N !== DEFAULT_SCRYPT.N || p.r !== DEFAULT_SCRYPT.r || p.p !== DEFAULT_SCRYPT.p);
  return { ok, needsRehash };
}

const DUMMY_SALT = Buffer.from("modelo-intranet-dummy-salt", "utf8");

/**
 * Calcula um hash com o mesmo custo de um login real, para que usuário inexistente ou
 * desativado não seja distinguível pelo tempo de resposta (FR-013).
 */
export async function verifyDummy(password: string): Promise<false> {
  await scryptDerive(password.normalize("NFKC"), DUMMY_SALT, DEFAULT_SCRYPT);
  return false;
}
