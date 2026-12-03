import type { DatabaseSync } from "node:sqlite";

/**
 * Passo 5 da restauração (contracts/backup-format.md): o keyring de backup e o estado dos jobs
 * são da instalação, não do momento do backup. Restaurar (inclusive um backup de outra
 * instalação) nunca troca a senha de backup nem faz um job diário rodar de novo no mesmo dia.
 */
export const KEPT_SETTINGS = ["backup.keyring", "jobs.lastRun"] as const;

export function systemOnRestore(staged: DatabaseSync, current: DatabaseSync): void {
  const read = current.prepare(
    "SELECT key, value, version, updated_at, updated_by FROM system_settings WHERE key = ?",
  );
  const remove = staged.prepare("DELETE FROM system_settings WHERE key = ?");
  const insert = staged.prepare(
    "INSERT INTO system_settings (key, value, version, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)",
  );
  for (const key of KEPT_SETTINGS) {
    const row = read.get(key) as
      | { key: string; value: string; version: number; updated_at: string; updated_by: number | null }
      | undefined;
    remove.run(key);
    if (row) insert.run(row.key, row.value, row.version, row.updated_at, row.updated_by);
  }
}
