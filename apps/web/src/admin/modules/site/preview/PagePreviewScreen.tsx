import { type ReactNode, useEffect, useState } from "react";
import type { Params } from "../../../../router/index.ts";
import { describeError } from "../../../api/client.ts";
import { type PageDetail, useSiteApi } from "../api.ts";
import { Notice } from "./Notice.tsx";
import { PreviewView } from "./PreviewView.tsx";
import { pageKey } from "./previewed-rev.ts";

/**
 * Tela "Pré-visualizar" de uma página (T091; FR-018): `#/admin/site/paginas/:id/previa`.
 *
 * Lê o rascunho gravado (`GET /site/pages/:id`) e o pré-visualiza com `PreviewView`; o `draftRev`
 * desse rascunho fica guardado para "Publicar" (PageActions, T093). Quem edita grava antes de
 * abrir esta tela (o editor salva o rascunho ao trocar de tela, FR-017a), então o que se vê aqui é
 * o que será publicado.
 *
 * Sem o PageHeader de common.tsx: o chunk dele traz a Radix, fora das exceções do teste de estilo
 * inline (T006), que também cobre esta pasta.
 */

type State =
  | { kind: "loading" }
  | { kind: "ready"; page: PageDetail }
  | { kind: "error"; message: string; reference: string | undefined };

const backLinkClass = "text-brand-800 underline underline-offset-2 hover:text-brand-950";

export default function PagePreviewScreen({ params }: { params: Params }): ReactNode {
  const site = useSiteApi();
  const pageId = Number(params.id);
  const valid = Number.isInteger(pageId) && pageId > 0;
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    if (!valid) return;
    const ctrl = new AbortController();
    setState({ kind: "loading" });
    site.pages
      .get(pageId, { signal: ctrl.signal })
      .then((page) => {
        if (!ctrl.signal.aborted) setState({ kind: "ready", page });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setState({ kind: "error", ...describeError(err) });
      });
    return () => ctrl.abort();
  }, [site, pageId, valid]);

  const page = state.kind === "ready" ? state.page : null;
  const heading = page ? `Pré-visualizar: ${page.draft.title}` : "Pré-visualizar página";

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 tabIndex={-1} className="text-2xl font-semibold text-ink-900 outline-none">
          {heading}
        </h1>
        <a className={backLinkClass} href={valid ? `#/admin/site/paginas/${pageId}` : "#/admin/site/paginas"}>
          {valid ? "Voltar para a página" : "Voltar para Páginas"}
        </a>
      </div>
      {!valid ? <Notice variant="error">Página não encontrada.</Notice> : null}
      {valid && state.kind === "loading" ? (
        <p role="status" className="text-ink-700">
          Carregando…
        </p>
      ) : null}
      {state.kind === "error" ? (
        <Notice variant="error" reference={state.reference}>
          {state.message}
        </Notice>
      ) : null}
      {page ? (
        <>
          <p className="text-ink-700">
            Rascunho de <span className="font-medium">{page.isHome ? "#/" : `#/p/${page.slug}`}</span>
            {page.draft.loginOnly ? ", somente para quem entrou no site" : ""}. Nada aqui fica visível ao
            público.
          </p>
          <PreviewView
            doc={page.draft.doc}
            title={page.draft.title}
            isHome={page.isHome}
            slug={page.slug}
            draftRev={page.draft.rev}
            rememberKey={pageKey(page.id)}
          />
        </>
      ) : null}
    </section>
  );
}
