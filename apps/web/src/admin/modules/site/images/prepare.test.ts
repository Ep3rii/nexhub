import { describe, expect, it, vi } from "vitest";
import {
  type ImageCodec,
  MESSAGES,
  prepareImageUpload,
  RESIZE_QUALITY,
  resizeType,
  targetSize,
  tooLargeMessage,
} from "./prepare.ts";

/** Preparo da imagem antes do envio (T092; FR-016, research R11). */

const MiB = 1024 * 1024;

function file(bytes: number, type = "image/png"): Blob {
  return new Blob([new Uint8Array(bytes)], { type });
}

function codec(
  width: number,
  height: number,
  resizedBytes = 1000,
): ImageCodec & {
  decode: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
} {
  return {
    decode: vi.fn(async () => ({ width, height })),
    resize: vi.fn(async (_f: Blob, _w: number, _h: number, type: string) => file(resizedBytes, type)),
  };
}

describe("tooLargeMessage", () => {
  it("usa MB de 1.048.576 bytes, uma casa truncada e vírgula", () => {
    expect(tooLargeMessage(7.36 * MiB, 5 * MiB)).toBe("A imagem tem 7,3 MB; o limite é 5,0 MB.");
    expect(tooLargeMessage(20 * MiB + 1, 20 * MiB)).toBe("A imagem tem 20,0 MB; o limite é 20,0 MB.");
  });
});

describe("targetSize", () => {
  it("não reduz até 2.560 px de lado", () => {
    expect(targetSize(2560, 1440)).toBeNull();
    expect(targetSize(100, 2560)).toBeNull();
  });

  it("reduz o lado maior para 2.560 px mantendo a proporção", () => {
    expect(targetSize(5120, 2880)).toEqual({ width: 2560, height: 1440 });
    expect(targetSize(3000, 8000)).toEqual({ width: 960, height: 2560 });
    expect(targetSize(8000, 1)).toEqual({ width: 2560, height: 1 });
  });
});

describe("resizeType", () => {
  it("JPEG continua JPEG; PNG e WebP viram WebP", () => {
    expect(resizeType("image/jpeg")).toBe("image/jpeg");
    expect(resizeType("image/png")).toBe("image/webp");
    expect(resizeType("image/webp")).toBe("image/webp");
  });
});

describe("prepareImageUpload", () => {
  it("imagem pequena dentro do limite: envia o próprio arquivo, sem reduzir", async () => {
    const c = codec(1200, 800);
    const f = file(2 * MiB);
    const r = await prepareImageUpload(f, 5 * MiB, c);
    expect(r).toEqual({ ok: true, blob: f, width: 1200, height: 800, resized: false });
    expect(c.decode).toHaveBeenCalledOnce();
    expect(c.resize).not.toHaveBeenCalled();
  });

  it("acima de 2.560 px: reduz no navegador antes de enviar", async () => {
    const c = codec(6000, 4000, 900_000);
    const r = await prepareImageUpload(file(9 * MiB, "image/jpeg"), 5 * MiB, c);
    expect(c.resize).toHaveBeenCalledWith(expect.any(Blob), 2560, 1707, "image/jpeg", RESIZE_QUALITY);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.resized).toBe(true);
      expect(r.blob.size).toBe(900_000);
      expect(r.blob.type).toBe("image/jpeg");
      expect([r.width, r.height]).toEqual([2560, 1707]);
    }
  });

  it("até 2.560 px e acima do limite: recusa antes de enviar, sem reduzir para caber", async () => {
    const c = codec(2000, 2000);
    const r = await prepareImageUpload(file(Math.ceil(6.25 * MiB)), 5 * MiB, c);
    expect(r).toEqual({ ok: false, message: "A imagem tem 6,2 MB; o limite é 5,0 MB." });
    expect(c.resize).not.toHaveBeenCalled();
  });

  it("o limite vale para o arquivo já reduzido", async () => {
    const c = codec(4000, 3000, 3 * MiB);
    const r = await prepareImageUpload(file(12 * MiB), 2 * MiB, c);
    expect(r).toEqual({ ok: false, message: "A imagem tem 3,0 MB; o limite é 2,0 MB." });
  });

  it("o limite é o informado pelo servidor, não um valor fixo", async () => {
    const r = await prepareImageUpload(file(6 * MiB), 20 * MiB, codec(800, 600));
    expect(r.ok).toBe(true);
  });

  it("tipo diferente de PNG, JPEG e WebP é recusado sem decodificar", async () => {
    const c = codec(10, 10);
    const r = await prepareImageUpload(file(100, "image/svg+xml"), 5 * MiB, c);
    expect(r).toEqual({ ok: false, message: MESSAGES.type });
    expect(c.decode).not.toHaveBeenCalled();
  });

  it("decode() que falha recusa o arquivo", async () => {
    const c = codec(10, 10);
    c.decode.mockRejectedValueOnce(new Error("EncodingError"));
    const r = await prepareImageUpload(file(100, ""), 5 * MiB, c);
    expect(r).toEqual({ ok: false, message: MESSAGES.decode });
  });

  it("falha na redução avisa e não envia", async () => {
    const c = codec(9000, 3000);
    c.resize.mockRejectedValueOnce(new Error("sem canvas"));
    const r = await prepareImageUpload(file(1000, "image/webp"), 5 * MiB, c);
    expect(r).toEqual({ ok: false, message: MESSAGES.resize });
  });
});
