import type { Migration } from "../../../core/db/migrator.ts";

/**
 * data-model.md `audit_events` (somente inserção). `user_id` sem FK para preservar o
 * histórico após excluir o usuário. `UPDATE` é sempre recusado; `DELETE` só passa quando a
 * conexão registrou a função `nexhub_audit_delete_allowed()` e ela devolve 1 (rotina de
 * retenção, ver `withRetentionDelete`). Sem a função registrada, o DELETE falha.
 */
export const m001: Migration = {
  version: 1,
  up(db) {
    db.exec(`CREATE TABLE audit_events (
      id INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      user_id INTEGER,
      username TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      resource TEXT NOT NULL DEFAULT '',
      item_id TEXT,
      outcome TEXT NOT NULL CHECK (outcome IN ('success', 'denied', 'error')),
      summary TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(summary))
    ) STRICT`);
    db.exec("CREATE INDEX audit_events_at ON audit_events (at)");
    db.exec("CREATE INDEX audit_events_user_at ON audit_events (user_id, at)");
    db.exec("CREATE INDEX audit_events_action_at ON audit_events (action, at)");
    db.exec(`CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
      BEGIN SELECT RAISE(ABORT, 'audit_events é somente inserção'); END`);
    db.exec(`CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
      WHEN nexhub_audit_delete_allowed() IS NOT 1
      BEGIN SELECT RAISE(ABORT, 'audit_events só é apagado pela rotina de retenção'); END`);
  },
};
