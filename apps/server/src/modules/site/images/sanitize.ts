import { type ParsedImage, parseImage } from "./parse.ts";

// Saneador de imagens (research R11, FR-016): remove metadados **sem recodificar** (os pixels não
// mudam) e descarta tudo depois do fim lógico, o que neutraliza arquivos poliglotas.
// - JPEG: descarta APP1–APP15 e COM; mantém APP0, ICC (APP2 `ICC_PROFILE`) e APP14 (Adobe). Com
//   `Orientation` diferente de 1, grava um APP1 mínimo só com essa tag.
// - PNG: guarda só os chunks da lista permitida.
// - WebP: remove `EXIF` e `XMP ` (e qualquer chunk fora da lista) e limpa as flags no VP8X.

/** Chunks PNG mantidos: estrutura, cor e densidade. Texto, EXIF, data e o resto saem. */
const PNG_KEEP = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "cHRM",
  "gAMA",
  "iCCP",
  "sBIT",
  "sRGB",
  "cICP",
  "bKGD",
  "pHYs",
]);

/** Chunks WebP mantidos (imagem estática; animações são recusadas pelo parser). */
const WEBP_KEEP = new Set(["VP8X", "ICCP", "ALPH", "VP8 ", "VP8L"]);
/** Flags do VP8X: XMP (0x04) e EXIF (0x08). */
const VP8X_METADATA_FLAGS = 0x04 | 0x08;

export interface SanitizedImage {
  /** Bytes saneados (o SHA-256 deles é o nome do arquivo e a chave de deduplicação). */
  bytes: Uint8Array;
  /** Leitura dos bytes saneados (mesmas dimensões e orientação do original). */
  image: ParsedImage;
}

function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * APP1 EXIF mínimo, só com `Orientation` (big-endian): cabeçalho `Exif\0\0`, TIFF `MM`, IFD0 com
 * uma entrada e sem próximo IFD.
 */
export function orientationApp1(orientation: number): Uint8Array {
  const body = [
    ...[0x45, 0x78, 0x69, 0x66, 0x00, 0x00], // "Exif\0\0"
    ...[0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08], // TIFF MM, IFD0 no deslocamento 8
    ...[0x00, 0x01], // uma entrada
    ...[0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation & 0xff, 0x00, 0x00],
    ...[0x00, 0x00, 0x00, 0x00], // sem próximo IFD
  ];
  const len = body.length + 2;
  return Uint8Array.from([0xff, 0xe1, len >> 8, len & 0xff, ...body]);
}

function isIccApp2(b: Uint8Array, dataStart: number, end: number): boolean {
  const tag = "ICC_PROFILE\0";
  if (end - dataStart < tag.length) return false;
  for (let i = 0; i < tag.length; i++) if (b[dataStart + i] !== tag.charCodeAt(i)) return false;
  return true;
}

function sanitizeJpeg(b: Uint8Array, img: Extract<ParsedImage, { format: "jpeg" }>): Uint8Array {
  const parts: Uint8Array[] = [];
  let orientationWritten = img.orientation === 1;
  for (const s of img.segments) {
    const m = s.marker;
    const isApp = m >= 0xe0 && m <= 0xef;
    // o APP1 de orientação vai logo depois do SOI e dos APP0, antes de qualquer outro segmento
    if (!orientationWritten && m !== 0xd8 && m !== 0xe0) {
      parts.push(orientationApp1(img.orientation));
      orientationWritten = true;
    }
    if (m === 0xfe) continue; // COM
    if (isApp && m !== 0xe0 && m !== 0xee && !(m === 0xe2 && isIccApp2(b, s.dataStart, s.end))) continue;
    parts.push(b.subarray(s.start, s.end));
  }
  return concat(parts);
}

function sanitizePng(b: Uint8Array, img: Extract<ParsedImage, { format: "png" }>): Uint8Array {
  return concat([
    b.subarray(0, 8),
    ...img.chunks.filter((c) => PNG_KEEP.has(c.type)).map((c) => b.subarray(c.start, c.end)),
  ]);
}

function sanitizeWebp(b: Uint8Array, img: Extract<ParsedImage, { format: "webp" }>): Uint8Array {
  const kept = img.chunks
    .filter((c) => WEBP_KEEP.has(c.fourcc))
    .map((c) => Uint8Array.from(b.subarray(c.start, c.end)));
  const first = kept[0];
  if (img.vp8xFlags !== null && first) first[8] = img.vp8xFlags & ~VP8X_METADATA_FLAGS & 0xff;
  const body = concat(kept);
  const header = new Uint8Array(12);
  header.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  new DataView(header.buffer).setUint32(4, body.length + 4, true);
  header.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"
  return concat([header, body]);
}

/**
 * Valida (com `parseImage`) e saneia. Os bytes devolvidos são lidos de novo pelo parser: a saída
 * do saneador nunca escapa sem passar pela mesma validação da entrada.
 */
export function sanitizeImage(bytes: Uint8Array): SanitizedImage {
  const img = parseImage(bytes);
  const out =
    img.format === "jpeg"
      ? sanitizeJpeg(bytes, img)
      : img.format === "png"
        ? sanitizePng(bytes, img)
        : sanitizeWebp(bytes, img);
  const image = parseImage(out);
  if (image.end !== out.length) throw new Error("saneador: bytes depois do fim lógico");
  return { bytes: out, image };
}
