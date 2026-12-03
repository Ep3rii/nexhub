import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { Logger } from "../log/index.ts";

// Contrato: contracts/backup-format.md, "Execução da restauração" e "Recuperação no boot".

export interface RestoreJournal {
  id: string;
  stage: "prepared" | "swapped";
  /** diretórios relativos a data/ trocados juntos */
  paths: string[];
  /** data/tmp/restore-<id> */
  staging: string;
  /** data/.previous-<id> */
  previous: string;
  /** Caminhos que não existiam antes da troca: desfazer significa removê-los. */
  absent?: string[];
}

export const JOURNAL = "restore.journal";
export const FAILED_MARKER = "restore.failed";

export function journalPath(dataDir: string): string {
  return join(dataDir, JOURNAL);
}

function fsyncDir(dir: string): void {
  if (process.platform === "win32") return; // NTFS: renomeação atômica, sem fsync de diretório
  try {
    const fd = openSync(dir, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // alguns sistemas de arquivos não suportam fsync de diretório
  }
}

/** Escreve um arquivo de forma atômica: tmp → fsync → rename → fsync do diretório. */
export function writeFileAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, "w", 0o600);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  fsyncDir(dirname(path));
}

export function writeJournal(dataDir: string, journal: RestoreJournal): void {
  writeFileAtomic(journalPath(dataDir), JSON.stringify(journal));
}

export function readJournal(dataDir: string): RestoreJournal | "unreadable" | null {
  const p = journalPath(dataDir);
  if (!existsSync(p)) return null;
  try {
    const j = JSON.parse(readFileSync(p, "utf8")) as RestoreJournal;
    // mesmo formato dos `backup.paths` declarados: nunca vazio, ".", ".." nem com separador
    const safe = (s: unknown) => typeof s === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(s);
    if (
      typeof j.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(j.id) ||
      (j.stage !== "prepared" && j.stage !== "swapped") ||
      !Array.isArray(j.paths) ||
      !j.paths.every(safe) ||
      (j.absent !== undefined && (!Array.isArray(j.absent) || !j.absent.every(safe)))
    ) {
      return "unreadable";
    }
    return j;
  } catch {
    return "unreadable";
  }
}

export function removeJournal(dataDir: string): void {
  rmSync(journalPath(dataDir), { force: true });
  rmSync(`${journalPath(dataDir)}.tmp`, { force: true });
  fsyncDir(dataDir);
}

export type RecoveryOutcome = "none" | "rolled-back" | "completed";

/**
 * Recuperação no boot, só com operações de arquivo (antes de abrir o banco):
 * - `prepared` ou ilegível → devolve cada caminho de `data/.previous-<id>/` e marca falha;
 * - `swapped` → a troca está completa; só limpa.
 */
export function recoverRestore(dataDir: string, logger: Logger): RecoveryOutcome {
  rmSync(`${journalPath(dataDir)}.tmp`, { force: true });
  const journal = readJournal(dataDir);
  if (journal === null) return "none";

  if (journal !== "unreadable" && journal.stage === "swapped") {
    rmSync(join(dataDir, `.previous-${journal.id}`), { recursive: true, force: true });
    rmSync(join(dataDir, "tmp", `restore-${journal.id}`), { recursive: true, force: true });
    removeJournal(dataDir);
    logger.info("restauração interrompida após a troca foi concluída no boot", { id: journal.id });
    return "completed";
  }

  // `prepared` ou journal ilegível: desfaz tudo o que houver em .previous-*
  const ids = journal === "unreadable" ? findPreviousIds(dataDir) : [journal.id];
  for (const id of ids) {
    const previous = join(dataDir, `.previous-${id}`);
    if (existsSync(previous)) {
      const rels =
        journal !== "unreadable"
          ? journal.paths.filter((p) => existsSync(join(previous, p)))
          : readdirSync(previous).filter((n) => /^[a-z][a-z0-9_-]{0,39}$/.test(n));
      for (const rel of rels) {
        const target = join(dataDir, rel);
        rmSync(target, { recursive: true, force: true });
        renameSync(join(previous, rel), target);
      }
    }
    // caminho que não existia antes da troca: o que estiver no lugar veio do backup e sai
    if (journal !== "unreadable") {
      for (const rel of journal.absent ?? []) rmSync(join(dataDir, rel), { recursive: true, force: true });
    }
    rmSync(previous, { recursive: true, force: true });
    rmSync(join(dataDir, "tmp", `restore-${id}`), { recursive: true, force: true });
  }
  writeFileAtomic(
    join(dataDir, FAILED_MARKER),
    JSON.stringify({ id: journal === "unreadable" ? (ids[0] ?? "desconhecido") : journal.id }),
  );
  removeJournal(dataDir);
  logger.warn("restauração interrompida foi desfeita no boot", { ids });
  return "rolled-back";
}

function findPreviousIds(dataDir: string): string[] {
  return readdirSync(dataDir)
    .map((n) => /^\.previous-([A-Za-z0-9_-]+)$/.exec(n)?.[1])
    .filter((x): x is string => Boolean(x));
}
