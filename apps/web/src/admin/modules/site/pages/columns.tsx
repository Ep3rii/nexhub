import { formatDateTime } from "@nexhub/shared/i18n/format";
import type { PageStatus, ReviewState } from "@nexhub/shared/schemas/site";
import type { Column } from "../../../../ui/index.ts";
import { linkClass } from "../../common.tsx";
import type { PageListItem } from "../api.ts";
import { REVIEW_LABEL, STATUS_LABEL } from "./labels.ts";

/** Peças das listas de páginas (T078): situação, revisão e colunas da tabela (FR-020b). */

export function StatusText({ status }: { status: PageStatus }) {
  const tone =
    status === "published" ? "text-green-800" : status === "changed" ? "text-amber-900" : "text-ink-700";
  return <span className={tone}>{STATUS_LABEL[status]}</span>;
}

export function ReviewText({ review }: { review: ReviewState }) {
  if (review === "none") return <span className="text-ink-600">{REVIEW_LABEL.none}</span>;
  return (
    <span className={review === "pending" ? "font-medium text-brand-800" : "font-medium text-red-800"}>
      {REVIEW_LABEL[review]}
    </span>
  );
}

/** Selos ao lado do título: página inicial e "somente com login". */
export function PageBadges({ isHome, loginOnly }: { isHome: boolean; loginOnly: boolean }) {
  return (
    <>
      {isHome ? (
        <span className="rounded bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-900">
          Página inicial
        </span>
      ) : null}
      {loginOnly ? (
        <span className="rounded bg-ink-100 px-2 py-0.5 text-xs font-medium text-ink-800">
          Somente com login
        </span>
      ) : null}
    </>
  );
}

/** Colunas da lista; "Aguardando publicação" omite a revisão (todas estão em revisão). */
export function pageColumns(opts: { review?: boolean } = {}): Column<PageListItem>[] {
  const cols: Column<PageListItem>[] = [
    {
      key: "title",
      header: "Título",
      rowHeader: true,
      render: (p) => (
        <span className="flex flex-wrap items-center gap-2">
          <a className={linkClass()} href={`#/admin/site/paginas/${p.id}`}>
            {p.title}
          </a>
          <PageBadges isHome={p.isHome} loginOnly={p.loginOnly} />
        </span>
      ),
    },
    {
      key: "slug",
      header: "Endereço",
      render: (p) => <code className="font-mono text-sm">/p/{p.slug}</code>,
    },
    { key: "status", header: "Situação", render: (p) => <StatusText status={p.status} /> },
  ];
  if (opts.review !== false) {
    cols.push({ key: "review", header: "Revisão", render: (p) => <ReviewText review={p.review} /> });
  }
  cols.push(
    { key: "owner", header: "Responsável", render: (p) => p.owner?.displayName ?? "—" },
    { key: "updated", header: "Atualizada em", render: (p) => formatDateTime(p.updatedAt) },
  );
  return cols;
}
