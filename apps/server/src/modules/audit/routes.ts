import {
  AUDIT_EXPORT_MAX_ROWS,
  type AuditEventDto,
  auditFilterSchema,
  auditQuerySchema,
} from "@nexhub/shared";
import { requireSession } from "../../core/http/app.ts";
import { CSV_BOM, CSV_EOL, csvField, csvRow } from "../../core/http/csv.ts";
import type { CoreContext, Router } from "../../core/modules/types.ts";
import type { AuditRepo } from "./repo.ts";

/**
 * Consulta da auditoria (T100, FR-031/032): só leitura, sem rotas de escrita. Quem vê é quem tem
 * `audit.events: view` na matriz (o Administrador sempre).
 */

const OUTCOME_LABEL = { success: "sucesso", denied: "recusado", error: "erro" } as const;

// `csvField` mudou para o núcleo (fase 002, core/http/csv.ts); reexportado para quem o importava daqui.
export { csvField };

export function csvLine(e: AuditEventDto): string {
  return csvRow([
    e.at,
    e.username,
    e.ip,
    e.action,
    e.resource,
    e.itemId ?? "",
    OUTCOME_LABEL[e.outcome],
    JSON.stringify(e.summary),
  ]);
}

export const CSV_HEADER = "Data/hora (UTC);Usuário;IP;Ação;Recurso;Item;Resultado;Resumo";

export function auditRoutes(r: Router, ctx: CoreContext, repo: AuditRepo): void {
  const access = { resource: "audit.events", action: "view" } as const;

  r.get("/audit", { access }, (c) => {
    const q = auditQuerySchema.parse(c.req.query());
    return c.json(repo.list(q, q.page, q.pageSize));
  });

  r.get("/audit/facets", { access }, (c) => c.json(repo.facets()));

  r.get("/audit/export.csv", { access }, (c) => {
    const filter = auditFilterSchema.parse(c.req.query());
    const total = repo.count(filter);
    const truncated = total > AUDIT_EXPORT_MAX_ROWS;
    const { user } = requireSession(c);
    ctx.audit.record({
      userId: user.id,
      username: user.username,
      action: "audit.export",
      resource: "audit.events",
      outcome: "success",
      summary: { linhas: Math.min(total, AUDIT_EXPORT_MAX_ROWS), filtros: filter, cortado: truncated },
      ip: c.get("ip"),
    });
    const rows = repo.iterate(filter, AUDIT_EXPORT_MAX_ROWS);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // BOM: o Excel abre em UTF-8 com acentos corretos
        controller.enqueue(encoder.encode(`${CSV_BOM}${CSV_HEADER}${CSV_EOL}`));
      },
      pull(controller) {
        let lines = "";
        for (let i = 0; i < 500; i++) {
          const next = rows.next();
          if (next.done) {
            if (lines) controller.enqueue(encoder.encode(lines));
            controller.close();
            return;
          }
          lines += `${csvLine(next.value)}${CSV_EOL}`;
        }
        controller.enqueue(encoder.encode(lines));
      },
      cancel() {
        rows.return(undefined);
      },
    });
    const stamp = ctx.clock().toISOString().slice(0, 10);
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="auditoria-${stamp}.csv"`,
        "Cache-Control": "no-store",
        "X-Total-Rows": String(total),
        ...(truncated ? { "X-Truncated": "true" } : {}),
      },
    });
  });
}
