import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { IMAGE_MAX_PIXELS, IMAGE_MAX_SIDE, ImageError, type ImageErrorCode, parseImage } from "./parse.ts";
import { orientationApp1, sanitizeImage } from "./sanitize.ts";

/**
 * T055: parser e saneador de imagens (research R11, FR-016). As imagens ficam em
 * `apps/server/test/fixtures/images/` (geradas por `gerar.mjs`): bases sem metadados, variantes
 * com EXIF/GPS e amostras hostis (SVG disfarçado, bomba, animação, truncado, poliglota).
 */

const FIXTURES = resolve(fileURLToPath(import.meta.url), "../../../../../test/fixtures/images");
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const text = (s: string) => new TextEncoder().encode(s);

/** Os bytes contêm a sequência ASCII? */
function contains(b: Uint8Array, s: string): boolean {
  return Buffer.from(b).includes(Buffer.from(s, "latin1"));
}

function codeOf(fn: () => unknown): ImageErrorCode | "ok" | "outro" {
  try {
    fn();
    return "ok";
  } catch (err) {
    return err instanceof ImageError ? err.code : "outro";
  }
}

/** PNG da base com outro IHDR (CRC refeito): só o cabeçalho muda. */
function pngWithSize(width: number, height: number): Uint8Array {
  const b = fixture("base.png");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  v.setUint32(16, width);
  v.setUint32(20, height);
  v.setUint32(29, crc32(b.subarray(12, 29)));
  return b;
}

/** JPEG da base com outro SOF0 (altura e largura). */
function jpegWithSize(width: number, height: number): Uint8Array {
  const b = fixture("base.jpg");
  for (let o = 2; o < b.length; ) {
    const m = b[o + 1]!;
    const len = (b[o + 2]! << 8) | b[o + 3]!;
    if (m === 0xc0 || m === 0xc2) {
      b.set([height >> 8, height & 255, width >> 8, width & 255], o + 5);
      return b;
    }
    o += 2 + len;
  }
  throw new Error("SOF não encontrado na base");
}

/** Bytes de `img` sem o APP1 de orientação gravado pelo saneador (se houver). */
function withoutOrientationApp1(b: Uint8Array, orientation: number): Uint8Array {
  const app1 = Buffer.from(orientationApp1(orientation));
  const at = Buffer.from(b).indexOf(app1);
  if (at < 0) return b;
  return Uint8Array.from([...b.subarray(0, at), ...b.subarray(at + app1.length)]);
}

describe("parseImage: tipo pelos bytes", () => {
  it.each([
    ["base.png", "image/png", "png", 32, 24],
    ["base.jpg", "image/jpeg", "jpg", 64, 48],
    ["base.webp", "image/webp", "webp", 64, 48],
  ])("%s → %s", (name, mime, ext, width, height) => {
    const img = parseImage(fixture(name));
    expect(img).toMatchObject({ mime, ext, width, height, displayWidth: width, displayHeight: height });
  });

  it("ignora a extensão: SVG com nome .png é unsupported_type", () => {
    expect(codeOf(() => parseImage(fixture("svg-disfarcado.png")))).toBe("unsupported_type");
  });

  it.each([
    ["vazio", new Uint8Array()],
    ["GIF", text("GIF89a\x01\x00\x01\x00\x00\x00\x00;")],
    ["HTML", text("<!doctype html><script>alert(1)</script>")],
    ["PDF", text("%PDF-1.7\n")],
    ["RIFF que não é WebP", text("RIFF\x04\x00\x00\x00WAVE")],
    ["assinatura PNG incompleta", Uint8Array.from([0x89, 0x50, 0x4e, 0x47])],
  ])("%s → unsupported_type", (_name, bytes) => {
    expect(codeOf(() => parseImage(bytes))).toBe("unsupported_type");
  });
});

describe("parseImage: limites, animação e estrutura", () => {
  it("recusa a bomba de 50000×50000 com image_dimensions", () => {
    expect(codeOf(() => parseImage(fixture("bomba-50k.png")))).toBe("image_dimensions");
  });

  it("aplica o lado de 8.192 px e os 40 MP nos três formatos", () => {
    expect(IMAGE_MAX_SIDE).toBe(8192);
    expect(IMAGE_MAX_PIXELS).toBe(40_000_000);
    // 8192 × 4882 = 39.993.344 px: no limite
    expect(parseImage(pngWithSize(8192, 4882))).toMatchObject({ width: 8192, height: 4882 });
    expect(codeOf(() => parseImage(pngWithSize(8193, 1)))).toBe("image_dimensions");
    expect(codeOf(() => parseImage(pngWithSize(8000, 5001)))).toBe("image_dimensions");
    expect(codeOf(() => parseImage(jpegWithSize(9000, 10)))).toBe("image_dimensions");
    expect(codeOf(() => parseImage(jpegWithSize(8000, 6000)))).toBe("image_dimensions");
    expect(parseImage(jpegWithSize(8192, 100))).toMatchObject({ width: 8192, height: 100 });
  });

  it("dimensão zero é image_corrupt", () => {
    expect(codeOf(() => parseImage(pngWithSize(0, 10)))).toBe("image_corrupt");
    expect(codeOf(() => parseImage(jpegWithSize(10, 0)))).toBe("image_corrupt");
  });

  it("recusa APNG e WebP animado com image_animated", () => {
    expect(codeOf(() => parseImage(fixture("animado.png")))).toBe("image_animated");
    expect(codeOf(() => parseImage(fixture("animado.webp")))).toBe("image_animated");
  });

  it("recusa estrutura truncada ou inválida com image_corrupt", () => {
    expect(codeOf(() => parseImage(fixture("truncado.jpg")))).toBe("image_corrupt");
    const png = fixture("base.png");
    expect(codeOf(() => parseImage(png.subarray(0, png.length - 12)))).toBe("image_corrupt"); // sem IEND
    const badCrc = fixture("base.png");
    badCrc[40] = badCrc[40]! ^ 0xff; // dentro do IDAT
    expect(codeOf(() => parseImage(badCrc))).toBe("image_corrupt");
    const webp = fixture("base.webp");
    expect(codeOf(() => parseImage(webp.subarray(0, webp.length - 4)))).toBe("image_corrupt"); // RIFF > arquivo
    const jpg = fixture("base.jpg");
    expect(codeOf(() => parseImage(jpg.subarray(0, jpg.length - 2)))).toBe("image_corrupt"); // sem EOI
  });

  it("cortes e bytes trocados nunca escapam como outro erro (só ImageError ou sucesso)", () => {
    for (const name of ["base.png", "base.jpg", "base.webp", "foto-gps.jpg", "transparente.webp"]) {
      const b = fixture(name);
      for (let n = 0; n < b.length; n++) {
        expect(codeOf(() => parseImage(b.subarray(0, n)))).not.toBe("outro");
      }
      // trocas determinísticas de um byte em cada posição
      for (let i = 0; i < b.length; i++) {
        const m = Uint8Array.from(b);
        m[i] = m[i]! ^ (0x5a + (i % 7));
        expect(codeOf(() => sanitizeImage(m))).not.toBe("outro");
      }
    }
  });
});

describe("sanitizeImage: metadados e fim lógico", () => {
  it("JPEG: remove EXIF/GPS, APP13 e COM sem tocar nos pixels e preserva Orientation=6", () => {
    const original = fixture("foto-gps.jpg");
    expect(contains(original, "GPSLAT")).toBe(true);
    expect(parseImage(original)).toMatchObject({ orientation: 6, width: 64, height: 48 });

    const { bytes, image } = sanitizeImage(original);
    expect(contains(bytes, "GPSLAT")).toBe(false);
    expect(contains(bytes, "Photoshop")).toBe(false);
    // orientação mantida num APP1 mínimo; dimensões de exibição trocadas
    expect(image).toMatchObject({
      orientation: 6,
      width: 64,
      height: 48,
      displayWidth: 48,
      displayHeight: 64,
    });
    // sem o APP1 mínimo, os bytes são exatamente os da base sem metadados: nenhum pixel mudou
    expect(sha256(withoutOrientationApp1(bytes, 6))).toBe(sha256(fixture("base.jpg")));
  });

  it("JPEG sem metadados sai idêntico", () => {
    const base = fixture("base.jpg");
    expect(sha256(sanitizeImage(base).bytes)).toBe(sha256(base));
  });

  it("PNG: guarda só os chunks permitidos (sem eXIf e tEXt) e os pixels ficam iguais", () => {
    const original = fixture("metadados.png");
    expect(contains(original, "GPSLAT")).toBe(true);
    const { bytes } = sanitizeImage(original);
    expect(contains(bytes, "GPSLAT")).toBe(false);
    expect(contains(bytes, "eXIf")).toBe(false);
    expect(sha256(bytes)).toBe(sha256(fixture("base.png")));
  });

  it("WebP com alfa: remove EXIF e XMP, limpa as flags e mantém o alfa", () => {
    const original = fixture("transparente.webp");
    expect(original[20]! & 0x0c).toBe(0x0c);
    const { bytes, image } = sanitizeImage(original);
    expect(contains(bytes, "GPSLAT")).toBe(false);
    expect(contains(bytes, "EXIF")).toBe(false);
    expect(contains(bytes, "XMP ")).toBe(false);
    expect(bytes[20]! & 0x0c).toBe(0);
    expect(bytes[20]! & 0x10).toBe(0x10); // alfa
    expect(image).toMatchObject({ mime: "image/webp", width: 64, height: 48 });
    expect(sha256(bytes)).toBe(sha256(fixture("base.webp")));
  });

  it("poliglota: descarta tudo depois do fim lógico", () => {
    const original = fixture("poliglota.jpg");
    expect(contains(original, "<html>")).toBe(true);
    const { bytes } = sanitizeImage(original);
    expect(contains(bytes, "<html>")).toBe(false);
    expect(contains(bytes, "PK")).toBe(false);
    expect(sha256(bytes)).toBe(sha256(fixture("base.jpg")));
    // o mesmo nos outros formatos
    const tail = text("<script>alert(1)</script>");
    for (const name of ["base.png", "base.webp"]) {
      const b = fixture(name);
      const out = sanitizeImage(Uint8Array.from([...b, ...tail])).bytes;
      expect(sha256(out)).toBe(sha256(b));
    }
  });

  it("deduplicação: mesmos pixels com e sem metadados dão o mesmo SHA-256 saneado", () => {
    const pairs: Array<[string, string]> = [
      ["metadados.png", "base.png"],
      ["transparente.webp", "base.webp"],
      ["poliglota.jpg", "base.jpg"],
    ];
    for (const [dirty, clean] of pairs) {
      expect(sha256(sanitizeImage(fixture(dirty)).bytes)).toBe(sha256(sanitizeImage(fixture(clean)).bytes));
    }
    // a foto com Orientation=6 é outra imagem na exibição: SHA diferente da base
    expect(sha256(sanitizeImage(fixture("foto-gps.jpg")).bytes)).not.toBe(
      sha256(sanitizeImage(fixture("base.jpg")).bytes),
    );
  });

  it("o resultado saneado passa de novo pelo parser e é estável", () => {
    for (const name of ["foto-gps.jpg", "metadados.png", "transparente.webp", "poliglota.jpg"]) {
      const once = sanitizeImage(fixture(name)).bytes;
      expect(sha256(sanitizeImage(once).bytes)).toBe(sha256(once));
    }
  });
});
