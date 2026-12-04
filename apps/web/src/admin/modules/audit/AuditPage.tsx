import { type AuditEventDto, type AuditOutcome, auditFacetsSchema, auditPageSchema } from "@nexhub/shared";
import { Download, Search } from "lucide-react";
import { type FormEvent, useCallback, useMemo, useState } from "react";
import { Alert, Button, type Column, Dialog, Select, Table, TextField, useToast } from "../../../ui/index.ts";
import { describeError } from "../../api/client.ts";
import { saveFile } from "../../api/save-file.ts";
import { useSession } from "../../session.tsx";
import { formatDateTime, PageHeader, type Problem, ProblemAlert, useLoad } from "../common.tsx";
import { actionLabel, resourceLabel } from "./labels.ts";

/**
 * Auditoria (T102, FR-031/032): somente leitura. Filtros por período, usuário, ação, recurso e
 * resultado; tabela paginada do mais recente para o mais antigo; detalhes do resumo; exportação
 * em CSV com os mesmos filtros.
 */

const PAGE_SIZE = 25;
/** Limite de linhas da exportação (contracts/api.md: `X-Truncated: true` quando cortado). */
const EXPORT_LIMIT = "100 mil";
const ALL = "todos";
const OUTCOME_LABEL: Record<AuditOutcome, string> = { success: "Sucesso", denied: "Recusado", error: "Erro" };
const OUTCOME_CLASS: Record<AuditOutcome, string> = {
  success: "text-green-800",
  denied: "text-amber-900",
  error: "text-red-800",
};

interface Filters {
  from: string;
  to: string;
  userId: string;
  action: string;
  resource: string;
  outcome: string;
}
const EMPTY: Filters = { from: "", to: "", userId: ALL, action: ALL, resource: ALL, outcome: ALL };

/** Dia local (AAAA-MM-DD) → instante ISO do início do dia; `to` é exclusivo (dia seguinte). */
function dayStart(day: string, plusDays = 0): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d + plusDays).toISOString();
}

function toQuery(f: Filters): Record<string, string> {
  const q: Record<string, string> = {};
  const from = dayStart(f.from);
  const to = dayStart(f.to, 1);
  if (from) q.from = from;
  if (to) q.to = to;
  if (f.userId !== ALL) q.userId = f.userId;
  if (f.action !== ALL) q.action = f.action;
  if (f.resource !== ALL) q.resource = f.resource;
  if (f.outcome !== ALL) q.outcome = f.outcome;
  return q;
}

export default function AuditPage() {
  const { api } = useSession();
  const toast = useToast();
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [exporting, setExporting] = useState(false);
  const [exportProblem, setExportProblem] = useState<Problem | null>(null);
  const [truncated, setTruncated] = useState<string | null>(null);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [dateError, setDateError] = useState<string | undefined>();
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<AuditEventDto | null>(null);

  const query = useMemo(() => toQuery(applied), [applied]);
  const events = useLoad(
    useCallback(
      () => api.get("/audit", auditPageSchema, { query: { ...query, page, pageSize: PAGE_SIZE } }),
      [api, query, page],
    ),
  );
  const facets = useLoad(useCallback(() => api.get("/audit/facets", auditFacetsSchema), [api]));

  function apply(e: FormEvent) {
    e.preventDefault();
    if (draft.from && draft.to && draft.to < draft.from) {
      setDateError("O fim do período deve ser no mesmo dia ou depois do início.");
      return;
    }
    setDateError(undefined);
    setPage(1);
    setApplied(draft);
  }

  const set = (k: keyof Filters) => (v: string) => setDraft((d) => ({ ...d, [k]: v }));

  // via fetch: um erro da API vira aviso (em vez de um .csv com o JSON do erro) e o corte em
  // 100 mil linhas (`X-Truncated`) é avisado
  async function exportCsv() {
    setExporting(true);
    setExportProblem(null);
    setTruncated(null);
    try {
      const file = await api.download("/audit/export.csv", { query });
      saveFile(file.blob, file.fileName ?? "auditoria.csv");
      if (file.headers.get("x-truncated") === "true") {
        const total = Number(file.headers.get("x-total-rows"));
        setTruncated(
          `A exportação foi cortada nas primeiras ${EXPORT_LIMIT} linhas${
            Number.isFinite(total) && total > 0 ? ` de ${total.toLocaleString("pt-BR")}` : ""
          }. Use filtros (por exemplo, um período menor) e exporte em partes para ter todos os eventos.`,
        );
      } else {
        toast({ title: "Exportação concluída", variant: "success" });
      }
    } catch (err) {
      setExportProblem(describeError(err));
    } finally {
      setExporting(false);
    }
  }

  const columns: Column<AuditEventDto>[] = [
    { key: "at", header: "Data e hora", rowHeader: true, render: (e) => formatDateTime(e.at) },
    { key: "user", header: "Usuário", render: (e) => e.username },
    { key: "action", header: "Ação", render: (e) => actionLabel(e.action) },
    { key: "resource", header: "Recurso", render: (e) => (e.resource ? resourceLabel(e.resource) : "—") },
    {
      key: "outcome",
      header: "Resultado",
      render: (e) => <span className={OUTCOME_CLASS[e.outcome]}>{OUTCOME_LABEL[e.outcome]}</span>,
    },
    {
      key: "detail",
      header: "Detalhes",
      render: (e) => (
        <Button
          variant="ghost"
          onClick={() => setDetail(e)}
          aria-label={`Ver detalhes do evento de ${formatDateTime(e.at)}`}
        >
          Ver
        </Button>
      ),
    },
  ];

  const option = (v: string, label: string) => ({ value: v, label });
  const f = facets.data;

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Auditoria">
        <Button variant="secondary" loading={exporting} onClick={exportCsv}>
          <Download aria-hidden="true" className="size-4" />
          Exportar CSV
        </Button>
      </PageHeader>
      <p className="max-w-3xl text-ink-700">
        Registro somente leitura de todas as ações administrativas e de acesso, guardado por 365 dias. A
        exportação usa os filtros aplicados (até 100 mil linhas).
      </p>

      <search>
        <form onSubmit={apply} noValidate className="flex flex-wrap items-end gap-3">
          <TextField
            id="audit-from"
            label="De"
            type="date"
            value={draft.from}
            onChange={(e) => set("from")(e.target.value)}
            className="w-44"
          />
          <TextField
            id="audit-to"
            label="Até"
            type="date"
            value={draft.to}
            error={dateError}
            onChange={(e) => set("to")(e.target.value)}
            className="w-44"
          />
          <Select
            id="audit-user"
            label="Usuário"
            value={draft.userId}
            onValueChange={set("userId")}
            options={[option(ALL, "Todos"), ...(f?.users ?? []).map((u) => option(String(u.id), u.username))]}
            className="w-48"
          />
          <Select
            id="audit-action"
            label="Ação"
            value={draft.action}
            onValueChange={set("action")}
            options={[option(ALL, "Todas"), ...(f?.actions ?? []).map((a) => option(a, actionLabel(a)))]}
            className="w-64"
          />
          <Select
            id="audit-resource"
            label="Recurso"
            value={draft.resource}
            onValueChange={set("resource")}
            options={[option(ALL, "Todos"), ...(f?.resources ?? []).map((r) => option(r, resourceLabel(r)))]}
            className="w-52"
          />
          <Select
            id="audit-outcome"
            label="Resultado"
            value={draft.outcome}
            onValueChange={set("outcome")}
            options={[
              option(ALL, "Todos"),
              option("success", "Sucesso"),
              option("denied", "Recusado"),
              option("error", "Erro"),
            ]}
            className="w-40"
          />
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" className="size-4" />
            Filtrar
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setDraft(EMPTY);
              setApplied(EMPTY);
              setDateError(undefined);
              setPage(1);
            }}
          >
            Limpar filtros
          </Button>
        </form>
      </search>

      {truncated ? (
        <Alert variant="warning" title="Exportação incompleta">
          {truncated}
        </Alert>
      ) : null}
      <ProblemAlert problem={exportProblem ?? events.problem ?? facets.problem} />
      <Table
        caption="Eventos de auditoria"
        columns={columns}
        rows={events.data?.items ?? []}
        rowKey={(e) => e.id}
        busy={events.busy}
        failed={Boolean(events.problem)}
        emptyMessage={
          Object.keys(query).length ? "Nenhum evento com esses filtros." : "Nenhum evento registrado."
        }
        pagination={
          events.data
            ? {
                page: events.data.page,
                pageSize: events.data.pageSize,
                total: events.data.total,
                onPageChange: setPage,
              }
            : undefined
        }
      />

      {detail ? (
        <Dialog
          open
          onClose={() => setDetail(null)}
          title={actionLabel(detail.action)}
          footer={<Button onClick={() => setDetail(null)}>Fechar</Button>}
        >
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm text-ink-800">
            <dt className="font-medium">Quando</dt>
            <dd>{formatDateTime(detail.at)}</dd>
            <dt className="font-medium">Usuário</dt>
            <dd>{detail.username}</dd>
            <dt className="font-medium">Endereço (IP)</dt>
            <dd>{detail.ip || "—"}</dd>
            <dt className="font-medium">Ação</dt>
            <dd>
              {actionLabel(detail.action)} <code className="text-xs text-ink-600">({detail.action})</code>
            </dd>
            <dt className="font-medium">Recurso</dt>
            <dd>{detail.resource ? resourceLabel(detail.resource) : "—"}</dd>
            <dt className="font-medium">Item</dt>
            <dd>{detail.itemId ?? "—"}</dd>
            <dt className="font-medium">Resultado</dt>
            <dd className={OUTCOME_CLASS[detail.outcome]}>{OUTCOME_LABEL[detail.outcome]}</dd>
          </dl>
          <h3 className="mt-4 font-medium text-ink-900">Resumo</h3>
          {Object.keys(detail.summary).length ? (
            <pre className="mt-1 max-h-72 overflow-auto rounded bg-ink-100 p-3 text-xs text-ink-900">
              {JSON.stringify(detail.summary, null, 2)}
            </pre>
          ) : (
            <p className="text-ink-700">Sem detalhes.</p>
          )}
        </Dialog>
      ) : null}
    </section>
  );
}
