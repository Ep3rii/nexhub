import type { DatabaseSync } from "node:sqlite";
import type { RestoreInfo } from "../../core/modules/types.ts";

/**
 * Passo 5 da restauração (FR-044, contracts/backup-format.md): os eventos de auditoria gravados
 * depois do backup sobrevivem. Copia do banco atual os eventos com `at > snapshotAt` (o instante
 * autenticado do header), sem a coluna `id`: o banco restaurado gera ids novos. Eventos no mesmo
 * milissegundo do snapshot podem ou não estar nele: esses só entram se não houver linha idêntica.
 *
 * O filtro usa o `snapshotAt` do header, nunca dados do banco restaurado: um backup forjado com
 * eventos "do futuro" não consegue esconder a trilha atual. O evento `backup.restore` é gravado pelo módulo
 * `backup` depois da troca, pelo caminho normal da auditoria.
 */
export function auditOnRestore(staged: DatabaseSync, current: DatabaseSync, info: RestoreInfo): void {
  const rows = current
    .prepare(
      `SELECT at, user_id, username, ip, action, resource, item_id, outcome, summary
       FROM audit_events WHERE at >= ? ORDER BY id`,
    )
    .all(info.snapshotAt) as Array<{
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
  const insert = staged.prepare(
    `INSERT INTO audit_events (at, user_id, username, ip, action, resource, item_id, outcome, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const exists = staged.prepare(
    `SELECT 1 FROM audit_events WHERE at = ? AND user_id IS ? AND action = ? AND resource = ? AND summary = ?
     LIMIT 1`,
  );
  for (const r of rows) {
    if (r.at === info.snapshotAt && exists.get(r.at, r.user_id, r.action, r.resource, r.summary)) continue;
    insert.run(r.at, r.user_id, r.username, r.ip, r.action, r.resource, r.item_id, r.outcome, r.summary);
  }
}
