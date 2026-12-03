import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { describe, expect, it } from "vitest";
import {
  createDecryptStream,
  createEncryptStream,
  StreamAuthError,
  type StreamKeys,
  TAG_LENGTH,
} from "./stream-aead.ts";

// T083: ida e volta, adulteração, truncamento, reordenação e chave errada.

const SIZE = 64; // blocos pequenos para exercitar vários blocos com poucos bytes

function keys(over: Partial<StreamKeys> = {}): StreamKeys {
  return {
    fileKey: randomBytes(32),
    noncePrefix: randomBytes(7),
    aad: Buffer.from("MIBK-preambulo"),
    chunkSize: SIZE,
    ...over,
  };
}

/** Passa `input` pelo stream, em pedaços de tamanho variado. */
async function run(stream: NodeJS.ReadWriteStream, input: Buffer, piece = 17): Promise<Buffer> {
  const parts: Buffer[] = [];
  for (let i = 0; i < input.length; i += piece) parts.push(input.subarray(i, i + piece));
  const out: Buffer[] = [];
  await pipeline(Readable.from(parts), stream, async (source: AsyncIterable<Buffer>) => {
    for await (const c of source) out.push(c);
  });
  return Buffer.concat(out);
}

const encrypt = (k: StreamKeys, plain: Buffer) => run(createEncryptStream(k), plain);
const decrypt = (k: StreamKeys, data: Buffer, piece?: number) => run(createDecryptStream(k), data, piece);

/** Separa os registros `[len][ct][tag]`. */
function records(data: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let i = 0;
  while (i < data.length) {
    const len = data.readUInt32BE(i);
    out.push(data.subarray(i, i + 4 + len + TAG_LENGTH));
    i += 4 + len + TAG_LENGTH;
  }
  return out;
}

describe("stream-aead", () => {
  it.each([
    ["vazio", 0],
    ["menor que um bloco", 10],
    ["exatamente um bloco", SIZE],
    ["vários blocos com resto", SIZE * 3 + 5],
    ["múltiplo exato de blocos", SIZE * 4],
  ])("ida e volta: %s", async (_label, length) => {
    const k = keys();
    const plain = randomBytes(length);
    const sealed = await encrypt(k, plain);
    expect(sealed.length).toBe(plain.length + Math.max(1, Math.ceil(length / SIZE)) * (4 + TAG_LENGTH));
    for (const piece of [1, 7, 1000]) expect(await decrypt(k, sealed, piece)).toEqual(plain);
  });

  it("chave errada, prefixo de nonce errado ou AAD (header) adulterada falham", async () => {
    const k = keys();
    const sealed = await encrypt(k, randomBytes(SIZE * 2 + 3));
    await expect(decrypt({ ...k, fileKey: randomBytes(32) }, sealed)).rejects.toThrow(StreamAuthError);
    await expect(decrypt({ ...k, noncePrefix: randomBytes(7) }, sealed)).rejects.toThrow(StreamAuthError);
    await expect(decrypt({ ...k, aad: Buffer.from("MIBK-adulterado") }, sealed)).rejects.toThrow(
      StreamAuthError,
    );
  });

  it("um bit trocado no texto cifrado, na tag ou no tamanho falha", async () => {
    const k = keys();
    const sealed = await encrypt(k, randomBytes(SIZE * 3));
    const second = 4 + SIZE + TAG_LENGTH; // início do 2º registro
    for (const offset of [10, second + 4 + 3, second - 1, sealed.length - 1]) {
      const bad = Buffer.from(sealed);
      bad[offset] = (bad[offset] ?? 0) ^ 0x01;
      await expect(decrypt(k, bad), `offset ${offset}`).rejects.toThrow(StreamAuthError);
    }
    const badLen = Buffer.from(sealed);
    badLen.writeUInt32BE(SIZE - 1, 0);
    await expect(decrypt(k, badLen)).rejects.toThrow(StreamAuthError);
  });

  it("truncamento: sem o último bloco, ou cortado no meio, falha", async () => {
    const k = keys();
    const recs = records(await encrypt(k, randomBytes(SIZE * 3 + 9)));
    expect(recs).toHaveLength(4);
    await expect(decrypt(k, Buffer.concat(recs.slice(0, 3)))).rejects.toThrow(StreamAuthError);
    await expect(decrypt(k, Buffer.concat(recs).subarray(0, -5))).rejects.toThrow(StreamAuthError);
    await expect(decrypt(k, Buffer.alloc(0))).rejects.toThrow(StreamAuthError);
  });

  it("reordenação, duplicação e bytes extras no fim falham", async () => {
    const k = keys();
    const recs = records(await encrypt(k, randomBytes(SIZE * 3 + 9)));
    const [a, b, c, d] = recs as [Buffer, Buffer, Buffer, Buffer];
    await expect(decrypt(k, Buffer.concat([a, c, b, d]))).rejects.toThrow(StreamAuthError);
    await expect(decrypt(k, Buffer.concat([a, b, b, c, d]))).rejects.toThrow(StreamAuthError);
    await expect(decrypt(k, Buffer.concat([...recs, Buffer.from([0])]))).rejects.toThrow(StreamAuthError);
    // registro extra válido de outro arquivo depois do último
    await expect(decrypt(k, Buffer.concat([...recs, d]))).rejects.toThrow(StreamAuthError);
  });

  it("bloco declarado maior que o tamanho máximo é recusado sem esperar os dados", async () => {
    const k = keys();
    const header = Buffer.alloc(4);
    header.writeUInt32BE(SIZE + 1);
    await expect(decrypt(k, header)).rejects.toThrow("Bloco maior que o permitido");
  });

  it("dois arquivos com a mesma chave e prefixos diferentes não se misturam", async () => {
    const k1 = keys();
    const k2 = { ...k1, noncePrefix: randomBytes(7) };
    const r1 = records(await encrypt(k1, randomBytes(SIZE * 2)));
    const r2 = records(await encrypt(k2, randomBytes(SIZE * 2)));
    await expect(decrypt(k1, Buffer.concat([r1[0] as Buffer, r2[1] as Buffer]))).rejects.toThrow(
      StreamAuthError,
    );
  });
});
