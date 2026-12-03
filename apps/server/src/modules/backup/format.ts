import { createHash, type Hash, randomBytes } from "node:crypto";
import {
  closeSync,
  createReadStream,
  createWriteStream,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  statfsSync,
} from "node:fs";
import { join, posix } from "node:path";
import { PassThrough, pipeline as pipelineCb, Readable, type Transform } from "node:stream";
import { finished, pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { createGunzip, createGzip } from "node:zlib";
import type { BackupKeyring, BackupKind } from "@mi/shared";
import { create as tarCreate, entries as tarEntries, WriteEntry } from "tar";
import { z } from "zod";
import {
  currentKey,
  deriveForDecrypt,
  deriveForEncrypt,
  type FileKeys,
  keyCheck,
  keyCheckMatches,
  openVault,
  type SigningKey,
  signDigest,
  unwrapExport,
  verifyDigest,
} from "../../core/crypto/backup-keyring.ts";
import {
  CHUNK_SIZE,
  createDecryptStream,
  createEncryptStream,
  StreamAuthError,
} from "../../core/crypto/stream-aead.ts";
import { AppError } from "../../core/http/errors.ts";

/**
 * Formato `.mibk` (T089), conforme specs/001-platform-foundation/contracts/backup-format.md:
 *
 *   [ "MIBK" ][ versão u16 ][ tamanho do header u32 ][ header JSON ][ keyCheck 32 B ]
 *   [ blocos STREAM ][ "MISG" ][ chave pública Ed25519 32 B ][ assinatura 64 B ]
 *
 * O conteúdo em claro é um tar (gzip) cuja **primeira** entrada é `manifest.json`, com tamanho e
 * SHA-256 de cada arquivo, seguida dos diretórios de `paths`. Com o manifesto primeiro, a extração
 * limita cada entrada ao tamanho declarado e confere o espaço em disco antes de gravar.
 *
 * Adaptador do node-tar 8 isolado aqui (research R6): `create()` devolve um `ReadableStream` Web e
 * a leitura usa `entries()` (entrada por entrada); as entradas são montadas à mão (`WriteEntry`),
 * então só arquivos regulares e diretórios entram e cada caminho do arquivo vem de nós.
 */

export const MAGIC = Buffer.from("MIBK");
export const FORMAT_VERSION = 1;
export const SIG_MAGIC = Buffer.from("MISG");
export const TRAILER_LENGTH = 4 + 32 + 64;
export const MAX_HEADER_LENGTH = 64 * 1024;
const PREFIX_LENGTH = 4 + 2 + 4;
const KEY_CHECK_LENGTH = 32;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
/** Folga de disco exigida além do tamanho total do conteúdo extraído. */
const DISK_MARGIN = 64 * 1024 * 1024;

// ---------------------------------------------------------------- nomes de arquivo

const FILE_NAME = /^mi-backup-(\d{8}-\d{6})-(scheduled|manual|safety|uploaded)-([a-z2-7]{6})\.mibk$/;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** Nome gerado pelo servidor: `mi-backup-<AAAAMMDD-HHMMSS>-<kind>-<rand6>.mibk` (hora UTC). */
export function newFileName(kind: BackupKind, at: Date): string {
  const iso = at.toISOString(); // 2026-12-02T05:00:00.000Z
  const stamp = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
  const rand = [...randomBytes(6)].map((b) => BASE32[b % 32]).join("");
  return `mi-backup-${stamp}-${kind}-${rand}.mibk`;
}

/** `kind` do **nome** do arquivo (procedência autoritativa); `null` se o nome não é do padrão. */
export function kindFromFileName(name: string): BackupKind | null {
  const m = FILE_NAME.exec(name);
  return m ? (m[2] as BackupKind) : null;
}

export function isBackupFileName(name: string): boolean {
  return FILE_NAME.test(name);
}

// ---------------------------------------------------------------- header

const b64 = (bytes?: number) =>
  z
    .string()
    .max(2048)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .refine((s) => bytes === undefined || Buffer.from(s, "base64").length === bytes, "tamanho");

const pathName = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);

export const backupHeaderSchema = z
  .object({
    app: z.literal("modelo-intranet"),
    appVersion: z.string().min(1).max(64),
    createdAt: z.iso.datetime(),
    snapshotAt: z.iso.datetime(),
    originKind: z.enum(["scheduled", "manual", "safety", "uploaded"]),
    schemaVersions: z.record(pathName, z.number().int().min(0).max(100_000)),
    paths: z.array(pathName).min(1).max(32),
    keyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    wrappedPrivateKey: z.unknown(),
    ephemeralPublicKey: b64(),
    hkdfSalt: b64(32),
    cipher: z.literal("aes-256-gcm-stream"),
    chunkSize: z.literal(CHUNK_SIZE),
    noncePrefix: b64(7),
  })
  .strict();
export type BackupHeader = z.infer<typeof backupHeaderSchema>;

/** Campos que quem gera o backup informa; o resto (chaves) é preenchido aqui. */
export type HeaderInput = Pick<
  BackupHeader,
  "appVersion" | "createdAt" | "snapshotAt" | "originKind" | "schemaVersions" | "paths"
>;

const invalid = (message = "O arquivo não é um backup válido ou foi alterado.") =>
  new AppError("unprocessable", { reason: "invalid_backup", message });

// ---------------------------------------------------------------- manifesto

const manifestSchema = z
  .object({
    files: z
      .array(
        z.object({
          path: z.string().max(4096),
          size: z.number().int().min(0),
          sha256: z.string().regex(/^[0-9a-f]{64}$/),
        }),
      )
      .max(1_000_000),
    dirs: z.array(z.string().max(4096)).max(1_000_000),
  })
  .strict();
type Manifest = z.infer<typeof manifestSchema>;

/** Uma raiz do conteúdo: `archivePath` (ex.: "db") lido de `absolute` no disco. */
export interface Source {
  archivePath: string;
  absolute: string;
}

interface FileItem {
  path: string;
  absolute: string;
  size: number;
  mode: number;
  mtime: Date;
}

/** Percorre as raízes: só diretórios e arquivos regulares (links e especiais são ignorados). */
function walk(sources: Source[]): { files: FileItem[]; dirs: string[]; skipped: string[] } {
  const files: FileItem[] = [];
  const dirs: string[] = [];
  const skipped: string[] = [];
  const visit = (abs: string, rel: string) => {
    const st = lstatSync(abs, { throwIfNoEntry: false });
    if (!st) return;
    if (st.isDirectory()) {
      dirs.push(rel);
      for (const name of readdirSync(abs).sort()) visit(join(abs, name), `${rel}/${name}`);
    } else if (st.isFile()) {
      files.push({ path: rel, absolute: abs, size: st.size, mode: 0o644, mtime: st.mtime });
    } else {
      skipped.push(rel);
    }
  };
  for (const s of sources) {
    if (lstatSync(s.absolute, { throwIfNoEntry: false })) visit(s.absolute, s.archivePath);
    else dirs.push(s.archivePath); // caminho declarado sem conteúdo: diretório vazio
  }
  return { files, dirs, skipped };
}

async function hashFile(path: string): Promise<{ sha256: string; size: number }> {
  const h = createHash("sha256");
  let size = 0;
  for await (const c of createReadStream(path)) {
    h.update(c as Buffer);
    size += (c as Buffer).length;
  }
  return { sha256: h.digest("hex"), size };
}

/** Corpo de um arquivo do tar: lê no momento da escrita e confere com o manifesto. */
async function* fileBody(item: FileItem, expected: string): AsyncGenerator<Uint8Array> {
  const h = createHash("sha256");
  let size = 0;
  for await (const c of createReadStream(item.absolute)) {
    const buf = c as Buffer;
    size += buf.length;
    if (size > item.size) throw new Error(`Arquivo mudou durante o backup: ${item.path}`);
    h.update(buf);
    yield buf;
  }
  if (size !== item.size || h.digest("hex") !== expected) {
    throw new Error(`Arquivo mudou durante o backup: ${item.path}`);
  }
}

// ---------------------------------------------------------------- escrita

export interface WriteOptions {
  /** Arquivo de destino (`data/tmp/<nome>.partial`); não pode existir. */
  target: string;
  header: HeaderInput;
  keyring: BackupKeyring;
  signingKey: SigningKey;
  sources: Source[];
}

export interface WriteResult {
  size: number;
  /** SHA-256 do arquivo cifrado inteiro */
  sha256: string;
  /** Itens ignorados (links, dispositivos) */
  skipped: string[];
}

function preambleOf(header: BackupHeader): Buffer {
  const json = Buffer.from(JSON.stringify(header), "utf8");
  if (json.length > MAX_HEADER_LENGTH) throw new Error("Header do backup grande demais");
  const prefix = Buffer.alloc(PREFIX_LENGTH);
  MAGIC.copy(prefix, 0);
  prefix.writeUInt16BE(FORMAT_VERSION, 4);
  prefix.writeUInt32BE(json.length, 6);
  return Buffer.concat([prefix, json]);
}

/** Gera o arquivo `.mibk`: cifra com a chave pública atual e assina; não usa senha. */
export async function writeBackup(opts: WriteOptions): Promise<WriteResult> {
  // leitura prévia: manifesto com tamanho e SHA-256 de cada arquivo
  const { files, dirs, skipped } = walk(opts.sources);
  const manifest: Manifest = { files: [], dirs };
  const hashes = new Map<string, string>();
  for (const f of files) {
    const { sha256, size } = await hashFile(f.absolute);
    f.size = size;
    hashes.set(f.path, sha256);
    manifest.files.push({ path: f.path, size, sha256 });
  }
  const manifestBytes = Buffer.from(JSON.stringify(manifest), "utf8");
  const mtime = new Date(opts.header.snapshotAt);

  async function* tarEntriesGen(): AsyncGenerator<WriteEntry> {
    yield new WriteEntry(
      { path: "manifest.json", type: "File", size: manifestBytes.length, mode: 0o644, mtime },
      manifestBytes,
    );
    for (const d of dirs) yield new WriteEntry({ path: `${d}/`, type: "Directory", mode: 0o755, mtime });
    for (const f of files) {
      yield new WriteEntry(
        { path: f.path, type: "File", size: f.size, mode: f.mode, mtime: f.mtime },
        fileBody(f, hashes.get(f.path) as string),
      );
    }
  }

  const tarStream = Readable.fromWeb(
    tarCreate({ portable: true }, [tarEntriesGen()]) as unknown as WebReadableStream<Uint8Array>,
  );
  const sealed = await sealPayload({ ...opts, payload: tarStream });
  return { ...sealed, skipped };
}

/**
 * Cifra e assina um tar já montado (`payload`): preâmbulo, gzip, blocos STREAM e assinatura.
 * Exportado para os testes montarem conteúdos hostis cifrados corretamente.
 */
export async function sealPayload(
  opts: Omit<WriteOptions, "sources"> & { payload: Readable },
): Promise<Omit<WriteResult, "skipped">> {
  const key = currentKey(opts.keyring);
  const enc = deriveForEncrypt(key.publicKey);
  const noncePrefix = randomBytes(7);
  const header: BackupHeader = backupHeaderSchema.parse({
    app: "modelo-intranet",
    ...opts.header,
    keyId: key.keyId,
    wrappedPrivateKey: key.exportWrap,
    ephemeralPublicKey: enc.ephemeralPublicKey.toString("base64"),
    hkdfSalt: enc.hkdfSalt.toString("base64"),
    cipher: "aes-256-gcm-stream",
    chunkSize: CHUNK_SIZE,
    noncePrefix: noncePrefix.toString("base64"),
  });
  const preamble = preambleOf(header);
  const check = keyCheck(enc.checkKey, preamble);
  const aad = Buffer.concat([preamble, check]);

  const encrypted: Transform = pipelineCb(
    opts.payload,
    createGzip(),
    createEncryptStream({ fileKey: enc.fileKey, noncePrefix, aad }),
    () => {},
  );

  const sigHash = createHash("sha256");
  const fileHash = createHash("sha256");
  let size = 0;
  async function* fileBytes(): AsyncGenerator<Buffer> {
    const emit = (b: Buffer) => {
      fileHash.update(b);
      size += b.length;
      return b;
    };
    const head = Buffer.concat([preamble, check]);
    sigHash.update(head);
    yield emit(head);
    for await (const c of encrypted) {
      sigHash.update(c as Buffer);
      yield emit(c as Buffer);
    }
    const signature = signDigest(opts.signingKey, sigHash.digest());
    yield emit(Buffer.concat([SIG_MAGIC, opts.signingKey.publicRaw, signature]));
  }

  const out = createWriteStream(opts.target, { flags: "wx", mode: 0o600 });
  await pipeline(Readable.from(fileBytes()), out);
  const fd = openSync(opts.target, "r+");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return { size, sha256: fileHash.digest("hex") };
}

// ---------------------------------------------------------------- leitura: preâmbulo

export interface OpenedBackup {
  path: string;
  header: BackupHeader;
  preamble: Buffer;
  keyCheck: Buffer;
  /** primeiro byte dos blocos cifrados */
  bodyStart: number;
  /** último byte (exclusivo) dos blocos cifrados */
  bodyEnd: number;
  size: number;
}

function readExactly(fd: number, length: number, position: number): Buffer {
  const buf = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = readSync(fd, buf, read, length - read, position + read);
    if (n === 0) break;
    read += n;
  }
  if (read !== length) throw invalid();
  return buf;
}

/**
 * Passo 1 da validação (FR-043): magic, versão, tamanho do header, JSON pelo esquema e `app`.
 * Nada é decifrado; os campos continuam não confiáveis até o `keyCheck`.
 */
export function readBackupHeader(path: string): OpenedBackup {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    if (size < PREFIX_LENGTH + KEY_CHECK_LENGTH + TRAILER_LENGTH) throw invalid();
    const prefix = readExactly(fd, PREFIX_LENGTH, 0);
    if (!prefix.subarray(0, 4).equals(MAGIC)) throw invalid();
    if (prefix.readUInt16BE(4) !== FORMAT_VERSION) throw invalid("Formato de backup não suportado.");
    const headerLength = prefix.readUInt32BE(6);
    if (headerLength === 0 || headerLength > MAX_HEADER_LENGTH) throw invalid();
    const bodyStart = PREFIX_LENGTH + headerLength + KEY_CHECK_LENGTH;
    // ao menos um bloco cifrado (4 B de tamanho + 16 B de tag) entre o header e a assinatura
    if (bodyStart + 4 + 16 + TRAILER_LENGTH > size) throw invalid();
    const json = readExactly(fd, headerLength, PREFIX_LENGTH);
    let parsed: unknown;
    try {
      parsed = JSON.parse(json.toString("utf8"));
    } catch {
      throw invalid();
    }
    const header = backupHeaderSchema.safeParse(parsed);
    if (!header.success) throw invalid();
    return {
      path,
      header: header.data,
      preamble: Buffer.concat([prefix, json]),
      keyCheck: readExactly(fd, KEY_CHECK_LENGTH, PREFIX_LENGTH + headerLength),
      bodyStart,
      bodyEnd: size - TRAILER_LENGTH,
      size,
    };
  } finally {
    closeSync(fd);
  }
}

/** Passo 2: versões de esquema e caminhos contra o que a instalação conhece hoje. */
export function checkCompatibility(
  header: BackupHeader,
  current: { schemaVersions: Record<string, number>; paths: string[] },
): void {
  for (const [mod, v] of Object.entries(header.schemaVersions)) {
    const now = current.schemaVersions[mod];
    if (now === undefined || v > now) {
      throw new AppError("unprocessable", {
        reason: "newer_version",
        message: "Este backup é de uma versão mais nova do sistema. Atualize antes de restaurar.",
      });
    }
  }
  if (!header.paths.every((p) => current.paths.includes(p))) throw invalid();
}

// ---------------------------------------------------------------- leitura: assinatura

/** FR-043a: `valid` só com assinatura correta feita pela chave desta instalação. */
export async function signatureStatus(
  opened: Pick<OpenedBackup, "path" | "bodyEnd">,
  installationKey: Buffer,
): Promise<"valid" | "unverified"> {
  const h = createHash("sha256");
  if (opened.bodyEnd > 0) {
    for await (const c of createReadStream(opened.path, { start: 0, end: opened.bodyEnd - 1 }))
      h.update(c as Buffer);
  }
  const fd = openSync(opened.path, "r");
  let trailer: Buffer;
  try {
    trailer = readExactly(fd, TRAILER_LENGTH, opened.bodyEnd);
  } finally {
    closeSync(fd);
  }
  if (!trailer.subarray(0, 4).equals(SIG_MAGIC)) return "unverified";
  const publicRaw = trailer.subarray(4, 36);
  if (!publicRaw.equals(installationKey)) return "unverified";
  return verifyDigest(publicRaw, h.digest(), trailer.subarray(36)) ? "valid" : "unverified";
}

// ---------------------------------------------------------------- leitura: chaves

/**
 * Passos 3–4: chave privada (cofre atual se o `keyId` é desta instalação; senão o
 * `wrappedPrivateKey` do header) e `keyCheck`. Senha errada → `bad_backup_password`;
 * header adulterado → `invalid_backup`.
 */
export async function unlockBackup(
  opened: OpenedBackup,
  keyring: BackupKeyring,
  password: string,
): Promise<FileKeys> {
  const { header } = opened;
  let privateKey: Awaited<ReturnType<typeof unwrapExport>>;
  if (keyring.keys.some((k) => k.keyId === header.keyId)) {
    const vault = await openVault(keyring, password);
    const k = vault.get(header.keyId);
    if (!k) throw invalid();
    privateKey = k;
  } else {
    privateKey = await unwrapExport(header.wrappedPrivateKey, password);
  }
  let keys: FileKeys;
  try {
    keys = deriveForDecrypt(
      privateKey,
      Buffer.from(header.ephemeralPublicKey, "base64"),
      Buffer.from(header.hkdfSalt, "base64"),
    );
  } catch {
    throw invalid();
  }
  if (!keyCheckMatches(keys.checkKey, opened.preamble, opened.keyCheck)) throw invalid();
  return keys;
}

// ---------------------------------------------------------------- leitura: extração

/** Sem separadores, caracteres proibidos no Windows nem caracteres de controle. */
const FORBIDDEN = /[/\\:*?"<>|]/;
/** Nomes de dispositivo do Windows, com ou sem extensão (CON, NUL.txt, COM1…). */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
const hasControl = (s: string) =>
  [...s].some((ch) => (ch.codePointAt(0) as number) < 0x20 || ch === "\u007f");

/**
 * Caminho relativo seguro e portátil: sem absoluto, `..`, `\`, segmentos vazios, caracteres de
 * controle, nomes reservados do Windows nem segmentos terminados em ponto ou espaço.
 */
function safeRelative(p: string): string | null {
  const trimmed = p.endsWith("/") ? p.slice(0, -1) : p;
  if (!trimmed || trimmed.startsWith("/") || /^[A-Za-z]:/.test(trimmed)) return null;
  const parts = trimmed.split("/");
  const bad = (s: string) =>
    s === "" ||
    s === "." ||
    s === ".." ||
    FORBIDDEN.test(s) ||
    hasControl(s) ||
    RESERVED.test(s) ||
    /[. ]$/.test(s);
  if (parts.some(bad)) return null;
  return posix.normalize(trimmed) === trimmed ? trimmed : null;
}

export interface ExtractResult {
  files: number;
  bytes: number;
}

/**
 * Passos 5–6: decifra, descomprime e extrai para `staging` (que deve estar vazio), recusando
 * entradas fora de `paths`, links, caminhos inseguros, arquivos fora do manifesto ou maiores que
 * o declarado; ao fim, confere tamanhos e SHA-256 de todos os arquivos do manifesto.
 */
export async function extractBackup(
  opened: OpenedBackup,
  keys: FileKeys,
  staging: string,
): Promise<ExtractResult> {
  const { header } = opened;
  mkdirSync(staging, { recursive: true });
  const allowed = new Set(header.paths);

  const source = createReadStream(opened.path, { start: opened.bodyStart, end: opened.bodyEnd - 1 });
  const decrypt = createDecryptStream({
    fileKey: keys.fileKey,
    noncePrefix: Buffer.from(header.noncePrefix, "base64"),
    aad: Buffer.concat([opened.preamble, opened.keyCheck]),
  });
  const plain = new PassThrough();
  let streamError: unknown = null;
  pipelineCb(source, decrypt, createGunzip(), plain, (err) => {
    if (err) streamError = err;
  });

  const fail = (message?: string): never => {
    throw invalid(message);
  };

  let manifest: Manifest | null = null;
  let expected = new Map<string, { size: number; sha256: string }>();
  let dirs = new Set<string>();
  const seen = new Set<string>();
  let bytes = 0;

  try {
    for await (const entry of tarEntries(plain as unknown as AsyncIterable<Uint8Array>, { strict: true })) {
      if (!manifest) {
        if (entry.path !== "manifest.json" || entry.type !== "File" || entry.size > MAX_MANIFEST_BYTES)
          fail();
        const parsed = manifestSchema.safeParse(
          JSON.parse(Buffer.from(await entry.bytes()).toString("utf8")),
        );
        if (!parsed.success) fail();
        manifest = (parsed as { data: Manifest }).data;
        expected = new Map(manifest.files.map((f) => [f.path, { size: f.size, sha256: f.sha256 }]));
        dirs = new Set(manifest.dirs);
        if (expected.size !== manifest.files.length) fail();
        for (const f of manifest.files) {
          const rel = safeRelative(f.path);
          if (!rel || !allowed.has(rel.split("/")[0] as string)) fail();
        }
        // espaço em disco: o conteúdo inteiro mais uma folga
        const total = manifest.files.reduce((s, f) => s + f.size, 0);
        const fs = statfsSync(staging);
        if (total + DISK_MARGIN > fs.bavail * fs.bsize) {
          throw new AppError("unprocessable", {
            reason: "invalid_backup",
            message: "Não há espaço em disco suficiente para restaurar este backup.",
          });
        }
        continue;
      }

      const rel = safeRelative(entry.path);
      if (!rel || !allowed.has(rel.split("/")[0] as string)) fail();
      const target = join(staging, ...(rel as string).split("/"));
      if (entry.type === "Directory") {
        // só as pastas declaradas no manifesto (sem criar pastas à vontade)
        if (!dirs.has(rel as string)) fail();
        mkdirSync(target, { recursive: true });
        continue;
      }
      if (entry.type !== "File") fail();
      const want = expected.get(rel as string);
      if (!want || seen.has(rel as string) || entry.size !== want.size) fail();
      seen.add(rel as string);

      mkdirSync(join(target, ".."), { recursive: true });
      const h: Hash = createHash("sha256");
      let size = 0;
      const out = createWriteStream(target, { flags: "wx", mode: 0o600 });
      try {
        for await (const c of entry.body as unknown as AsyncIterable<Uint8Array>) {
          size += c.length;
          if (size > (want as { size: number }).size) fail();
          h.update(c);
          if (!out.write(c)) await new Promise<void>((r) => out.once("drain", () => r()));
        }
      } finally {
        out.end();
        await finished(out);
      }
      if (size !== (want as { size: number }).size || h.digest("hex") !== (want as { sha256: string }).sha256)
        fail();
      bytes += size;
    }
  } catch (err) {
    plain.destroy();
    if (err instanceof AppError) throw err;
    if (streamError instanceof StreamAuthError || err instanceof StreamAuthError) throw invalid();
    throw invalid();
  }
  // fim do stream: o último bloco autenticado garante que nada foi truncado
  await finished(plain).catch(() => {});
  if (streamError) throw invalid();
  if (!manifest) fail();
  if (seen.size !== expected.size) fail();
  for (const d of (manifest as Manifest).dirs) {
    const rel = safeRelative(d);
    if (!rel || !allowed.has(rel.split("/")[0] as string)) fail();
    mkdirSync(join(staging, ...(rel as string).split("/")), { recursive: true });
  }
  return { files: seen.size, bytes };
}
