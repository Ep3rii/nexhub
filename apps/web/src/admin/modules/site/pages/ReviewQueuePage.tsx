import { useCallback, useState } from "react";
import { Table } from "../../../../ui/index.ts";
import { PageHeader, ProblemAlert, useLoad } from "../../common.tsx";
import { useSiteApi } from "../api.ts";
import { pageColumns } from "./columns.tsx";

/**
 * "Aguardando publicação" (T078, FR-020a): as páginas em revisão que a pessoa pode publicar (o
 * servidor filtra `review=pending` por `publish`, alcance e áreas). Cada título abre a página, onde
 * ficam "Publicar" e "Devolver com comentário" (PageActions).
 */

const PAGE_SIZE = 25;

export default function ReviewQueuePage() {
  const site = useSiteApi();
  const [page, setPage] = useState(1);
  const pages = useLoad(
    useCallback(() => site.pages.list({ review: "pending", page, pageSize: PAGE_SIZE }), [site, page]),
  );

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Aguardando publicação" />
      <p className="max-w-3xl text-ink-700">
        Páginas enviadas para revisão que você pode publicar. Abra uma página para pré-visualizar, publicar ou
        devolver com um comentário para quem a enviou.
      </p>
      <ProblemAlert problem={pages.problem} />
      <Table
        caption="Páginas aguardando publicação"
        columns={pageColumns({ review: false })}
        rows={pages.data?.items ?? []}
        rowKey={(p) => p.id}
        busy={pages.busy}
        failed={Boolean(pages.problem)}
        emptyMessage="Nenhuma página aguardando publicação."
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
