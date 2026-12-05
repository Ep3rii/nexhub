import { formatDateTime } from "@nexhub/shared/i18n/format";
import { useCallback } from "react";
import { navigate, type Params } from "../../../../router/index.ts";
import { useSession } from "../../../session.tsx";
import { Loading, linkClass, PageHeader, ProblemAlert, useLoad } from "../../common.tsx";
import { useSiteApi } from "../api.ts";
import { pageKey, usePreviewedRev } from "../preview/previewed-rev.ts";
import { PageBadges, ReviewText, StatusText } from "./columns.tsx";
import { pageNotFound, statusOf } from "./labels.ts";
import { PageActions } from "./PageActions.tsx";

/**
 * Resumo de uma página (T078/T093): endereço, situação, revisão, rascunho e versão publicada, com as
 * ações da página (PageActions), o acesso ao histórico (T094) e o link "Editar no construtor"
 * (T090, `#/admin/site/paginas/:id/editar`), para quem pode editar. A pré-visualização (T091)
 * entra nesta tela pelas propriedades `previewRev`/`onPreview` das ações: "Pré-visualizar" abre
 * `#/admin/site/paginas/:id/previa`, e "Publicar" envia o `draftRev` que a pessoa viu ali.
 */
export default function PageScreen({ params }: { params: Params }) {
  const site = useSiteApi();
  const { can } = useSession();
  const id = Number(params.id);
  const valid = Number.isInteger(id) && id > 0;
  const page = useLoad(
    useCallback(() => (valid ? site.pages.get(id) : Promise.reject(pageNotFound())), [site, id, valid]),
  );
  const p = page.data;
  const previewRev = usePreviewedRev(pageKey(valid ? id : 0));

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title={p ? p.draft.title : "Página"} />
      <p>
        <a className={linkClass()} href="#/admin/site/paginas">
          Voltar para Páginas
        </a>
      </p>
      <ProblemAlert problem={page.problem} />
      {!p && page.busy ? <Loading /> : null}
      {p ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <PageBadges isHome={p.isHome} loginOnly={p.draft.loginOnly} />
            {can("site.pages", "edit") ? (
              <a className={linkClass()} href={`#/admin/site/paginas/${p.id}/editar`}>
                Editar no construtor
              </a>
            ) : null}
          </div>
          <dl className="grid max-w-3xl grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
            <dt className="font-medium text-ink-800">Endereço</dt>
            <dd>
              <code className="font-mono">/p/{p.slug}</code>
              {p.slugLocked ? (
                <span className="text-sm text-ink-700"> (fixo depois da publicação)</span>
              ) : null}
            </dd>
            <dt className="font-medium text-ink-800">Situação</dt>
            <dd>
              <StatusText status={statusOf(p)} />
            </dd>
            <dt className="font-medium text-ink-800">Revisão</dt>
            <dd>
              <ReviewText review={p.review.state} />
            </dd>
            <dt className="font-medium text-ink-800">Responsável</dt>
            <dd>{p.owner?.displayName ?? "—"}</dd>
            <dt className="font-medium text-ink-800">Rascunho salvo em</dt>
            <dd>
              {formatDateTime(p.draft.savedAt)}
              {p.draft.savedBy ? ` por ${p.draft.savedBy.displayName}` : ""}
            </dd>
            <dt className="font-medium text-ink-800">Versão publicada</dt>
            <dd>
              {p.live
                ? `Versão ${p.live.number}, em ${formatDateTime(p.live.publishedAt)}${
                    p.live.publishedBy ? ` por ${p.live.publishedBy.displayName}` : ""
                  }`
                : "Nenhuma"}
            </dd>
          </dl>
          <PageActions
            page={p}
            previewRev={previewRev}
            onPreview={() => navigate(`/admin/site/paginas/${p.id}/previa`)}
            onChanged={page.reload}
          />
        </>
      ) : null}
    </section>
  );
}
