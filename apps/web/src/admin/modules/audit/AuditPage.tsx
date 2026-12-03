import { type AuditEventDto, type AuditOutcome, auditFacetsSchema, auditPageSchema } from "@mi/shared";
import { Download, Search } from "lucide-react";
import { type FormEvent, useCallback, useMemo, useState } from "react";
import { Button, type Column, Dialog, Select, Table, TextField } from "../../../ui/index.ts";
import { API_BASE } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { formatDateTime, PageHeader, ProblemAlert, useLoad } from "../common.tsx";
import { actionLabel, resourceLabel } from "./labels.ts";

/**
 * Auditoria (T102, FR-031/032): somente leitura. Filtros por período, usuário, ação, recurso e
 * resultado; tabela paginada do mais recente para o mais antigo; detalhes do resumo; exportação
 * em CSV com os mesmos filtros.
 */

const PAGE_SIZE = 25;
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
  const [draft, setDraft] = useState<Filters>(EMPTY);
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
  const exportHref = `${API_BASE}/audit/export.csv${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`;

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
        <a
          href={exportHref}
          download
          className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 hover:bg-slate-100"
        >
          <Download aria-hidden="true" className="size-4" />
          Exportar CSV
        </a>
      </PageHeader>
      <p className="max-w-3xl text-slate-700">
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

      <ProblemAlert problem={events.problem ?? facets.problem} />
      <Table
        caption="Eventos de auditoria"
        columns={columns}
        rows={events.data?.items ?? []}
        rowKey={(e) => e.id}
        busy={events.busy}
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
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm text-slate-800">
            <dt className="font-medium">Quando</dt>
            <dd>{formatDateTime(detail.at)}</dd>
            <dt className="font-medium">Usuário</dt>
            <dd>{detail.username}</dd>
            <dt className="font-medium">Endereço (IP)</dt>
            <dd>{detail.ip || "—"}</dd>
            <dt className="font-medium">Ação</dt>
            <dd>
              {actionLabel(detail.action)} <code className="text-xs text-slate-600">({detail.action})</code>
            </dd>
            <dt className="font-medium">Recurso</dt>
            <dd>{detail.resource ? resourceLabel(detail.resource) : "—"}</dd>
            <dt className="font-medium">Item</dt>
            <dd>{detail.itemId ?? "—"}</dd>
            <dt className="font-medium">Resultado</dt>
            <dd className={OUTCOME_CLASS[detail.outcome]}>{OUTCOME_LABEL[detail.outcome]}</dd>
          </dl>
          <h3 className="mt-4 font-medium text-slate-900">Resumo</h3>
          {Object.keys(detail.summary).length ? (
            <pre className="mt-1 max-h-72 overflow-auto rounded bg-slate-100 p-3 text-xs text-slate-900">
              {JSON.stringify(detail.summary, null, 2)}
            </pre>
          ) : (
            <p className="text-slate-700">Sem detalhes.</p>
          )}
        </Dialog>
      ) : null}
    </section>
  );
}
