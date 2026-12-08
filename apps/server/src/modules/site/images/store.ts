import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { AppError } from "../../../core/http/errors.ts";
import { ImageError } from "./parse.ts";
import { sanitizeImage } from "./sanitize.ts";

// Gravação das imagens do site (research R12; data-model.md `site_images`): o corpo bruto vai em
// stream para `data/tmp` com contador; acima de `NEXHUB_IMAGE_MAX_BYTES`, `413` e o parcial some.
// Depois o arquivo é lido, validado e saneado (R11), regravado no mesmo temporário com fsync e
// renomeado para `data/uploads/site/<sha256>.<ext>`. O SHA-256 é dos bytes **já saneados**, o que
// também deduplica: o mesmo conteúdo devolve a linha existente.

/** Pasta das imagens, relativa a `data/` (já está em `uploads`, nos `backup.paths` do `backup`). */
export const IMAGE_DIR = "uploads/site";

/** Linha de `site_images` (data-model.md). */
export interface SiteImageRow {
  id: number;
  sha256: string;
  mime: "image/png" | "image/jpeg" | "image/webp";
  ext: "png" | "jpg" | "webp";
  bytes: number;
  width: number;
  height: number;
  alt_default: string | null;
  unused_since: string | null;
  version: number;
  uploaded_by: number | null;
  uploaded_at: string;
}

export interface ImageStoreDeps {
  /** Conexão atual (nunca guardada: a restauração fecha e reabre o banco). */
  db: () => DatabaseSync;
  /** Pasta `data/` (`config.dataDir`). */
  dataDir: string;
  /** `NEXHUB_IMAGE_MAX_BYTES` (`config.imageMaxBytes`). */
  maxBytes: number;
  clock: () => Date;
}

export interface StoredImage {
  image: SiteImageRow;
  /** O mesmo conteúdo (depois do saneamento) já existia. */
  duplicate: boolean;
}

/** Mensagem de limite com "MB" = 1.048.576 bytes e uma casa truncada (research R11). */
export function imageLimitMessage(maxBytes: number): string {
  const mb = (Math.floor((maxBytes / 1024 ** 2) * 10) / 10).toFixed(1).replace(".", ",");
  return `A imagem passa do limite de ${mb} MB.`;
}

/** Cria `data/uploads/site` quando não existe (também depois de restaurar um backup da 001, FR-046). */
export function ensureImageDir(dataDir: string): string {
  const dir = join(dataDir, IMAGE_DIR);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Caminho do arquivo da imagem (`<sha256>.<ext>`). */
export function imagePath(dataDir: string, row: Pick<SiteImageRow, "sha256" | "ext">): string {
  return join(dataDir, IMAGE_DIR, `${row.sha256}.${row.ext}`);
}

function selectBySha(db: DatabaseSync, sha256: string): SiteImageRow | undefined {
  return db.prepare("SELECT * FROM site_images WHERE sha256 = ?").get(sha256) as SiteImageRow | undefined;
}

/** Grava o envio. Lança `AppError` `payload_too_large` ou `validation` (`unsupported_type` etc.). */
export async function storeImage(
  deps: ImageStoreDeps,
  body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  uploadedBy: number | null,
): Promise<StoredImage> {
  const tmpDir = join(deps.dataDir, "tmp");
  mkdirSync(tmpDir, { recursive: true });
  const tmp = join(tmpDir, `site-image-${randomBytes(12).toString("hex")}.partial`);
  try {
    // 1. corpo bruto em stream, com contador
    const raw = await receive(tmp, body, deps.maxBytes);

    // 2. validação e saneamento (R11); os bytes saneados nunca crescem além do limite
    let sanitized: ReturnType<typeof sanitizeImage>;
    try {
      sanitized = sanitizeImage(raw);
    } catch (err) {
      if (err instanceof ImageError)
        throw new AppError("validation", { reason: err.code, message: err.message });
      throw err;
    }
    const { bytes, image } = sanitized;
    if (bytes.length > deps.maxBytes) {
      throw new AppError("payload_too_large", { message: imageLimitMessage(deps.maxBytes) });
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const finalPath = join(ensureImageDir(deps.dataDir), `${sha256}.${image.ext}`);

    // 3. mesmo conteúdo: devolve a linha existente (e repõe o arquivo se ele sumiu)
    const existing = selectBySha(deps.db(), sha256);
    if (existing && existsSync(finalPath)) {
      // um envio novo reabre a contagem de "sem uso" (a imagem vai ser usada em seguida)
      deps.db().prepare("UPDATE site_images SET unused_since = NULL WHERE id = ?").run(existing.id);
      return { image: { ...existing, unused_since: null }, duplicate: true };
    }

    // 4. regrava o temporário com os bytes saneados, fsync e rename atômico
    await writeSynced(tmp, bytes);
    renameSync(tmp, finalPath);

    // 5. linha depois do arquivo: nenhuma linha aponta para arquivo inexistente; envio
    // simultâneo do mesmo conteúdo cai no `ON CONFLICT` e recebe a mesma linha. A linha lida no
    // passo 3 não é reaproveitada: durante o `await` acima o `site.images.gc` pode tê-la apagado,
    // e devolver a cópia antiga deixaria o chamador com um id que não existe mais.
    const at = deps.clock().toISOString();
    const inserted = deps
      .db()
      .prepare(
        `INSERT INTO site_images (sha256, mime, ext, bytes, width, height, version, uploaded_by, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT (sha256) DO NOTHING`,
      )
      .run(
        sha256,
        image.mime,
        image.ext,
        bytes.length,
        image.displayWidth,
        image.displayHeight,
        uploadedBy,
        at,
      );
    const duplicate = Number(inserted.changes) === 0;
    if (duplicate) {
      // a linha já existia (arquivo reposto ou envio simultâneo): reabre a contagem de "sem uso"
      deps.db().prepare("UPDATE site_images SET unused_since = NULL WHERE sha256 = ?").run(sha256);
    }
    const row = selectBySha(deps.db(), sha256);
    if (!row) throw new Error("site_images: linha recém-gravada não encontrada");
    return { image: row, duplicate };
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Grava o corpo em `tmp` contando os bytes; passa do limite → `413` (o `finally` remove o parcial). */
async function receive(
  tmp: string,
  body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  max: number,
): Promise<Uint8Array> {
  const fh = await open(tmp, "wx", 0o600);
  const parts: Uint8Array[] = [];
  let received = 0;
  try {
    for await (const chunk of body) {
      received += chunk.length;
      if (received > max) throw new AppError("payload_too_large", { message: imageLimitMessage(max) });
      await fh.write(chunk);
      parts.push(chunk);
    }
  } finally {
    await fh.close();
  }
  return Buffer.concat(parts, received);
}

/** Substitui o conteúdo de `path` e faz fsync antes do rename. */
async function writeSynced(path: string, bytes: Uint8Array): Promise<void> {
  const fh = await open(path, "w", 0o600);
  try {
    await fh.writeFile(bytes);
    await fh.sync();
  } finally {
    await fh.close();
  }
}
