import type { Doc } from "@nexhub/shared/site/doc";
import { type ReactNode, useEffect, useState } from "react";
import { describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import { useSiteApi } from "../api.ts";
import { homeSample, type Sample } from "../preview/home-sample.ts";
import { Notice } from "../preview/Notice.tsx";
import { PreviewView } from "../preview/PreviewView.tsx";
import { LAYOUT_NAME, type LayoutTarget } from "./parts.ts";

/**
 * Pré-visualização do cabeçalho e do rodapé (T117; FR-018): `#/admin/site/layout/cabecalho/previa` e
 * `#/admin/site/layout/rodape/previa`. Mostra o rascunho gravado em volta da página inicial
 * publicada e guarda o `draftRev` para "Publicar", na tela "Layout".
 */

type State =
  | { kind: "loading" }
  | { kind: "ready"; doc: Doc; rev: number; sample: Sample }
  | { kind: "error"; message: string; reference: string | undefined };

function LayoutPreview({ target }: { target: LayoutTarget }): ReactNode {
  const site = useSiteApi();
  const { api } = useSession();
  const [state, setState] = useState<State>({ kind: "loading" });
  const name = LAYOUT_NAME[target];

  useEffect(() => {
    const ctrl = new AbortController();
    const signal = ctrl.signal;
    Promise.all([site.globals.get(target, { signal }), homeSample(api, signal)])
      .then(([{ draft }, sample]) => {
        if (!signal.aborted) setState({ kind: "ready", doc: draft.doc as Doc, rev: draft.rev, sample });
      })
      .catch((err: unknown) => {
        if (!signal.aborted) setState({ kind: "error", ...describeError(err) });
      });
    return () => ctrl.abort();
  }, [site, api, target]);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 tabIndex={-1} className="text-2xl font-semibold text-ink-900 outline-none">
          Pré-visualizar {name}
        </h1>
        <a
          className="text-brand-800 underline underline-offset-2 hover:text-brand-950"
          href="#/admin/site/layout"
        >
          Voltar para o layout
        </a>
      </div>
      {state.kind === "loading" ? (
        <p role="status" className="text-ink-700">
          Carregando…
        </p>
      ) : null}
      {state.kind === "error" ? (
        <Notice variant="error" reference={state.reference}>
          {state.message}
        </Notice>
      ) : null}
      {state.kind === "ready" ? (
        <>
          <p className="text-ink-700">
            Confira o rascunho do {name} e volte para o layout para publicar. Nada aqui fica visível ao
            público.
          </p>
          <PreviewView
            target={target}
            doc={state.doc}
            sample={state.sample.doc}
            title={state.sample.title}
            isHome={state.sample.isHome}
            draftRev={state.rev}
            rememberKey={target}
          />
        </>
      ) : null}
    </section>
  );
}

export function HeaderPreviewScreen() {
  return <LayoutPreview target="header" />;
}

export function FooterPreviewScreen() {
  return <LayoutPreview target="footer" />;
}
