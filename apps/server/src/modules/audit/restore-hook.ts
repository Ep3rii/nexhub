import type { DatabaseSync } from "node:sqlite";

/**
 * Passo 5 da restauração (FR-044, contracts/backup-format.md): os eventos de auditoria gravados
 * depois do backup sobrevivem. Copia do banco atual os eventos mais novos que o último evento do
 * banco restaurado, sem a coluna `id` (o banco restaurado gera ids novos) e sem duplicar linhas
 * idênticas (`at`, `user_id`, `action`, `resource`, `summary`). O evento `backup.restore` é
 * gravado pelo módulo `backup` depois da troca, pelo caminho normal da auditoria.
 */
export function auditOnRestore(staged: DatabaseSync, current: DatabaseSync): void {
  const last = (staged.prepare("SELECT MAX(at) AS at FROM audit_events").get() as { at: string | null }).at;
  const rows = current
    .prepare(
      `SELECT at, user_id, username, ip, action, resource, item_id, outcome, summary
       FROM audit_events WHERE ? IS NULL OR at >= ? ORDER BY id`,
    )
    .all(last, last) as Array<{
    at: string;
    user_id: number | null;
    username: string;
    ip: string;
    action: string;
    resource: string;
    item_id: string | null;
    outcome: string;
    summary: string;
  }>;
  const exists = staged.prepare(
    `SELECT 1 FROM audit_events WHERE at = ? AND user_id IS ? AND action = ? AND resource = ? AND summary = ?
     LIMIT 1`,
  );
  const insert = staged.prepare(
    `INSERT INTO audit_events (at, user_id, username, ip, action, resource, item_id, outcome, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of rows) {
    if (exists.get(r.at, r.user_id, r.action, r.resource, r.summary)) continue;
    insert.run(r.at, r.user_id, r.username, r.ip, r.action, r.resource, r.item_id, r.outcome, r.summary);
  }
}
