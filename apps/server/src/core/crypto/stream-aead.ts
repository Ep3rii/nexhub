import { createCipheriv, createDecipheriv } from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";

/**
 * AEAD por blocos no padrão STREAM (contracts/backup-format.md, "Cifragem", item 6).
 *
 * - Blocos de até `chunkSize` bytes cifrados com AES-256-GCM sob `fileKey`.
 * - Nonce (12 B) = `noncePrefix` (7 B) ‖ contador u32 BE ‖ flag de último bloco (1 B).
 * - O preâmbulo do arquivo (magic ‖ versão ‖ tamanho do header ‖ header ‖ keyCheck) é AAD do
 *   1º bloco.
 * - Cada bloco é gravado como `[len u32 BE][ciphertext (len B)][tag 16 B]`.
 *
 * O contador detecta reordenação; o flag de último detecta truncamento (o bloco que passa a ser
 * o último foi cifrado como "não último" e falha na autenticação). A `fileKey` é nova a cada
 * arquivo, então um nonce nunca se repete sob a mesma chave.
 *
 * Os blocos são liberados à medida que se autenticam; só o fim do stream (último bloco válido)
 * garante que nada foi truncado. Quem consome deve tratar o resultado como provisório até o
 * `finish` sem erro (a restauração extrai para uma área temporária).
 */

export const CHUNK_SIZE = 1024 * 1024;
export const TAG_LENGTH = 16;
const NONCE_PREFIX_LENGTH = 7;
const MAX_COUNTER = 0xffff_ffff;

export class StreamAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StreamAuthError";
  }
}

export interface StreamKeys {
  fileKey: Buffer;
  /** 7 bytes, únicos por arquivo */
  noncePrefix: Buffer;
  /** AAD do 1º bloco (preâmbulo do arquivo) */
  aad: Buffer;
  chunkSize?: number;
}

function check(keys: StreamKeys): number {
  if (keys.fileKey.length !== 32) throw new Error("fileKey deve ter 32 bytes");
  if (keys.noncePrefix.length !== NONCE_PREFIX_LENGTH) throw new Error("noncePrefix deve ter 7 bytes");
  const size = keys.chunkSize ?? CHUNK_SIZE;
  if (!Number.isInteger(size) || size < 1 || size > 16 * 1024 * 1024) throw new Error("chunkSize inválido");
  return size;
}

function nonce(prefix: Buffer, counter: number, last: boolean): Buffer {
  const n = Buffer.alloc(12);
  prefix.copy(n, 0);
  n.writeUInt32BE(counter, NONCE_PREFIX_LENGTH);
  n[11] = last ? 1 : 0;
  return n;
}

/** Cifra o texto em claro recebido em blocos STREAM. */
export function createEncryptStream(keys: StreamKeys): Transform {
  const size = check(keys);
  let pending: Buffer[] = [];
  let pendingLength = 0;
  /** Bloco completo retido até saber se é o último. */
  let held: Buffer | null = null;
  let counter = 0;

  const seal = (plain: Buffer, last: boolean): Buffer => {
    if (counter > MAX_COUNTER) throw new Error("Arquivo grande demais para o formato");
    const cipher = createCipheriv("aes-256-gcm", keys.fileKey, nonce(keys.noncePrefix, counter, last));
    if (counter === 0) cipher.setAAD(keys.aad);
    const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(ct.length);
    counter += 1;
    return Buffer.concat([len, ct, cipher.getAuthTag()]);
  };

  return new Transform({
    transform(chunk: Buffer, _enc, cb: TransformCallback) {
      try {
        pending.push(chunk);
        pendingLength += chunk.length;
        while (pendingLength >= size) {
          const all = Buffer.concat(pending);
          const block = all.subarray(0, size);
          const rest = all.subarray(size);
          pending = rest.length > 0 ? [rest] : [];
          pendingLength = rest.length;
          // há mais dados depois do bloco retido: ele não é o último
          if (held) this.push(seal(held, false));
          held = Buffer.from(block);
        }
        cb();
      } catch (err) {
        cb(err as Error);
      }
    },
    flush(cb: TransformCallback) {
      try {
        const tail = Buffer.concat(pending);
        if (held && tail.length > 0) {
          this.push(seal(held, false));
          this.push(seal(tail, true));
        } else if (held) {
          this.push(seal(held, true));
        } else {
          // texto vazio ou menor que um bloco: um único bloco, o último
          this.push(seal(tail, true));
        }
        cb();
      } catch (err) {
        cb(err as Error);
      }
    },
  });
}

/**
 * Decifra blocos STREAM. Falha de autenticação, bloco maior que `chunkSize`, bloco final
 * ausente (truncamento), reordenação ou bytes sobrando → `StreamAuthError`.
 */
export function createDecryptStream(keys: StreamKeys): Transform {
  const size = check(keys);
  let buf: Buffer = Buffer.alloc(0);
  /** Registro completo retido até saber se é o último. */
  let held: { ct: Buffer; tag: Buffer } | null = null;
  let counter = 0;

  const open = (rec: { ct: Buffer; tag: Buffer }, last: boolean): Buffer => {
    if (counter > MAX_COUNTER) throw new StreamAuthError("Contador de blocos excedido");
    const decipher = createDecipheriv("aes-256-gcm", keys.fileKey, nonce(keys.noncePrefix, counter, last));
    if (counter === 0) decipher.setAAD(keys.aad);
    decipher.setAuthTag(rec.tag);
    try {
      const plain = Buffer.concat([decipher.update(rec.ct), decipher.final()]);
      counter += 1;
      return plain;
    } catch {
      throw new StreamAuthError(`Bloco ${counter} não autenticado`);
    }
  };

  return new Transform({
    transform(chunk: Buffer, _enc, cb: TransformCallback) {
      try {
        buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
        for (;;) {
          if (buf.length < 4) break;
          const len = buf.readUInt32BE(0);
          if (len > size) throw new StreamAuthError("Bloco maior que o permitido");
          const total = 4 + len + TAG_LENGTH;
          if (buf.length < total) break;
          const rec = { ct: buf.subarray(4, 4 + len), tag: buf.subarray(4 + len, total) };
          buf = buf.subarray(total);
          // chegou outro registro: o retido não é o último
          if (held) this.push(open(held, false));
          held = { ct: Buffer.from(rec.ct), tag: Buffer.from(rec.tag) };
        }
        cb();
      } catch (err) {
        cb(err as Error);
      }
    },
    flush(cb: TransformCallback) {
      try {
        if (buf.length > 0) throw new StreamAuthError("Bloco incompleto no fim do arquivo");
        if (!held) throw new StreamAuthError("Arquivo sem blocos");
        this.push(open(held, true));
        cb();
      } catch (err) {
        cb(err as Error);
      }
    },
  });
}
