import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { csvTooLargeError } from "./csv-import-errors.ts";

const MAX_CSV_MEBIBYTES = 2;
const MAX_CSV_BYTES = MAX_CSV_MEBIBYTES * 1024 * 1024;

const tooManyBytesError = () => csvTooLargeError(`A planilha passa do limite de ${MAX_CSV_MEBIBYTES} MB.`);

async function collectChunks(stream: Readable): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let received = 0;
  for await (const chunk of stream as AsyncIterable<Uint8Array>) {
    received += chunk.length;
    if (received > MAX_CSV_BYTES) throw tooManyBytesError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, received);
}

/** Corpo bruto do envio. O `Content-Type` não conta: só os bytes são conferidos (Constituição I). */
export async function readCsvUpload(request: Request): Promise<Uint8Array> {
  // tamanho declarado acima do limite: recusa antes de ler
  if (Number(request.headers.get("content-length") ?? "0") > MAX_CSV_BYTES) throw tooManyBytesError();
  if (!request.body) return new Uint8Array();
  const stream = Readable.fromWeb(request.body as unknown as WebReadableStream<Uint8Array>);
  try {
    return await collectChunks(stream);
  } finally {
    // recusa no meio do envio: o resto do corpo não é mais lido
    stream.destroy();
  }
}
