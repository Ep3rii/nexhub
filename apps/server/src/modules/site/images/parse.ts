import { crc32 } from "node:zlib";

// Parser de imagens (research R11, FR-016): identifica o tipo **pelos bytes** (ignora extensão e
// `Content-Type`), confere que todo chunk e segmento cabe no arquivo, lê as dimensões e acha o fim
// lógico. JS puro, sem dependência. O saneador (`sanitize.ts`) usa as peças descritas aqui.

/** Lado máximo em px (data-model.md `site_images.width` e `site_images.height`). */
export const IMAGE_MAX_SIDE = 8192;
/** Largura × altura máxima (40 MP). */
export const IMAGE_MAX_PIXELS = 40_000_000;

export type ImageErrorCode = "unsupported_type" | "image_dimensions" | "image_animated" | "image_corrupt";

/** Recusa do parser; o `code` é o `reason` da resposta `400 validation` (contracts/api.md). */
export class ImageError extends Error {
  readonly code: ImageErrorCode;
  constructor(code: ImageErrorCode, message: string) {
    super(message);
    this.name = "ImageError";
    this.code = code;
  }
}

export type ImageFormat = "png" | "jpeg" | "webp";

/** Trecho `[start, end)` do arquivo original. */
export interface Span {
  start: number;
  end: number;
}

/** Chunk PNG: `type` de 4 letras; o trecho inclui tamanho, tipo, dados e CRC. */
export interface PngChunk extends Span {
  type: string;
}

/**
 * Segmento JPEG a partir do marcador (`FF xx`). No SOS o trecho inclui os dados comprimidos até o
 * próximo marcador. `dataStart` é o início do conteúdo (depois do campo de tamanho).
 */
export interface JpegSegment extends Span {
  marker: number;
  dataStart: number;
}

/** Chunk RIFF do WebP: trecho com cabeçalho, dados e o byte de preenchimento. */
export interface WebpChunk extends Span {
  fourcc: string;
  dataStart: number;
  size: number;
}

interface ParsedBase {
  mime: "image/png" | "image/jpeg" | "image/webp";
  ext: "png" | "jpg" | "webp";
  /** Dimensões codificadas. */
  width: number;
  height: number;
  /** Tag EXIF `Orientation` (1–8); só lida no JPEG, 1 nos demais. */
  orientation: number;
  /** Dimensões de exibição (trocadas nas orientações 5–8). */
  displayWidth: number;
  displayHeight: number;
  /** Fim lógico: tudo depois dele é descartado pelo saneador (poliglotas). */
  end: number;
}

export type ParsedImage =
  | (ParsedBase & { format: "png"; chunks: PngChunk[] })
  | (ParsedBase & { format: "jpeg"; segments: JpegSegment[] })
  | (ParsedBase & { format: "webp"; chunks: WebpChunk[]; vp8xFlags: number | null });

const corrupt = (detail: string) => new ImageError("image_corrupt", `Imagem corrompida: ${detail}.`);

function u16be(b: Uint8Array, o: number): number {
  return (b[o]! << 8) | b[o + 1]!;
}
function u32be(b: Uint8Array, o: number): number {
  return ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
}
function u16le(b: Uint8Array, o: number): number {
  return b[o]! | (b[o + 1]! << 8);
}
function u24le(b: Uint8Array, o: number): number {
  return b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);
}
function u32le(b: Uint8Array, o: number): number {
  return (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
}
function ascii(b: Uint8Array, o: number, n: number): string {
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i]!);
  return s;
}

/** Limites de lado e de área (data-model.md); zero é estrutura inválida. */
function checkDimensions(width: number, height: number): void {
  if (width < 1 || height < 1) throw corrupt("dimensões zeradas");
  if (width > IMAGE_MAX_SIDE || height > IMAGE_MAX_SIDE || width * height > IMAGE_MAX_PIXELS) {
    throw new ImageError(
      "image_dimensions",
      `A imagem tem ${width}×${height} px; o limite é ${IMAGE_MAX_SIDE} px por lado e 40 megapixels.`,
    );
  }
}

function base(
  format: ImageFormat,
  width: number,
  height: number,
  orientation: number,
  end: number,
): ParsedBase {
  const swap = orientation >= 5 && orientation <= 8;
  return {
    mime: format === "png" ? "image/png" : format === "jpeg" ? "image/jpeg" : "image/webp",
    ext: format === "png" ? "png" : format === "jpeg" ? "jpg" : "webp",
    width,
    height,
    orientation,
    displayWidth: swap ? height : width,
    displayHeight: swap ? width : height,
    end,
  };
}

// ------------------------------------------------------------------ PNG

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function parsePng(b: Uint8Array): ParsedImage {
  const chunks: PngChunk[] = [];
  let o = 8;
  let width = 0;
  let height = 0;
  let sawIdat = false;
  let sawEnd = false;
  while (!sawEnd) {
    if (o + 12 > b.length) throw corrupt("chunk PNG truncado");
    const len = u32be(b, o);
    if (len > 0x7fffffff || o + 12 + len > b.length) throw corrupt("chunk PNG passa do fim do arquivo");
    const type = ascii(b, o + 4, 4);
    if (!/^[A-Za-z]{4}$/.test(type)) throw corrupt("tipo de chunk PNG inválido");
    const crc = u32be(b, o + 8 + len);
    if (crc32(b.subarray(o + 4, o + 8 + len)) !== crc) throw corrupt("CRC de chunk PNG inválido");
    if (chunks.length === 0) {
      if (type !== "IHDR" || len !== 13) throw corrupt("o primeiro chunk PNG não é o IHDR");
      width = u32be(b, o + 8);
      height = u32be(b, o + 12);
      checkDimensions(width, height);
    } else if (type === "IHDR") {
      throw corrupt("IHDR repetido");
    }
    // APNG: `acTL` declara a animação (recusada); `fcTL`/`fdAT` só existem com ela
    if (type === "acTL" || type === "fcTL" || type === "fdAT") {
      throw new ImageError("image_animated", "Imagens animadas não são aceitas.");
    }
    if (type === "IDAT") sawIdat = true;
    if (type === "IEND") sawEnd = true;
    chunks.push({ type, start: o, end: o + 12 + len });
    o += 12 + len;
  }
  if (!sawIdat) throw corrupt("PNG sem dados de imagem");
  return { ...base("png", width, height, 1, o), format: "png", chunks };
}

// ------------------------------------------------------------------ JPEG

/** SOFn com dimensões (exclui DHT `C4`, JPG `C8` e DAC `CC`). */
function isSof(m: number): boolean {
  return m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
}

/** `Orientation` (0x0112) do IFD0 de um APP1 EXIF; qualquer leitura fora dos limites → 1. */
export function exifOrientation(b: Uint8Array, start: number, end: number): number {
  if (end - start < 14 || ascii(b, start, 6) !== "Exif\0\0") return 1;
  const t = start + 6;
  const order = ascii(b, t, 2);
  if (order !== "II" && order !== "MM") return 1;
  const le = order === "II";
  const r16 = (o: number) => (le ? u16le(b, o) : u16be(b, o));
  const r32 = (o: number) => (le ? u32le(b, o) : u32be(b, o));
  if (r16(t + 2) !== 42) return 1;
  const ifd = t + r32(t + 4);
  if (ifd + 2 > end) return 1;
  const count = r16(ifd);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) return 1;
    if (r16(e) === 0x0112 && r16(e + 2) === 3 && r32(e + 4) === 1) {
      const v = r16(e + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

function parseJpeg(b: Uint8Array): ParsedImage {
  const segments: JpegSegment[] = [{ marker: 0xd8, start: 0, end: 2, dataStart: 2 }];
  let o = 2;
  let width = 0;
  let height = 0;
  let orientation = 1;
  let sawSof = false;
  let sawSos = false;
  for (;;) {
    if (o >= b.length) throw corrupt("JPEG sem fim (EOI)");
    if (b[o] !== 0xff) throw corrupt("marcador JPEG esperado");
    const start = o;
    // bytes de preenchimento `FF` antes do marcador
    while (o < b.length && b[o] === 0xff) o++;
    if (o >= b.length) throw corrupt("JPEG truncado");
    const marker = b[o]!;
    o++;
    if (marker === 0x00) throw corrupt("marcador JPEG inválido");
    if (marker === 0xd9) {
      if (!sawSos) throw corrupt("JPEG sem dados de imagem");
      segments.push({ marker, start, end: o, dataStart: o });
      break;
    }
    if (marker === 0xd8) throw corrupt("SOI repetido");
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      // marcadores sem tamanho (RST e TEM) fora de uma varredura
      segments.push({ marker, start, end: o, dataStart: o });
      continue;
    }
    if (o + 2 > b.length) throw corrupt("segmento JPEG truncado");
    const len = u16be(b, o);
    if (len < 2 || o + len > b.length) throw corrupt("segmento JPEG passa do fim do arquivo");
    const dataStart = o + 2;
    let end = o + len;
    if (isSof(marker)) {
      if (sawSof) throw corrupt("mais de um quadro (SOF)");
      if (len < 8) throw corrupt("SOF curto");
      height = u16be(b, dataStart + 1);
      width = u16be(b, dataStart + 3);
      checkDimensions(width, height);
      sawSof = true;
    } else if (marker === 0xe1 && orientation === 1) {
      orientation = exifOrientation(b, dataStart, end);
    } else if (marker === 0xda) {
      if (!sawSof) throw corrupt("varredura antes do quadro");
      sawSos = true;
      // dados comprimidos até o próximo marcador que não seja `FF 00` nem RST
      let p = end;
      for (;;) {
        if (p + 1 >= b.length) throw corrupt("varredura JPEG truncada");
        if (b[p] === 0xff) {
          const n = b[p + 1]!;
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7) || n === 0xff) {
            p += n === 0xff ? 1 : 2;
            continue;
          }
          break;
        }
        p++;
      }
      end = p;
    }
    segments.push({ marker, start, end, dataStart });
    o = end;
  }
  return { ...base("jpeg", width, height, orientation, o), format: "jpeg", segments };
}

// ------------------------------------------------------------------ WebP

/** Dimensões de um chunk `VP8 ` (quadro-chave) ou `VP8L`. */
function vp8Dimensions(b: Uint8Array, c: WebpChunk): { width: number; height: number } {
  const d = c.dataStart;
  if (c.fourcc === "VP8 ") {
    if (c.size < 10) throw corrupt("VP8 curto");
    if ((b[d]! & 1) !== 0) throw corrupt("VP8 sem quadro-chave");
    if (b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a) throw corrupt("assinatura VP8 inválida");
    return { width: u16le(b, d + 6) & 0x3fff, height: u16le(b, d + 8) & 0x3fff };
  }
  if (c.size < 5) throw corrupt("VP8L curto");
  if (b[d] !== 0x2f) throw corrupt("assinatura VP8L inválida");
  const bits = u32le(b, d + 1);
  if (bits >>> 29 !== 0) throw corrupt("versão VP8L desconhecida");
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

function parseWebp(b: Uint8Array): ParsedImage {
  const riffSize = u32le(b, 4);
  const end = 8 + riffSize;
  if (riffSize < 4 || riffSize % 2 !== 0 || end > b.length) throw corrupt("tamanho RIFF inválido");
  const chunks: WebpChunk[] = [];
  let o = 12;
  while (o < end) {
    if (o + 8 > end) throw corrupt("chunk WebP truncado");
    const fourcc = ascii(b, o, 4);
    if (!/^[\x20-\x7e]{4}$/.test(fourcc)) throw corrupt("tipo de chunk WebP inválido");
    const size = u32le(b, o + 4);
    const next = o + 8 + size + (size % 2);
    if (size > 0x7fffffff || next > end) throw corrupt("chunk WebP passa do fim do RIFF");
    chunks.push({ fourcc, start: o, end: next, dataStart: o + 8, size });
    o = next;
  }
  const first = chunks[0];
  if (!first) throw corrupt("WebP vazio");
  if (chunks.some((c) => c.fourcc === "ANIM" || c.fourcc === "ANMF")) {
    throw new ImageError("image_animated", "Imagens animadas não são aceitas.");
  }
  let width: number;
  let height: number;
  let vp8xFlags: number | null = null;
  if (first.fourcc === "VP8X") {
    if (first.size < 10) throw corrupt("VP8X curto");
    vp8xFlags = b[first.dataStart]!;
    if (vp8xFlags & 0x02) throw new ImageError("image_animated", "Imagens animadas não são aceitas.");
    width = u24le(b, first.dataStart + 4) + 1;
    height = u24le(b, first.dataStart + 7) + 1;
    checkDimensions(width, height);
    const image = chunks.filter((c) => c.fourcc === "VP8 " || c.fourcc === "VP8L");
    if (image.length !== 1) throw corrupt("WebP sem um único bitstream de imagem");
    const inner = vp8Dimensions(b, image[0]!);
    if (inner.width !== width || inner.height !== height) throw corrupt("dimensões VP8X divergentes");
  } else if (first.fourcc === "VP8 " || first.fourcc === "VP8L") {
    if (chunks.length !== 1) throw corrupt("WebP simples com chunks extras");
    ({ width, height } = vp8Dimensions(b, first));
    checkDimensions(width, height);
  } else {
    throw corrupt("primeiro chunk WebP desconhecido");
  }
  return { ...base("webp", width, height, 1, end), format: "webp", chunks, vp8xFlags };
}

// ------------------------------------------------------------------ entrada

/**
 * Identifica e valida a imagem. Lança `ImageError` com `unsupported_type` (nem PNG, nem JPEG,
 * nem WebP pelos bytes iniciais), `image_dimensions`, `image_animated` ou `image_corrupt`.
 */
export function parseImage(bytes: Uint8Array): ParsedImage {
  const b = bytes;
  if (b.length >= 8 && PNG_SIG.every((v, i) => b[i] === v)) return parsePng(b);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return parseJpeg(b);
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return parseWebp(b);
  throw new ImageError("unsupported_type", "Envie uma imagem PNG, JPEG ou WebP.");
}
