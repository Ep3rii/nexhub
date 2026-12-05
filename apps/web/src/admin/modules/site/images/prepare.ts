import { formatBytes, formatNumber } from "@nexhub/shared/i18n/format";

/**
 * Preparo de uma imagem antes do envio (T092; FR-016, research R11). Código só do painel:
 *
 * 1. o tipo informado pelo navegador precisa ser PNG, JPEG ou WebP (o servidor confere de novo
 *    pelos bytes; aqui é só para avisar antes de enviar);
 * 2. `img.decode()` precisa dar certo (arquivo legível pelo navegador);
 * 3. **só quando o lado passa de 2.560 px** a imagem é reduzida no navegador
 *    (`createImageBitmap` e canvas, depois JPEG para JPEG e WebP para os demais, qualidade 0,85);
 * 4. o arquivo (já reduzido, quando for o caso) acima do limite efetivo `maxBytes` de
 *    `GET /site/images` é recusado com "A imagem tem X MB; o limite é Y MB". O painel **não**
 *    reduz para caber no limite de tamanho.
 *
 * A decodificação e a redução ficam atrás de `ImageCodec` para os testes (o jsdom não decodifica
 * imagens nem tem canvas).
 */

export const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
/** Valor do `accept` dos campos de arquivo. */
export const ACCEPT_ATTRIBUTE = ACCEPTED_IMAGE_TYPES.join(",");
/** Lado máximo antes da redução no navegador (research R11). */
export const MAX_EDGE = 2560;
/** Qualidade do JPEG/WebP gerado na redução. */
export const RESIZE_QUALITY = 0.85;

export const MESSAGES = {
  type: "Envie uma imagem PNG, JPEG ou WebP.",
  decode: "Não foi possível ler a imagem. Confira se o arquivo é PNG, JPEG ou WebP e se não está corrompido.",
  resize: `Não foi possível reduzir a imagem no navegador. Reduza-a para no máximo ${formatNumber(MAX_EDGE)} px de lado e tente de novo.`,
} as const;

/** "A imagem tem X MB; o limite é Y MB." (MB = 1.048.576 bytes, uma casa truncada, `format.ts`). */
export function tooLargeMessage(bytes: number, maxBytes: number): string {
  return `A imagem tem ${formatBytes(bytes)}; o limite é ${formatBytes(maxBytes)}.`;
}

export interface ImageCodec {
  /** Decodifica a imagem (`img.decode()`) e devolve as dimensões já com a orientação aplicada. */
  decode(file: Blob): Promise<{ width: number; height: number }>;
  /** Redesenha a imagem nas dimensões pedidas e codifica no tipo pedido. */
  resize(file: Blob, width: number, height: number, type: string, quality: number): Promise<Blob>;
}

export type PreparedImage =
  | { ok: true; blob: Blob; width: number; height: number; resized: boolean }
  | { ok: false; message: string };

/** Dimensões depois da redução, ou `null` quando o lado maior não passa de `maxEdge`. */
export function targetSize(
  width: number,
  height: number,
  maxEdge = MAX_EDGE,
): { width: number; height: number } | null {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return null;
  const scale = maxEdge / longest;
  return {
    width: Math.min(maxEdge, Math.max(1, Math.round(width * scale))),
    height: Math.min(maxEdge, Math.max(1, Math.round(height * scale))),
  };
}

/** JPEG continua JPEG; PNG e WebP viram WebP (mantém a transparência). */
export function resizeType(sourceType: string): "image/jpeg" | "image/webp" {
  return sourceType === "image/jpeg" ? "image/jpeg" : "image/webp";
}

function isAccepted(type: string): boolean {
  return (ACCEPTED_IMAGE_TYPES as readonly string[]).includes(type);
}

/** Confere, reduz quando preciso e aplica o limite efetivo; nunca envia nada. */
export async function prepareImageUpload(
  file: Blob,
  maxBytes: number,
  codec: ImageCodec = browserCodec,
): Promise<PreparedImage> {
  // tipo vazio (alguns sistemas não informam): quem decide é a decodificação e o servidor
  if (file.type !== "" && !isAccepted(file.type)) return { ok: false, message: MESSAGES.type };

  let size: { width: number; height: number };
  try {
    size = await codec.decode(file);
  } catch {
    return { ok: false, message: MESSAGES.decode };
  }
  if (!(size.width > 0 && size.height > 0)) return { ok: false, message: MESSAGES.decode };

  const target = targetSize(size.width, size.height);
  let blob = file;
  if (target) {
    try {
      blob = await codec.resize(file, target.width, target.height, resizeType(file.type), RESIZE_QUALITY);
    } catch {
      return { ok: false, message: MESSAGES.resize };
    }
  }

  if (blob.size > maxBytes) return { ok: false, message: tooLargeMessage(blob.size, maxBytes) };
  const final = target ?? size;
  return { ok: true, blob, width: final.width, height: final.height, resized: target !== null };
}

/** Implementação do navegador: `<img>` + `decode()`, `createImageBitmap` e canvas. */
export const browserCodec: ImageCodec = {
  async decode(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  async resize(file, width, height, type, quality) {
    // sem `resizeWidth`/`resizeHeight`: a ordem entre orientação EXIF e redução varia entre
    // navegadores (foto girada sairia distorcida); a escala fica no `drawImage`, já orientada
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas indisponível");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, width, height);
      const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
      if (!out) throw new Error("falha ao codificar");
      return out;
    } finally {
      bitmap.close();
    }
  },
};
