import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../../../../test/helpers/app.ts";
import { AppError } from "../../../core/http/errors.ts";
import { IMAGE_DIR, type ImageStoreDeps, imageLimitMessage, storeImage } from "./store.ts";

/**
 * T073: gravação das imagens (research R12; data-model.md `site_images`). Stream para `data/tmp`
 * com contador, `413` com o parcial removido, fsync e rename para `uploads/site/<sha256>.<ext>`,
 * pasta criada sob demanda, SHA-256 dos bytes saneados e deduplicação.
 */

const FIXTURES = resolve(fileURLToPath(import.meta.url), "../../../../../test/fixtures/images");
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** Corpo em pedaços, como chega de um stream de requisição. */
async function* chunks(b: Uint8Array, size = 256): AsyncIterable<Uint8Array> {
  for (let o = 0; o < b.length; o += size) yield b.subarray(o, o + size);
}

function deps(t: TestApp, maxBytes = t.config.imageMaxBytes): ImageStoreDeps {
  return { db: () => t.db.get(), dataDir: t.config.dataDir, maxBytes, clock: t.clock.now };
}

const tmpLeftovers = (t: TestApp) => {
  const dir = join(t.config.dataDir, "tmp");
  return existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith("site-image-")) : [];
};

async function rejection(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppError) return err;
    throw err;
  }
  throw new Error("era esperada uma recusa");
}

describe("storeImage", () => {
  it("grava os bytes saneados em uploads/site/<sha256>.<ext> e a linha com dimensões de exibição", async () => {
    const t = await createTestApp();
    rmSync(join(t.config.dataDir, IMAGE_DIR), { recursive: true, force: true }); // pasta sob demanda
    const user = await t.createUser();
    const { image, duplicate } = await storeImage(deps(t), chunks(fixture("foto-gps.jpg")), user.id);
    expect(duplicate).toBe(false);
    const file = join(t.config.dataDir, IMAGE_DIR, `${image.sha256}.jpg`);
    const saved = new Uint8Array(readFileSync(file));
    expect(sha256(saved)).toBe(image.sha256);
    expect(Buffer.from(saved).includes(Buffer.from("GPSLAT"))).toBe(false);
    expect(image).toMatchObject({
      mime: "image/jpeg",
      ext: "jpg",
      bytes: saved.length,
      // Orientation=6: 64×48 codificada, 48×64 na exibição
      width: 48,
      height: 64,
      alt_default: null,
      unused_since: null,
      version: 1,
      uploaded_by: user.id,
      uploaded_at: t.clock.now().toISOString(),
    });
    expect(tmpLeftovers(t)).toEqual([]);
  });

  it("o mesmo conteúdo saneado devolve a linha existente (duplicate) e reabre a contagem de sem uso", async () => {
    const t = await createTestApp();
    const first = await storeImage(deps(t), chunks(fixture("base.png")), null);
    t.db
      .get()
      .prepare("UPDATE site_images SET unused_since = ? WHERE id = ?")
      .run("2026-11-01T00:00:00.000Z", first.image.id);
    const again = await storeImage(deps(t), chunks(fixture("metadados.png")), null);
    expect(again.duplicate).toBe(true);
    expect(again.image.id).toBe(first.image.id);
    expect(again.image.unused_since).toBeNull();
    expect(t.db.get().prepare("SELECT COUNT(*) AS n FROM site_images").get()).toEqual({ n: 1 });
    expect(tmpLeftovers(t)).toEqual([]);
  });

  it("repõe o arquivo quando a linha existe e o arquivo sumiu", async () => {
    const t = await createTestApp();
    const first = await storeImage(deps(t), chunks(fixture("base.webp")), null);
    const file = join(t.config.dataDir, IMAGE_DIR, `${first.image.sha256}.webp`);
    rmSync(file);
    const again = await storeImage(deps(t), chunks(fixture("transparente.webp")), null);
    expect(again).toMatchObject({ duplicate: true, image: { id: first.image.id } });
    expect(sha256(new Uint8Array(readFileSync(file)))).toBe(first.image.sha256);
  });

  it("linha apagada pelo gc durante a regravação do arquivo: grava uma linha nova, nunca um id morto", async () => {
    const t = await createTestApp();
    const first = await storeImage(deps(t), chunks(fixture("base.png")), null);
    rmSync(join(t.config.dataDir, IMAGE_DIR, `${first.image.sha256}.png`));
    // 1ª leitura do banco: a linha existe (arquivo sumido); antes da 2ª, o gc a apaga
    let calls = 0;
    const racing: ImageStoreDeps = {
      ...deps(t),
      db: () => {
        calls += 1;
        if (calls === 2) t.db.get().prepare("DELETE FROM site_images WHERE id = ?").run(first.image.id);
        return t.db.get();
      },
    };
    const again = await storeImage(racing, chunks(fixture("base.png")), null);
    expect(again.duplicate).toBe(false);
    const row = t.db.get().prepare("SELECT id FROM site_images WHERE sha256 = ?").get(first.image.sha256);
    expect(row).toEqual({ id: again.image.id });
  });

  it("envios simultâneos do mesmo conteúdo dão uma linha só", async () => {
    const t = await createTestApp();
    const results = await Promise.all(
      [1, 2, 3].map(() => storeImage(deps(t), chunks(fixture("base.jpg"), 64), null)),
    );
    expect(new Set(results.map((r) => r.image.id)).size).toBe(1);
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(t.db.get().prepare("SELECT COUNT(*) AS n FROM site_images").get()).toEqual({ n: 1 });
  });

  it("acima de NEXHUB_IMAGE_MAX_BYTES: 413 e o parcial removido, sem arquivo nem linha", async () => {
    const t = await createTestApp();
    const big = fixture("base.png"); // 1705 bytes
    const err = await rejection(storeImage(deps(t, 1000), chunks(big, 300), null));
    expect(err.code).toBe("payload_too_large");
    expect(err.message).toBe(imageLimitMessage(1000));
    expect(tmpLeftovers(t)).toEqual([]);
    expect(t.db.get().prepare("SELECT COUNT(*) AS n FROM site_images").get()).toEqual({ n: 0 });
    const dir = join(t.config.dataDir, IMAGE_DIR);
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
    // no limite exato, passa
    expect((await storeImage(deps(t, big.length), chunks(big), null)).duplicate).toBe(false);
  });

  it("mensagem do limite em MB (MiB) com uma casa truncada", () => {
    expect(imageLimitMessage(5 * 1024 ** 2)).toBe("A imagem passa do limite de 5,0 MB.");
    expect(imageLimitMessage(1.99 * 1024 ** 2)).toBe("A imagem passa do limite de 1,9 MB.");
  });

  it.each([
    ["svg-disfarcado.png", "unsupported_type"],
    ["bomba-50k.png", "image_dimensions"],
    ["animado.png", "image_animated"],
    ["animado.webp", "image_animated"],
    ["truncado.jpg", "image_corrupt"],
  ])("%s → 400 validation/%s, sem sobras", async (name, reason) => {
    const t = await createTestApp();
    mkdirSync(join(t.config.dataDir, IMAGE_DIR), { recursive: true });
    const err = await rejection(storeImage(deps(t), chunks(fixture(name)), null));
    expect(err.code).toBe("validation");
    expect(err.reason).toBe(reason);
    expect(tmpLeftovers(t)).toEqual([]);
    expect(readdirSync(join(t.config.dataDir, IMAGE_DIR))).toEqual([]);
  });

  it("corpo vazio → unsupported_type", async () => {
    const t = await createTestApp();
    const err = await rejection(storeImage(deps(t), chunks(new Uint8Array()), null));
    expect(err.reason).toBe("unsupported_type");
  });
});
