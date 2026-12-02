import { describe, expect, it } from "vitest";
import { AppError } from "../http/errors.ts";
import { hashPassword, ScryptQueue, scryptQueue, verifyDummy, verifyPassword } from "./password.ts";
import { randomToken, safeEqual, sha256Hex, temporaryPassword } from "./tokens.ts";

describe("scrypt", () => {
  it("gera hash no formato do data-model com os parâmetros padrão sem erro de maxmem", async () => {
    const h = await hashPassword("correct horse battery");
    expect(h).toMatch(/^scrypt\$131072\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(await verifyPassword("correct horse battery", h)).toEqual({ ok: true, needsRehash: false });
    expect((await verifyPassword("errada", h)).ok).toBe(false);
  });

  it("pede rehash quando os parâmetros guardados diferem dos atuais", async () => {
    const h = await hashPassword("outra senha boa", { N: 2 ** 14, r: 8, p: 1 });
    expect(await verifyPassword("outra senha boa", h)).toEqual({ ok: true, needsRehash: true });
  });

  it("hash malformado ou com parâmetros fora do limite nunca confere", async () => {
    expect((await verifyPassword("x", "texto")).ok).toBe(false);
    expect((await verifyPassword("x", `scrypt$1048576$8$1$${"A".repeat(22)}$${"A".repeat(43)}`)).ok).toBe(
      false,
    );
    await expect(verifyDummy("qualquer")).resolves.toBe(false);
  });

  it("executa um hash por vez", async () => {
    const order: string[] = [];
    await Promise.all([
      hashPassword("a1").then(() => order.push("a")),
      hashPassword("b2").then(() => order.push("b")),
    ]);
    expect(order).toEqual(["a", "b"]);
    expect(scryptQueue.pending).toBe(0);
  });

  it("recusa com `locked` quando a fila está cheia", async () => {
    const q = new ScryptQueue(1);
    let release!: () => void;
    const first = q.run(() => new Promise<void>((r) => (release = r)));
    const second = q.run(async () => {});
    await expect(q.run(async () => {})).rejects.toBeInstanceOf(AppError);
    release();
    await Promise.all([first, second]);
  });
});

describe("tokens", () => {
  it("gera tokens, hashes e compara em tempo constante", () => {
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sha256Hex("abc")).toHaveLength(64);
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    const t = temporaryPassword();
    expect(t).toMatch(/^[a-zA-Z2-9]{16}$/);
  });
});
