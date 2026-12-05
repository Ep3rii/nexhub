import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Logger } from "../../../core/log/index.ts";
import type { AuditSink, JobDefinition } from "../../../core/modules/types.ts";
import { IMAGE_DIR, imagePath } from "./store.ts";

// Job diário `site.images.gc` (research R12; data-model.md `site_images.unused_since` e "Backup e
// restauração"; FR-035):
// 1. marca `unused_since` nas imagens que ficaram sem linha em `site_refs` e limpa nas que voltaram
//    a ter (rascunho, versão guardada, cabeçalho ou rodapé, seção salva, modelo, `style.bg.image`);
// 2. apaga as imagens com `unused_since` há mais de 30 dias: linha e arquivo juntos, cada exclusão
//    auditada como sistema (`site.image.delete` com `{ sha256, motivo: "sem_uso" }`);
// 3. remove os arquivos de `uploads/site` sem linha no banco com mais de 1 h (envio interrompido,
//    restauração de um backup anterior ao envio).

export const IMAGE_GC_JOB_ID = "site.images.gc";
/** Dias sem referência antes da exclusão. */
export const IMAGE_UNUSED_DAYS = 30;
/** Idade mínima de um arquivo sem linha antes de ser removido (um envio pode estar em curso). */
export const ORPHAN_FILE_MIN_AGE_MS = 60 * 60 * 1000;

export interface ImagesGcDeps {
  db: () => DatabaseSync;
  dataDir: string;
  clock: () => Date;
  audit: AuditSink;
  logger: Logger;
}

export interface ImagesGcResult {
  marked: number;
  cleared: number;
  deleted: number;
  orphanFiles: number;
}

const NO_REFS = `NOT EXISTS (SELECT 1 FROM site_refs r WHERE r.target_kind = 'image' AND r.target_id = site_images.id)`;

/** Uma passada completa do job (exportada para os testes, com relógio falso). */
export function runImagesGc(deps: ImagesGcDeps): ImagesGcResult {
  const now = deps.clock();
  const nowIso = now.toISOString();
  const db = deps.db();

  const marked = Number(
    db
      .prepare(`UPDATE site_images SET unused_since = ? WHERE unused_since IS NULL AND ${NO_REFS}`)
      .run(nowIso).changes,
  );
  const cleared = Number(
    db
      .prepare(`UPDATE site_images SET unused_since = NULL WHERE unused_since IS NOT NULL AND NOT ${NO_REFS}`)
      .run().changes,
  );

  // "mais de 30 dias": estritamente antes do corte
  const cutoff = new Date(now.getTime() - IMAGE_UNUSED_DAYS * 86_400_000).toISOString();
  const due = db
    .prepare(
      `SELECT id, sha256, ext FROM site_images WHERE unused_since IS NOT NULL AND unused_since < ? AND ${NO_REFS}
       ORDER BY id`,
    )
    .all(cutoff) as unknown as Array<{ id: number; sha256: string; ext: "png" | "jpg" | "webp" }>;

  let deleted = 0;
  for (const img of due) {
    // a linha só sai se continua sem referência (uma gravação pode ter acontecido no meio)
    const removed = Number(
      db
        .prepare(`DELETE FROM site_images WHERE id = ? AND unused_since IS NOT NULL AND ${NO_REFS}`)
        .run(img.id).changes,
    );
    if (removed === 0) continue;
    // arquivo logo depois da linha; se a remoção falhar, a etapa 3 o apaga numa próxima passada
    try {
      rmSync(imagePath(deps.dataDir, img), { force: true });
    } catch (err) {
      deps.logger.warn("Não foi possível apagar o arquivo da imagem.", {
        sha256: img.sha256,
        erro: err instanceof Error ? err.message : String(err),
      });
    }
    deleted++;
    deps.audit.record({
      userId: null,
      username: "sistema",
      action: "site.image.delete",
      resource: "site.pages",
      itemId: String(img.id),
      outcome: "success",
      summary: { sha256: img.sha256, motivo: "sem_uso" },
    });
  }

  const orphanFiles = removeOrphanFiles(deps, db, now);
  return { marked, cleared, deleted, orphanFiles };
}

/** Arquivos de `uploads/site` sem linha correspondente, com mais de 1 h. */
function removeOrphanFiles(deps: ImagesGcDeps, db: DatabaseSync, now: Date): number {
  const dir = join(deps.dataDir, IMAGE_DIR);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    // pasta ainda não criada (instalação nova ou backup restaurado da 001): nada a limpar
    return 0;
  }
  const known = db.prepare("SELECT 1 AS x FROM site_images WHERE sha256 = ? AND ext = ?");
  let removed = 0;
  for (const name of names) {
    const m = /^([0-9a-f]{64})\.(png|jpg|webp)$/.exec(name);
    if (m && known.get(m[1]!, m[2]!) !== undefined) continue;
    const full = join(dir, name);
    try {
      const st = lstatSync(full);
      // pastas ficam; links e arquivos regulares sem linha saem
      if (st.isDirectory()) continue;
      if (now.getTime() - st.mtimeMs <= ORPHAN_FILE_MIN_AGE_MS) continue;
      rmSync(full, { force: true });
      removed++;
    } catch (err) {
      deps.logger.warn("Não foi possível apagar um arquivo sem registro em uploads/site.", {
        arquivo: name,
        erro: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return removed;
}

/** Definição do job, registrada pelo módulo `site`. */
export function siteImageJobs(deps: ImagesGcDeps): JobDefinition[] {
  return [
    {
      id: IMAGE_GC_JOB_ID,
      dailyAt: "03:45",
      run() {
        const r = runImagesGc(deps);
        deps.logger.info("limpeza das imagens do site aplicada", {
          marcadas: r.marked,
          reutilizadas: r.cleared,
          apagadas: r.deleted,
          arquivosSemRegistro: r.orphanFiles,
        });
      },
    },
  ];
}
