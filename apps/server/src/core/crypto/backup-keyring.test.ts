import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AppError } from "../http/errors.ts";
import {
  currentKey,
  deriveForDecrypt,
  deriveForEncrypt,
  generateKeyring,
  keyCheck,
  keyCheckMatches,
  openVault,
  rotate,
  signDigest,
  signingKeyFromSeed,
  unwrapExport,
  verifyDigest,
} from "./backup-keyring.ts";
import { sha256 } from "./tokens.ts";

const OLD = "senha de backup antiga 1";
const NEW = "senha de backup nova 22";

function reason(e: unknown) {
  expect(e).toBeInstanceOf(AppError);
  return (e as AppError).reason;
}

describe("backup keyring", () => {
  it("cifra com a chave pública e decifra com a senha (ida e volta)", async () => {
    const kr = await generateKeyring(OLD);
    const enc = deriveForEncrypt(currentKey(kr).publicKey);
    const preamble = Buffer.from("NXBK-header");
    const check = keyCheck(enc.checkKey, preamble);

    const privates = await openVault(kr, OLD);
    const priv = privates.get(kr.currentKeyId)!;
    const dec = deriveForDecrypt(priv, enc.ephemeralPublicKey, enc.hkdfSalt);
    expect(dec.fileKey.equals(enc.fileKey)).toBe(true);
    expect(keyCheckMatches(dec.checkKey, preamble, check)).toBe(true);
    expect(keyCheckMatches(dec.checkKey, Buffer.from("NXBK-hEader"), check)).toBe(false);

    const viaExport = await unwrapExport(currentKey(kr).exportWrap, OLD);
    expect(
      deriveForDecrypt(viaExport, enc.ephemeralPublicKey, enc.hkdfSalt).fileKey.equals(enc.fileKey),
    ).toBe(true);
  });

  it("senha errada → bad_backup_password", async () => {
    const kr = await generateKeyring(OLD);
    await openVault(kr, "senha errada qualquer").then(
      () => expect.unreachable(),
      (e) => expect(reason(e)).toBe("bad_backup_password"),
    );
  });

  it("recusa senha de backup curta ou comum", async () => {
    await generateKeyring("curta").then(
      () => expect.unreachable(),
      (e) => expect(reason(e)).toBe("password_policy"),
    );
    await generateKeyring("unbelievable").then(
      () => expect.unreachable(),
      (e) => expect(reason(e)).toBe("password_policy"),
    );
  });

  it("rotate: arquivo antigo abre com a senha nova; senha antiga não abre arquivos novos", async () => {
    const kr1 = await generateKeyring(OLD);
    const oldFile = deriveForEncrypt(currentKey(kr1).publicKey);
    const kr2 = await rotate(kr1, OLD, NEW);
    expect(kr2.currentKeyId).not.toBe(kr1.currentKeyId);
    expect(kr2.keys).toHaveLength(2);
    const newFile = deriveForEncrypt(currentKey(kr2).publicKey);

    // senha nova abre o cofre com as duas chaves
    const vault = await openVault(kr2, NEW);
    const oldPriv = vault.get(kr1.currentKeyId)!;
    expect(
      deriveForDecrypt(oldPriv, oldFile.ephemeralPublicKey, oldFile.hkdfSalt).fileKey.equals(oldFile.fileKey),
    ).toBe(true);
    await openVault(kr2, OLD).then(
      () => expect.unreachable(),
      (e) => expect(reason(e)).toBe("bad_backup_password"),
    );

    // quem tem a senha antiga e um arquivo antigo obtém só a chave antiga
    const leaked = await unwrapExport(kr1.keys[0]!.exportWrap, OLD);
    const attempt = deriveForDecrypt(leaked, newFile.ephemeralPublicKey, newFile.hkdfSalt);
    expect(attempt.fileKey.equals(newFile.fileKey)).toBe(false);
    // e o exportWrap da chave nova não abre com a senha antiga
    await unwrapExport(currentKey(kr2).exportWrap, OLD).then(
      () => expect.unreachable(),
      (e) => expect(reason(e)).toBe("bad_backup_password"),
    );
  });

  it("rotate exige a senha atual e valida a nova", async () => {
    const kr = await generateKeyring(OLD);
    await rotate(kr, "errada errada errada", NEW).then(
      () => expect.unreachable(),
      (e) => expect(reason(e)).toBe("bad_backup_password"),
    );
    await rotate(kr, OLD, "curta").then(
      () => expect.unreachable(),
      (e) => expect(reason(e)).toBe("password_policy"),
    );
  });

  it("recusa parâmetros de scrypt acima do limite em chave vinda de arquivo", async () => {
    const kr = await generateKeyring(OLD);
    const hostile = { ...currentKey(kr).exportWrap, kdf: { ...currentKey(kr).exportWrap.kdf, N: 2 ** 20 } };
    await unwrapExport(hostile, OLD).then(
      () => expect.unreachable(),
      (e) => expect(reason(e)).toBe("invalid_backup"),
    );
  });
});

describe("assinatura de procedência", () => {
  it("assina e verifica com a chave derivada da semente", () => {
    const seed = randomBytes(32).toString("base64url");
    const key = signingKeyFromSeed(seed);
    expect(signingKeyFromSeed(seed).publicRaw.equals(key.publicRaw)).toBe(true);
    const digest = sha256("conteúdo do arquivo");
    const sig = signDigest(key, digest);
    expect(verifyDigest(key.publicRaw, digest, sig)).toBe(true);
    expect(verifyDigest(key.publicRaw, sha256("outro"), sig)).toBe(false);
    const other = signingKeyFromSeed(randomBytes(32).toString("base64url"));
    expect(verifyDigest(other.publicRaw, digest, sig)).toBe(false);
    expect(verifyDigest(key.publicRaw, digest, Buffer.alloc(64))).toBe(false);
    expect(() => signingKeyFromSeed("curta")).toThrow();
  });
});
