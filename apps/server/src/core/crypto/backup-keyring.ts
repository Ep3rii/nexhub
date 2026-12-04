import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  sign as edSign,
  verify as edVerify,
  generateKeyPairSync,
  hkdfSync,
  type KeyObject,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import {
  BACKUP_PASSWORD_MIN_LENGTH,
  type BackupKeyring,
  backupKeyringSchema,
  type WrappedKey,
  wrappedKeySchema,
} from "@nexhub/shared";
import { AppError } from "../http/errors.ts";
import { DEFAULT_SCRYPT, type ScryptParams, scryptDerive } from "./password.ts";
import { passwordProblem } from "./password-policy.ts";
import { sha256 } from "./tokens.ts";

// Contrato: specs/001-platform-foundation/contracts/backup-format.md (Chaves, Cifragem, Assinatura).

const WRAP_AAD = Buffer.from("nxbk/wrap/v1");
const HKDF_INFO_PREFIX = Buffer.from("nxbk/v1");
const SIG_DOMAIN = Buffer.from("nxbk-sig/v1");
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function badBackupPassword(): AppError {
  return new AppError("validation", {
    reason: "bad_backup_password",
    message: "Senha de backup incorreta.",
    fields: { backupPassword: "Senha de backup incorreta." },
  });
}

/** Regra fixa da senha de backup (FR-042a). */
export function assertBackupPassword(password: string, field = "backupPassword"): void {
  const problem = passwordProblem(password, BACKUP_PASSWORD_MIN_LENGTH);
  if (problem) {
    throw new AppError("validation", {
      reason: "password_policy",
      message: problem,
      fields: { [field]: problem },
    });
  }
}

// ---------------------------------------------------------------- envelope por senha

async function wrap(
  plaintext: Buffer,
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT,
): Promise<WrappedKey> {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = await scryptDerive(password.normalize("NFKC"), salt, params);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(WRAP_AAD);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    kdf: { name: "scrypt", salt: salt.toString("base64"), N: params.N, r: 8, p: 1 },
    nonce: nonce.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

/** Abre um `WrappedKey`. Parâmetros fora do limite → `invalid_backup`; senha errada → `bad_backup_password`. */
async function unwrap(wrapped: unknown, password: string): Promise<Buffer> {
  const parsed = wrappedKeySchema.safeParse(wrapped);
  if (!parsed.success) {
    throw new AppError("unprocessable", { reason: "invalid_backup", message: "Chave do backup inválida." });
  }
  const w = parsed.data;
  const key = await scryptDerive(password.normalize("NFKC"), Buffer.from(w.kdf.salt, "base64"), {
    N: w.kdf.N,
    r: w.kdf.r,
    p: w.kdf.p,
  });
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(w.nonce, "base64"));
    decipher.setAAD(WRAP_AAD);
    decipher.setAuthTag(Buffer.from(w.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(w.ciphertext, "base64")), decipher.final()]);
  } catch {
    throw badBackupPassword();
  }
}

// ---------------------------------------------------------------- pares X25519

interface X25519Pair {
  keyId: string;
  publicDer: Buffer;
  privateDer: Buffer;
}

export function keyIdFor(publicDer: Buffer): string {
  return sha256(publicDer).subarray(0, 16).toString("base64url");
}

function newPair(): X25519Pair {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const publicDer = publicKey.export({ type: "spki", format: "der" });
  const privateDer = privateKey.export({ type: "pkcs8", format: "der" });
  return { keyId: keyIdFor(publicDer), publicDer, privateDer };
}

function privateFromDer(der: Buffer): KeyObject {
  const key = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  if (key.asymmetricKeyType !== "x25519") throw new Error("Chave privada não é X25519");
  return key;
}

function spkiOf(key: KeyObject): Buffer {
  return (key.type === "private" ? createPublicKey(key) : key).export({ type: "spki", format: "der" });
}

async function buildVault(privates: Map<string, Buffer>, password: string): Promise<WrappedKey> {
  const json = JSON.stringify(
    Object.fromEntries([...privates].map(([id, der]) => [id, der.toString("base64")])),
  );
  return wrap(Buffer.from(json, "utf8"), password);
}

/** Gera o keyring da instalação (instalador). */
export async function generateKeyring(password: string, now: Date = new Date()): Promise<BackupKeyring> {
  assertBackupPassword(password);
  const pair = newPair();
  const exportWrap = await wrap(pair.privateDer, password);
  const vault = await buildVault(new Map([[pair.keyId, pair.privateDer]]), password);
  return {
    currentKeyId: pair.keyId,
    keys: [
      {
        keyId: pair.keyId,
        publicKey: pair.publicDer.toString("base64"),
        createdAt: now.toISOString(),
        exportWrap,
      },
    ],
    vault,
  };
}

/** Abre o cofre com a senha atual: todas as chaves privadas da instalação, por `keyId`. */
export async function openVault(keyring: BackupKeyring, password: string): Promise<Map<string, KeyObject>> {
  const raw = await unwrap(keyring.vault, password);
  const entries = JSON.parse(raw.toString("utf8")) as Record<string, string>;
  const out = new Map<string, KeyObject>();
  for (const [id, b64] of Object.entries(entries)) out.set(id, privateFromDer(Buffer.from(b64, "base64")));
  return out;
}

/** Abre o `exportWrap` copiado no header de um backup (restauração de outra instalação). */
export async function unwrapExport(wrapped: unknown, password: string): Promise<KeyObject> {
  return privateFromDer(await unwrap(wrapped, password));
}

/**
 * Troca a senha (FR-042b): exige a atual, gera um novo par atual e recifra o cofre com todas
 * as chaves sob a nova senha. A senha antiga continua abrindo só os `exportWrap` antigos.
 */
export async function rotate(
  keyring: BackupKeyring,
  currentPassword: string,
  newPassword: string,
  now: Date = new Date(),
): Promise<BackupKeyring> {
  const existing = await openVault(keyring, currentPassword);
  assertBackupPassword(newPassword, "newPassword");
  const pair = newPair();
  const privates = new Map<string, Buffer>();
  for (const [id, key] of existing) privates.set(id, key.export({ type: "pkcs8", format: "der" }));
  privates.set(pair.keyId, pair.privateDer);
  const exportWrap = await wrap(pair.privateDer, newPassword);
  const vault = await buildVault(privates, newPassword);
  return backupKeyringSchema.parse({
    currentKeyId: pair.keyId,
    keys: [
      ...keyring.keys,
      {
        keyId: pair.keyId,
        publicKey: pair.publicDer.toString("base64"),
        createdAt: now.toISOString(),
        exportWrap,
      },
    ],
    vault,
  });
}

export function currentKey(keyring: BackupKeyring) {
  const key = keyring.keys.find((k) => k.keyId === keyring.currentKeyId);
  if (!key) throw new Error("Keyring sem a chave atual");
  return key;
}

// ---------------------------------------------------------------- chaves por arquivo

export interface FileKeys {
  fileKey: Buffer;
  checkKey: Buffer;
}

function derive(shared: Buffer, salt: Buffer, ephemeralSpki: Buffer, recipientSpki: Buffer): FileKeys {
  if (shared.every((b) => b === 0)) throw new Error("Segredo compartilhado inválido (chave de ordem baixa)");
  const info = Buffer.concat([HKDF_INFO_PREFIX, ephemeralSpki, recipientSpki]);
  const okm = Buffer.from(hkdfSync("sha256", shared, salt, info, 64));
  return { fileKey: okm.subarray(0, 32), checkKey: okm.subarray(32, 64) };
}

/** Para cifrar: par efêmero contra a chave pública do destinatário. */
export function deriveForEncrypt(recipientPublicB64: string): FileKeys & {
  ephemeralPublicKey: Buffer;
  hkdfSalt: Buffer;
} {
  const recipientSpki = Buffer.from(recipientPublicB64, "base64");
  const recipient = createPublicKey({ key: recipientSpki, format: "der", type: "spki" });
  const eph = generateKeyPairSync("x25519");
  const ephemeralPublicKey = eph.publicKey.export({ type: "spki", format: "der" });
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: recipient });
  const hkdfSalt = randomBytes(32);
  return { ...derive(shared, hkdfSalt, ephemeralPublicKey, recipientSpki), ephemeralPublicKey, hkdfSalt };
}

/** Para decifrar: chave privada do destinatário + chave pública efêmera do header. */
export function deriveForDecrypt(
  privateKey: KeyObject,
  ephemeralPublicKey: Buffer,
  hkdfSalt: Buffer,
): FileKeys {
  const eph = createPublicKey({ key: ephemeralPublicKey, format: "der", type: "spki" });
  if (eph.asymmetricKeyType !== "x25519") throw new Error("Chave efêmera não é X25519");
  const shared = diffieHellman({ privateKey, publicKey: eph });
  return derive(shared, hkdfSalt, ephemeralPublicKey, spkiOf(privateKey));
}

/** `keyCheck` = HMAC-SHA256(checkKey, bytes exatos do preâmbulo + header). */
export function keyCheck(checkKey: Buffer, preamble: Buffer): Buffer {
  return createHmac("sha256", checkKey).update(preamble).digest();
}

export function keyCheckMatches(checkKey: Buffer, preamble: Buffer, expected: Buffer): boolean {
  const actual = keyCheck(checkKey, preamble);
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

// ---------------------------------------------------------------- assinatura de procedência

export interface SigningKey {
  privateKey: KeyObject;
  /** chave pública Ed25519 bruta (32 bytes) */
  publicRaw: Buffer;
}

/** Chave Ed25519 derivada de `NEXHUB_BACKUP_SIGNING_SEED` (32 bytes base64url). */
export function signingKeyFromSeed(seedB64url: string): SigningKey {
  const seed = Buffer.from(seedB64url, "base64url");
  if (seed.length !== 32) throw new Error("NEXHUB_BACKUP_SIGNING_SEED deve ter 32 bytes");
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  const spki = createPublicKey(privateKey).export({ type: "spki", format: "der" });
  return { privateKey, publicRaw: spki.subarray(spki.length - 32) };
}

/** Assina o SHA-256 de todos os bytes do arquivo antes do trecho de assinatura. */
export function signDigest(key: SigningKey, digest: Buffer): Buffer {
  return edSign(null, Buffer.concat([SIG_DOMAIN, digest]), key.privateKey);
}

export function verifyDigest(publicRaw: Buffer, digest: Buffer, signature: Buffer): boolean {
  if (publicRaw.length !== 32 || signature.length !== 64) return false;
  try {
    const pub = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, publicRaw]),
      format: "der",
      type: "spki",
    });
    return edVerify(null, Buffer.concat([SIG_DOMAIN, digest]), pub, signature);
  } catch {
    return false;
  }
}
