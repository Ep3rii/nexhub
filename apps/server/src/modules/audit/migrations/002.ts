import type { Migration } from "../../../core/db/migrator.ts";

/**
 * Consulta da auditoria (US5): filtro e lista de valores por recurso sem varrer a tabela inteira
 * (`audit_events` cresce até a retenção de 365 dias).
 */
export const m002: Migration = {
  version: 2,
  up(db) {
    db.exec("CREATE INDEX audit_events_resource_at ON audit_events (resource, at)");
  },
};
