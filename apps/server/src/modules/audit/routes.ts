import { AUDIT_EXPORT_MAX_ROWS, type AuditEventDto, auditFilterSchema, auditQuerySchema } from "@mi/shared";
import { requireSession } from "../../core/http/app.ts";
import type { CoreContext, Router } from "../../core/modules/types.ts";
import type { AuditRepo } from "./repo.ts";

/**
 * Consulta da auditoria (T100, FR-031/032): só leitura, sem rotas de escrita. Quem vê é quem tem
 * `audit.events: view` na matriz (o Administrador sempre).
 */

const OUTCOME_LABEL = { success: "sucesso", denied: "recusado", error: "erro" } as const;

/** Campo de CSV com `;`: aspas quando preciso e proteção contra fórmulas (CSV injection). */
export function csvField(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[;"\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

export function csvLine(e: AuditEventDto): string {
  return [
    e.at,
    e.username,
    e.ip,
    e.action,
    e.resource,
    e.itemId ?? "",
    OUTCOME_LABEL[e.outcome],
    JSON.stringify(e.summary),
  ]
    .map(csvField)
    .join(";");
}

export const CSV_HEADER = "Data/hora (UTC);Usuário;IP;Ação;Recurso;Item;Resultado;Resumo";

export function auditRoutes(r: Router, ctx: CoreContext, repo: AuditRepo): void {
  const access = { resource: "audit.events", action: "view" } as const;

  r.get("/audit", { access, fixture: { expect: 200 } }, (c) => {
    const q = auditQuerySchema.parse(c.req.query());
    return c.json(repo.list(q, q.page, q.pageSize));
  });

  r.get("/audit/facets", { access, fixture: { expect: 200 } }, (c) => c.json(repo.facets()));

  r.get("/audit/export.csv", { access, fixture: { expect: 200 } }, (c) => {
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
        controller.enqueue(encoder.encode(`\uFEFF${CSV_HEADER}\r\n`));
      },
      pull(controller) {
        // uma restauração vai fechar o banco: o download é interrompido com erro (o navegador o
        // marca como falho) em vez de entregar um CSV cortado como se estivesse completo
        if (ctx.maintenance.active) {
          rows.return(undefined);
          controller.error(new Error("exportação interrompida pela restauração"));
          return;
        }
        let lines = "";
        for (let i = 0; i < 500; i++) {
          const next = rows.next();
          if (next.done) {
            if (lines) controller.enqueue(encoder.encode(lines));
            controller.close();
            return;
          }
          lines += `${csvLine(next.value)}\r\n`;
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
