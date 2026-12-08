import { PAGE_STATUSES, type PageStatus, REVIEW_STATES, type ReviewState } from "@nexhub/shared/schemas/site";
import { Plus, Search } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { navigate } from "../../../../router/index.ts";
import { Button, Select, Table, TextField } from "../../../../ui/index.ts";
import { useSession } from "../../../session.tsx";
import { PageHeader, ProblemAlert, useLoad } from "../../common.tsx";
import { useSiteApi } from "../api.ts";
import { pageColumns } from "./columns.tsx";
import { REVIEW_LABEL, STATUS_LABEL } from "./labels.ts";

/**
 * Lista de páginas do site (T078, FR-020b): busca por título ou endereço, situação e estado de
 * revisão de cada página em colunas separadas, filtros de situação e de revisão e paginação.
 * "Nova página" aparece para quem pode criar.
 */

const PAGE_SIZE = 25;
const ALL = "todas";

export default function PagesPage() {
  const { can } = useSession();
  const site = useSiteApi();
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(ALL);
  const [review, setReview] = useState(ALL);
  const [page, setPage] = useState(1);

  const pages = useLoad(
    useCallback(
      () =>
        site.pages.list({
          ...(q ? { q } : {}),
          ...(status !== ALL ? { status: status as PageStatus } : {}),
          ...(review !== ALL ? { review: review as ReviewState } : {}),
          page,
          pageSize: PAGE_SIZE,
        }),
      [site, q, status, review, page],
    ),
  );

  function search(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setQ(typed.trim());
  }

  const filtered = Boolean(q) || status !== ALL || review !== ALL;

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Páginas">
        {can("site.pages", "create") ? (
          <Button onClick={() => navigate("/admin/site/paginas/nova")}>
            <Plus aria-hidden="true" className="size-4" />
            Nova página
          </Button>
        ) : null}
      </PageHeader>

      <search>
        <form onSubmit={search} className="flex flex-wrap items-end gap-3">
          <TextField
            id="busca-paginas"
            label="Buscar por título ou endereço"
            value={typed}
            maxLength={120}
            onChange={(e) => setTyped(e.target.value)}
            className="w-72"
          />
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" className="size-4" />
            Buscar
          </Button>
          <Select
            id="filtro-situacao-pagina"
            label="Situação"
            value={status}
            onValueChange={(v) => {
              setPage(1);
              setStatus(v);
            }}
            options={[
              { value: ALL, label: "Todas" },
              ...PAGE_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
            ]}
            className="w-64"
          />
          <Select
            id="filtro-revisao-pagina"
            label="Revisão"
            value={review}
            onValueChange={(v) => {
              setPage(1);
              setReview(v);
            }}
            options={[
              { value: ALL, label: "Todas" },
              ...REVIEW_STATES.map((s) => ({ value: s, label: REVIEW_LABEL[s] })),
            ]}
            className="w-44"
          />
        </form>
      </search>

      <ProblemAlert problem={pages.problem} />
      <Table
        caption="Páginas do site"
        columns={pageColumns()}
        rows={pages.data?.items ?? []}
        rowKey={(p) => p.id}
        busy={pages.busy}
        failed={Boolean(pages.problem)}
        emptyMessage={
          filtered ? "Nenhuma página encontrada com esses filtros." : "Nenhuma página criada ainda."
        }
        pagination={
          pages.data
            ? {
                page: pages.data.page,
                pageSize: pages.data.pageSize,
                total: pages.data.total,
                onPageChange: setPage,
              }
            : undefined
        }
      />
    </section>
  );
}
