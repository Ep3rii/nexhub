import type { Doc } from "@nexhub/shared/site/doc";
import { type ReactNode, useEffect, useState } from "react";
import { describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import { docSchema, useSiteApi } from "../api.ts";
import { Notice } from "../preview/Notice.tsx";
import { PreviewView } from "../preview/PreviewView.tsx";

/**
 * Pré-visualização do menu (T116; FR-018): `#/admin/site/menu/previa`. O `POST /site/preview` não
 * tem um alvo para o menu: mostra-se a página inicial **publicada** com os globais em rascunho, e o
 * servidor usa o menu gravado. O `draftRev` fica guardado para "Publicar". Sem a página inicial (ou
 * com um link já indisponível nela, que não volta ao formato gravado), o corpo fica vazio.
 */

type Sample = { title: string; isHome: boolean; doc: Doc };
type State =
  | { kind: "loading" }
  | { kind: "ready"; rev: number; sample: Sample }
  | { kind: "error"; message: string; reference: string | undefined };

const SAMPLE: Sample = {
  title: "Página de exemplo",
  isHome: false,
  doc: { format: 1, scope: "page", types: {}, nodes: [] },
};

const homeSchema = {
  parse(value: unknown): Sample {
    const page = (value as { page?: { title?: unknown; doc?: unknown } } | null)?.page;
    const doc = docSchema.parse(page?.doc);
    if (JSON.stringify(doc).includes('"kind":"unavailable"')) return SAMPLE;
    return { title: String(page?.title ?? ""), isHome: true, doc };
  },
};

export default function NavPreviewScreen(): ReactNode {
  const site = useSiteApi();
  const { api } = useSession();
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    const ctrl = new AbortController();
    const signal = ctrl.signal;
    Promise.all([
      site.globals.get("nav", { signal }),
      api.get("/public/pages/home", homeSchema, { signal }).catch(() => SAMPLE),
    ])
      .then(([nav, sample]) => {
        if (!signal.aborted) setState({ kind: "ready", rev: nav.draft.rev, sample });
      })
      .catch((err: unknown) => {
        if (!signal.aborted) setState({ kind: "error", ...describeError(err) });
      });
    return () => ctrl.abort();
  }, [site, api]);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 tabIndex={-1} className="text-2xl font-semibold text-ink-900 outline-none">
          Pré-visualizar menu
        </h1>
        <a
          className="text-brand-800 underline underline-offset-2 hover:text-brand-950"
          href="#/admin/site/menu"
        >
          Voltar para o menu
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
            Confira o menu em rascunho e volte para publicar. Nada aqui fica visível ao público.
          </p>
          <PreviewView
            doc={state.sample.doc}
            title={state.sample.title}
            isHome={state.sample.isHome}
            draftRev={state.rev}
            rememberKey="nav"
            defaultGlobals="draft"
          />
        </>
      ) : null}
    </section>
  );
}
