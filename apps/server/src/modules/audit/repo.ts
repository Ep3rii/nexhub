import type { AuditEventDto, AuditFacets, AuditFilter, AuditOutcome, AuditPage } from "@nexhub/shared";
import type { DbHandle } from "../../core/db/connection.ts";

/** Consultas da auditoria (T100): filtros por período, usuário, ação, recurso e resultado. */

interface Row {
  id: number;
  at: string;
  user_id: number | null;
  username: string;
  ip: string;
  action: string;
  resource: string;
  item_id: string | null;
  outcome: AuditOutcome;
  summary: string;
}

export function toEventDto(r: Row): AuditEventDto {
  let summary: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(r.summary) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      summary = parsed as Record<string, unknown>;
  } catch {
    // resumo ilegível: mostra vazio
  }
  return {
    id: r.id,
    at: r.at,
    userId: r.user_id,
    username: r.username,
    ip: r.ip,
    action: r.action,
    resource: r.resource,
    itemId: r.item_id,
    outcome: r.outcome,
    summary,
  };
}

/** Datas ISO com fuso viram UTC (`at` é gravado em UTC, `toISOString`). */
const utc = (iso: string) => new Date(iso).toISOString();

function where(f: AuditFilter): { sql: string; args: Array<string | number> } {
  const parts: string[] = [];
  const args: Array<string | number> = [];
  if (f.from) {
    parts.push("at >= ?");
    args.push(utc(f.from));
  }
  if (f.to) {
    parts.push("at < ?");
    args.push(utc(f.to));
  }
  if (f.userId !== undefined) {
    parts.push("user_id = ?");
    args.push(f.userId);
  }
  if (f.action) {
    parts.push("action = ?");
    args.push(f.action);
  }
  if (f.resource) {
    parts.push("resource = ?");
    args.push(f.resource);
  }
  if (f.outcome) {
    parts.push("outcome = ?");
    args.push(f.outcome);
  }
  return { sql: parts.length ? `WHERE ${parts.join(" AND ")}` : "", args };
}

const COLUMNS = "id, at, user_id, username, ip, action, resource, item_id, outcome, summary";

export function createAuditRepo(db: DbHandle) {
  return {
    list(f: AuditFilter, page: number, pageSize: number): AuditPage {
      const w = where(f);
      const conn = db.get();
      const total = (
        conn.prepare(`SELECT COUNT(*) AS n FROM audit_events ${w.sql}`).get(...w.args) as { n: number }
      ).n;
      const rows = conn
        .prepare(`SELECT ${COLUMNS} FROM audit_events ${w.sql} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`)
        .all(...w.args, pageSize, (page - 1) * pageSize) as unknown as Row[];
      return { items: rows.map(toEventDto), page, pageSize, total };
    },

    /** Linhas para o CSV, mais recentes primeiro, uma a uma (sem carregar tudo na memória). */
    *iterate(f: AuditFilter, limit: number): Generator<AuditEventDto> {
      const w = where(f);
      const stmt = db
        .get()
        .prepare(`SELECT ${COLUMNS} FROM audit_events ${w.sql} ORDER BY at DESC, id DESC LIMIT ?`);
      for (const r of stmt.iterate(...w.args, limit)) yield toEventDto(r as unknown as Row);
    },

    count(f: AuditFilter): number {
      const w = where(f);
      return (
        db
          .get()
          .prepare(`SELECT COUNT(*) AS n FROM audit_events ${w.sql}`)
          .get(...w.args) as { n: number }
      ).n;
    },

    facets(): AuditFacets {
      const conn = db.get();
      const col = (c: string) =>
        (
          conn
            .prepare(`SELECT DISTINCT ${c} AS v FROM audit_events WHERE ${c} != '' ORDER BY ${c}`)
            .all() as Array<{
            v: string;
          }>
        ).map((r) => r.v);
      const users = conn
        .prepare(
          `SELECT user_id AS id, username FROM audit_events WHERE user_id IS NOT NULL
           GROUP BY user_id ORDER BY username LIMIT 1000`,
        )
        .all() as Array<{ id: number; username: string }>;
      return { actions: col("action"), resources: col("resource"), users };
    },
  };
}
export type AuditRepo = ReturnType<typeof createAuditRepo>;
