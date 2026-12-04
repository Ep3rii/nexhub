import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { BackupKeyring } from "@nexhub/shared";
import { create as tarCreate, WriteEntry } from "tar";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateKeyring, rotate, signingKeyFromSeed } from "../../core/crypto/backup-keyring.ts";
import {
  checkCompatibility,
  extractBackup,
  type HeaderInput,
  isBackupFileName,
  kindFromFileName,
  MAX_HEADER_LENGTH,
  newFileName,
  readBackupHeader,
  StreamingBackupHash,
  sealPayload,
  signatureStatus,
  TRAILER_LENGTH,
  unlockBackup,
  writeBackup,
} from "./format.ts";

// T084: formato .nxbk (contracts/backup-format.md).

const PASSWORD = "girassol-do-backup-42";
const OTHER_PASSWORD = "jabuticaba-da-outra-77";

let dir: string;
let keyring: BackupKeyring;
let otherKeyring: BackupKeyring;
const signing = signingKeyFromSeed(randomBytes(32).toString("base64url"));
const otherSigning = signingKeyFromSeed(randomBytes(32).toString("base64url"));
let counter = 0;

const header = (over: Partial<HeaderInput> = {}): HeaderInput => ({
  appVersion: "0.1.0-test",
  createdAt: "2026-12-02T05:00:00.000Z",
  snapshotAt: "2026-12-02T05:00:01.234Z",
  originKind: "manual",
  schemaVersions: { system: 1, access: 1, backup: 1 },
  paths: ["db", "uploads"],
  ...over,
});
const CURRENT = { schemaVersions: { system: 1, access: 2, backup: 1, audit: 1 }, paths: ["db", "uploads"] };

function fresh(name = "x"): string {
  counter += 1;
  return join(dir, `${name}-${counter}`);
}

/** Conteúdo de exemplo: banco, uploads com subpasta e uma pasta vazia. */
function sampleSources() {
  const root = fresh("src");
  mkdirSync(join(root, "db"), { recursive: true });
  mkdirSync(join(root, "uploads", "2026", "12"), { recursive: true });
  mkdirSync(join(root, "uploads", "vazia"), { recursive: true });
  writeFileSync(join(root, "db", "app.sqlite"), randomBytes(300_000));
  writeFileSync(join(root, "uploads", "2026", "12", "foto.jpg"), randomBytes(2_500_000));
  writeFileSync(join(root, "uploads", "leia-me.txt"), "olá, intranet");
  return {
    root,
    sources: [
      { archivePath: "db", absolute: join(root, "db") },
      { archivePath: "uploads", absolute: join(root, "uploads") },
    ],
  };
}

async function sampleBackup(
  opts: { keyring?: BackupKeyring; signing?: typeof signing; header?: HeaderInput } = {},
) {
  const { root, sources } = sampleSources();
  const target = `${fresh("bk")}.nxbk`;
  const result = await writeBackup({
    target,
    header: opts.header ?? header(),
    keyring: opts.keyring ?? keyring,
    signingKey: opts.signing ?? signing,
    sources,
  });
  return { root, target, result };
}

/** Backup com um tar arbitrário (para conteúdos hostis), cifrado corretamente. */
async function hostile(entries: WriteEntry[], over: Partial<HeaderInput> = {}) {
  const target = `${fresh("hostil")}.nxbk`;
  const payload = Readable.fromWeb(
    tarCreate({ portable: true }, entries) as unknown as WebReadableStream<Uint8Array>,
  );
  await sealPayload({ target, header: header(over), keyring, signingKey: signing, payload });
  return target;
}

const manifestEntry = (manifest: unknown) => {
  const bytes = Buffer.from(JSON.stringify(manifest));
  return new WriteEntry({ path: "manifest.json", type: "File", size: bytes.length, mode: 0o644 }, bytes);
};
const file = (path: string, body: Buffer) =>
  new WriteEntry({ path, type: "File", size: body.length, mode: 0o644 }, body);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function restoreTo(target: string, password = PASSWORD, ring = keyring) {
  const opened = readBackupHeader(target);
  checkCompatibility(opened.header, CURRENT);
  const keys = await unlockBackup(opened, ring, password);
  const staging = fresh("staging");
  const result = await extractBackup(opened, keys, staging);
  return { staging, result };
}

const reasonOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { reason?: string }).reason ?? (e as Error).message;
  }
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "nexhub-format-"));
  [keyring, otherKeyring] = await Promise.all([generateKeyring(PASSWORD), generateKeyring(OTHER_PASSWORD)]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("nome do arquivo", () => {
  it("gera o padrão e deriva o kind do nome, não do header", () => {
    const name = newFileName("scheduled", new Date("2026-12-02T05:06:07Z"));
    expect(name).toMatch(/^nexhub-backup-20261202-050607-scheduled-[a-z2-7]{6}\.nxbk$/);
    expect(kindFromFileName(name)).toBe("scheduled");
    expect(kindFromFileName("nexhub-backup-20261202-050607-uploaded-abcdef.nxbk")).toBe("uploaded");
    expect(kindFromFileName("../nexhub-backup-20261202-050607-manual-abcdef.nxbk")).toBeNull();
    expect(isBackupFileName("qualquer.nxbk")).toBe(false);
  });
});

describe(".nxbk", () => {
  it("ida e volta: arquivos, pastas vazias e assinatura válida desta instalação", async () => {
    const { root, target, result } = await sampleBackup();
    expect(result.size).toBeGreaterThan(2_500_000);
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    const opened = readBackupHeader(target);
    expect(opened.header).toMatchObject({
      app: "nexhub",
      originKind: "manual",
      paths: ["db", "uploads"],
    });
    expect(await signatureStatus(opened, signing.publicRaw)).toBe("valid");

    const { staging, result: ex } = await restoreTo(target);
    expect(ex.files).toBe(3);
    for (const rel of ["db/app.sqlite", "uploads/2026/12/foto.jpg", "uploads/leia-me.txt"]) {
      expect(readFileSync(join(staging, rel)), rel).toEqual(readFileSync(join(root, rel)));
    }
    expect(readdirSync(join(staging, "uploads", "vazia"))).toEqual([]);
  });

  it("senha errada → bad_backup_password; header adulterado com a senha certa → invalid_backup", async () => {
    const { target } = await sampleBackup();
    expect(await reasonOf(restoreTo(target, "senha-errada-123456"))).toBe("bad_backup_password");

    const bytes = readFileSync(target);
    const at = bytes.indexOf("2026-12-02T05:00:00.000Z");
    bytes.write("2026-12-02T05:00:09.000Z", at, "utf8"); // JSON continua válido, mesmo tamanho
    const tampered = `${fresh("adulterado")}.nxbk`;
    writeFileSync(tampered, bytes);
    expect(await reasonOf(restoreTo(tampered))).toBe("invalid_backup");
  });

  it("um byte trocado no corpo, ou o arquivo truncado, → invalid_backup", async () => {
    const { target } = await sampleBackup();
    const bytes = readFileSync(target);
    const flipped = Buffer.from(bytes);
    const i = Math.floor(bytes.length / 2);
    flipped[i] = (flipped[i] ?? 0) ^ 0xff;
    const a = `${fresh("bit")}.nxbk`;
    writeFileSync(a, flipped);
    expect(await reasonOf(restoreTo(a))).toBe("invalid_backup");

    const b = `${fresh("curto")}.nxbk`;
    writeFileSync(b, bytes.subarray(0, bytes.length - 2_000_000)); // sem os últimos blocos nem a assinatura
    expect(await reasonOf(restoreTo(b))).toBe("invalid_backup");
  });

  it("backup de outra instalação abre com a chave privada do próprio header e a senha de lá", async () => {
    const { target } = await sampleBackup({ keyring: otherKeyring, signing: otherSigning });
    const opened = readBackupHeader(target);
    expect(await signatureStatus(opened, signing.publicRaw)).toBe("unverified");
    expect(await reasonOf(restoreTo(target, PASSWORD))).toBe("bad_backup_password");
    expect(await reasonOf(restoreTo(target, OTHER_PASSWORD))).toBe("ok");
  });

  it("chave do header com parâmetros de scrypt fora do limite é recusada sem derivar", async () => {
    const { target } = await sampleBackup({ keyring: otherKeyring, signing: otherSigning });
    const bytes = readFileSync(target);
    const at = bytes.indexOf('"N":131072');
    expect(at).toBeGreaterThan(0);
    bytes.write('"N":262144', at, "utf8");
    const t = `${fresh("scrypt")}.nxbk`;
    writeFileSync(t, bytes);
    expect(await reasonOf(restoreTo(t, OTHER_PASSWORD))).toBe("invalid_backup");
  });

  it("após trocar a senha, backups antigos desta instalação abrem com a senha nova", async () => {
    const ring = await generateKeyring(PASSWORD);
    const { target } = await sampleBackup({ keyring: ring });
    const rotated = await rotate(ring, PASSWORD, OTHER_PASSWORD);
    expect(await reasonOf(restoreTo(target, OTHER_PASSWORD, rotated))).toBe("ok");
    expect(await reasonOf(restoreTo(target, PASSWORD, rotated))).toBe("bad_backup_password");
  });

  it("bytes mágicos NXBK no início e NXSG no trecho de assinatura (T117)", async () => {
    const { target } = await sampleBackup();
    const bytes = readFileSync(target);
    expect(bytes.subarray(0, 4).toString("latin1")).toBe("NXBK");
    expect(bytes.subarray(bytes.length - 100, bytes.length - 96).toString("latin1")).toBe("NXSG");
  });

  it("preâmbulo: magic, versão, header acima de 64 KiB e JSON fora do esquema → invalid_backup", async () => {
    const { target } = await sampleBackup();
    const bytes = readFileSync(target);
    const cases: [string, (b: Buffer) => void][] = [
      ["magic", (b) => b.write("XXXX", 0)],
      ["magic antigo", (b) => b.write("MIBK", 0)],
      ["versão", (b) => b.writeUInt16BE(2, 4)],
      ["header grande", (b) => b.writeUInt32BE(MAX_HEADER_LENGTH + 1, 6)],
      ["app", (b) => b.write("outro!", b.indexOf("nexhub"))],
    ];
    for (const [label, mutate] of cases) {
      const b = Buffer.from(bytes);
      mutate(b);
      const t = `${fresh("pre")}.nxbk`;
      writeFileSync(t, b);
      expect(await reasonOf(Promise.resolve().then(() => readBackupHeader(t))), label).toBe("invalid_backup");
    }
  });

  it("versão de esquema mais nova → newer_version; caminho não declarado → invalid_backup", async () => {
    const { target } = await sampleBackup({ header: header({ schemaVersions: { system: 1, access: 3 } }) });
    expect(await reasonOf(restoreTo(target))).toBe("newer_version");
    const { target: t2 } = await sampleBackup({ header: header({ schemaVersions: { novo: 1 } }) });
    expect(await reasonOf(restoreTo(t2))).toBe("newer_version");
    const opened = readBackupHeader(target);
    expect(() =>
      checkCompatibility({ ...opened.header, schemaVersions: {}, paths: ["db", "segredos"] }, CURRENT),
    ).toThrow(expect.objectContaining({ reason: "invalid_backup" }));
  });

  it("assinatura ausente, adulterada ou de outra chave → unverified", async () => {
    const { target } = await sampleBackup();
    const bytes = readFileSync(target);
    const variants: [string, (b: Buffer) => void][] = [
      ["sem NXSG", (b) => b.write("XXXX", b.length - 100)],
      ["assinatura adulterada", (b) => b.writeUInt8((b[b.length - 1] ?? 0) ^ 1, b.length - 1)],
      ["outra chave pública", (b) => otherSigning.publicRaw.copy(b, b.length - 96)],
    ];
    for (const [label, mutate] of variants) {
      const b = Buffer.from(bytes);
      mutate(b);
      const t = `${fresh("sig")}.nxbk`;
      writeFileSync(t, b);
      expect(await signatureStatus(readBackupHeader(t), signing.publicRaw), label).toBe("unverified");
    }
    // arquivo forjado: quem conhece a chave pública cifra, mas assina com outra chave
    const { target: forged } = await sampleBackup({ signing: otherSigning });
    expect(await signatureStatus(readBackupHeader(forged), signing.publicRaw)).toBe("unverified");
    expect(await reasonOf(restoreTo(forged))).toBe("ok"); // abre, mas exige confirmação (rotas)
  });

  it("tar hostil: `..`, caminho absoluto, link, fora de paths, sem manifesto primeiro → invalid_backup", async () => {
    const body = Buffer.from("x");
    const m = (path: string) => manifestEntry({ files: [{ path, size: 1, sha256: sha(body) }], dirs: [] });
    const cases: [string, WriteEntry[]][] = [
      ["..", [m("uploads/../../fora.txt"), file("uploads/../../fora.txt", body)]],
      ["absoluto", [m("/etc/passwd"), file("/etc/passwd", body)]],
      ["fora de paths", [m("segredos/a.txt"), file("segredos/a.txt", body)]],
      [
        "link",
        [
          manifestEntry({ files: [], dirs: [] }),
          new WriteEntry({
            path: "uploads/link",
            type: "SymbolicLink",
            linkpath: "/etc/passwd",
            mode: 0o777,
          }),
        ],
      ],
      ["sem manifesto primeiro", [file("uploads/a.txt", body), m("uploads/a.txt")]],
      [
        "arquivo fora do manifesto",
        [m("uploads/a.txt"), file("uploads/a.txt", body), file("uploads/b.txt", body)],
      ],
      ["repetido", [m("uploads/a.txt"), file("uploads/a.txt", body), file("uploads/a.txt", body)]],
      ["nome reservado do Windows", [m("uploads/CON"), file("uploads/CON", body)]],
      ["reservado com extensão", [m("uploads/nul.txt"), file("uploads/nul.txt", body)]],
      ["ponto no fim", [m("uploads/a."), file("uploads/a.", body)]],
      ["espaço no fim", [m("uploads/b "), file("uploads/b ", body)]],
      ["caractere de controle", [m("uploads/a\u0001b"), file("uploads/a\u0001b", body)]],
      ["fluxo alternativo NTFS", [m("uploads/a.txt:oculto"), file("uploads/a.txt:oculto", body)]],
      [
        "pasta fora do manifesto",
        [
          manifestEntry({ files: [], dirs: ["uploads"] }),
          new WriteEntry({ path: "uploads/inventada/", type: "Directory", mode: 0o755 }),
        ],
      ],
    ];
    for (const [label, entries] of cases) {
      const t = await hostile(entries);
      expect(await reasonOf(restoreTo(t)), label).toBe("invalid_backup");
    }
  });

  it("manifesto com SHA-256 ou tamanho divergente, ou arquivo faltando → invalid_backup", async () => {
    const body = Buffer.from("conteúdo");
    const cases: [string, WriteEntry[]][] = [
      [
        "sha",
        [
          manifestEntry({
            files: [{ path: "uploads/a.txt", size: body.length, sha256: "0".repeat(64) }],
            dirs: [],
          }),
          file("uploads/a.txt", body),
        ],
      ],
      [
        "tamanho",
        [
          manifestEntry({ files: [{ path: "uploads/a.txt", size: 3, sha256: sha(body) }], dirs: [] }),
          file("uploads/a.txt", body),
        ],
      ],
      [
        "faltando",
        [
          manifestEntry({
            files: [
              { path: "uploads/a.txt", size: body.length, sha256: sha(body) },
              { path: "uploads/b.txt", size: body.length, sha256: sha(body) },
            ],
            dirs: [],
          }),
          file("uploads/a.txt", body),
        ],
      ],
    ];
    for (const [label, entries] of cases) {
      const t = await hostile(entries);
      expect(await reasonOf(restoreTo(t)), label).toBe("invalid_backup");
    }
    // controle: o mesmo conteúdo com manifesto correto passa
    const ok = await hostile([
      manifestEntry({
        files: [{ path: "uploads/a.txt", size: body.length, sha256: sha(body) }],
        dirs: ["uploads"],
      }),
      file("uploads/a.txt", body),
    ]);
    expect(await reasonOf(restoreTo(ok))).toBe("ok");
  });
});

describe("hash do upload numa só leitura (T114)", () => {
  /** Passa os bytes em blocos de `size` pelo hash em stream. */
  function streamed(bytes: Buffer, size: number) {
    const h = new StreamingBackupHash();
    for (let i = 0; i < bytes.length; i += size) h.update(bytes.subarray(i, i + size));
    return h.finish(signing.publicRaw);
  }

  it("bate com signatureStatus e com o SHA-256 do arquivo, em qualquer divisão dos blocos", async () => {
    const valid = readFileSync(await hostile([manifestEntry({ files: [], dirs: [] })]));
    const { target: other } = await sampleBackup({ signing: otherSigning });
    const flipped = Buffer.from(valid);
    const inBody = flipped.length - TRAILER_LENGTH - 10; // último bloco cifrado
    flipped[inBody] = (flipped[inBody] ?? 0) ^ 0xff;
    const noMagic = Buffer.from(valid);
    noMagic.write("XXXX", noMagic.length - TRAILER_LENGTH);
    const cases: [string, Buffer, "valid" | "unverified"][] = [
      ["válido", valid, "valid"],
      ["outra instalação", readFileSync(other), "unverified"],
      ["corpo adulterado", flipped, "unverified"],
      ["sem NXSG", noMagic, "unverified"],
    ];
    for (const [label, bytes, expected] of cases) {
      const t = `${fresh("stream")}.nxbk`;
      writeFileSync(t, bytes);
      expect(await signatureStatus(readBackupHeader(t), signing.publicRaw), label).toBe(expected);
      for (const size of [1, 7, TRAILER_LENGTH - 1, TRAILER_LENGTH, TRAILER_LENGTH + 1, 4096, bytes.length]) {
        expect(streamed(bytes, size), `${label} em blocos de ${size}`).toEqual({
          sha256: sha(bytes),
          size: bytes.length,
          signature: expected,
        });
      }
    }
  });

  it("arquivo menor que o trecho de assinatura fica não verificado", () => {
    expect(streamed(Buffer.from("curto"), 2).signature).toBe("unverified");
  });
});
