import type { Doc } from "@nexhub/shared/site/doc";
import { type MouseEvent, type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { Footer } from "../../../../site/chrome/Footer.tsx";
import { Header } from "../../../../site/chrome/Header.tsx";
import { Nav } from "../../../../site/chrome/Nav.tsx";
import { renderDoc } from "../../../../site/render/renderDoc.tsx";
import { describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import { type PreviewResponse, useSiteApi } from "../api.ts";
import { unresolve } from "../unresolve.ts";
import { Notice } from "./Notice.tsx";
import { PreviewStyles } from "./PreviewStyles.tsx";
import { type PreviewedKey, rememberPreviewedRev } from "./previewed-rev.ts";
import { previewCss } from "./stylesheet.ts";
import { DEFAULT_PREVIEW_WIDTH, PREVIEW_WIDTHS, type PreviewWidth, widthClass } from "./widths.ts";

/**
 * Pré-visualização de uma página (T091; FR-018, FR-010b; research R3, R22; contracts/api.md,
 * `POST /site/preview`).
 *
 * Envia o documento a `POST /site/preview` (que não grava nada) e exibe a resposta com os mesmos
 * componentes do site público: `Header` + `Nav`, o corpo pelo `renderDoc` e o `Footer`, dentro de
 * um `.nx-site` com a largura escolhida (celular, tablet ou computador, por classe e consulta de
 * contêiner). As folhas de tema, cabeçalho, rodapé e corpo são geradas no navegador e ficam no
 * `<style nonce>` (PreviewStyles). A pessoa escolhe:
 * - **ver como** "visitante sem login" (padrão, `as: "anonymous"`) ou "visitante com login"
 *   (`as: "login"`): muda links, itens de menu e campos que dependem do login (FR-018);
 * - **menu, cabeçalho e rodapé** em rascunho ou publicados (`globals`). Sem permissão para ver os
 *   rascunhos, o servidor usa os publicados e avisa (`globals_live_only`).
 *
 * Quando o documento veio de um rascunho gravado (`draftRev`), a prévia bem-sucedida guarda esse
 * `draftRev` para "Publicar" (previewed-rev.ts): publica-se o que se viu.
 *
 * Com `target` `header` ou `footer` (layout, T117), `doc` é o cabeçalho ou o rodapé: o servidor o
 * devolve no lugar dele, e o corpo é a página de exemplo (`sample`), só exibida.
 *
 * Links internos não navegam (o painel ficaria para trás); links externos abrem em outra aba,
 * como no site.
 */

export type PreviewGlobals = "draft" | "live";
export type PreviewTarget = "page" | "header" | "footer";
export type PreviewAs = "anonymous" | "login";

export interface PreviewViewProps {
  /** O que `doc` é (padrão: o corpo da página). */
  target?: PreviewTarget;
  /** Corpo exibido quando `doc` é o cabeçalho ou o rodapé. */
  sample?: Doc;
  /** Documento `page` ou `section` (ou o do `target`) a pré-visualizar (rascunho ou versão). */
  doc: Doc;
  /** Título exibido no `<h1>` da página, como no site. */
  title: string;
  /** Página inicial: o título fica só para leitores de tela, como no site. */
  isHome?: boolean;
  /** Endereço da página, para marcar o item atual do menu (`aria-current`). */
  slug?: string | null;
  /** `draftRev` do rascunho gravado que `doc` representa, guardado em `rememberKey` após a prévia. */
  draftRev?: number;
  rememberKey?: PreviewedKey;
  /** Escolha inicial dos globais (padrão: publicados). */
  defaultGlobals?: PreviewGlobals;
}

type State =
  | { kind: "loading" }
  | { kind: "ready"; res: PreviewResponse }
  | { kind: "error"; message: string; reference: string | undefined };

const AS_OPTIONS: ReadonlyArray<{ value: PreviewAs; label: string }> = [
  { value: "anonymous", label: "Visitante sem login" },
  { value: "login", label: "Visitante com login" },
];

const GLOBALS_OPTIONS: ReadonlyArray<{ value: PreviewGlobals; label: string }> = [
  { value: "live", label: "Publicados" },
  { value: "draft", label: "Rascunhos" },
];

/** Os globais que a opção troca: o que está em `doc` aparece sempre como enviado. */
const GLOBALS_LEGEND: Record<PreviewTarget, string> = {
  page: "Menu, cabeçalho e rodapé",
  header: "Menu e rodapé",
  footer: "Menu e cabeçalho",
};

/** Avisos da resposta em texto (os do documento trazem `message`; os outros, só o tipo). */
const WARNING_TEXT: Record<string, string> = {
  globals_live_only: "Menu, cabeçalho e rodapé aparecem como estão publicados.",
  broken_link: "Há um link para uma página que não existe mais.",
  restricted_link: "Há um link para uma página que só aparece para quem entrou.",
  image_missing: "Há uma imagem que não existe mais na biblioteca.",
  incomplete: "Há um bloco com campos obrigatórios sem preencher.",
};

export function warningText(w: PreviewResponse["warnings"][number]): string {
  if (typeof w === "string") return WARNING_TEXT[w] ?? w;
  return w.message || WARNING_TEXT[w.kind] || w.kind;
}

/** Título da página como o site o mostra (o mesmo de `PageView`). */
const titleClass = "text-3xl font-semibold text-[var(--nx-c-text)]";

function Choice<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
}): ReactNode {
  return (
    <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <legend className="mb-1 text-sm font-medium text-ink-900">{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-ink-800">
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
            className="size-4 accent-brand-700"
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

export function PreviewView({
  target = "page",
  sample,
  doc,
  title,
  isHome = false,
  slug = null,
  draftRev,
  rememberKey,
  defaultGlobals = "live",
}: PreviewViewProps): ReactNode {
  const site = useSiteApi();
  const { api, state: session } = useSession();
  const userId = session.status === "ready" ? session.me.user.id : null;
  const baseId = useId();
  const [width, setWidth] = useState<PreviewWidth>(DEFAULT_PREVIEW_WIDTH);
  const [as, setAs] = useState<PreviewAs>("anonymous");
  const [globals, setGlobals] = useState<PreviewGlobals>(defaultGlobals);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [retry, setRetry] = useState(0);
  const [siteName, setSiteName] = useState("");
  const [linkNotice, setLinkNotice] = useState(false);

  // nome do site para o logo (o mesmo de `/public/site` que o casco público usa)
  useEffect(() => {
    const ctrl = new AbortController();
    api
      .get("/public/site", siteNameSchema, { signal: ctrl.signal })
      .then((r) => {
        if (!ctrl.signal.aborted) setSiteName(r.name);
      })
      .catch(() => {
        // sem o nome, o logo mostra só o símbolo; a prévia continua
      });
    return () => ctrl.abort();
  }, [api]);

  useEffect(() => {
    void retry; // só dispara a nova busca
    const ctrl = new AbortController();
    setState({ kind: "loading" });
    site
      // o rascunho lido pelo editor vem resolvido; a pré-visualização recebe o formato gravado
      .preview({ target, doc: unresolve(doc), globals, as }, { signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setState({ kind: "ready", res });
        // o menu só foi visto em rascunho com a opção "Rascunhos"; a página, o cabeçalho e o rodapé
        // vêm sempre em `doc`
        const seen = rememberKey?.startsWith("page:") || rememberKey === target || globals === "draft";
        if (seen && rememberKey !== undefined && draftRev !== undefined && userId !== null) {
          rememberPreviewedRev(rememberKey, draftRev, userId);
        }
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setState({ kind: "error", ...describeError(err) });
      });
    return () => ctrl.abort();
  }, [site, target, doc, globals, as, retry, rememberKey, draftRev, userId]);

  const res = state.kind === "ready" ? state.res : null;
  const body = target === "page" ? res?.doc : sample;
  const sheets = useMemo(
    () => (res ? previewCss({ theme: res.theme, header: res.header, footer: res.footer, body }) : null),
    [res, body],
  );

  // links internos (`#/…`) não saem do painel; externos abrem em outra aba e e-mail/telefone
  // abrem o aplicativo do sistema, como no site
  const onClickCapture = (e: MouseEvent<HTMLElement>) => {
    const a = e.target instanceof Element ? e.target.closest("a") : null;
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    if (a.getAttribute("target") === "_blank" && /^https?:/i.test(href)) return;
    if (/^(mailto|tel):/i.test(href)) return;
    e.preventDefault();
    setLinkNotice(true);
  };

  const ctx = { siteName, panel: { editing: false, anonymous: as === "anonymous" } };
  const currentHref = isHome ? "#/" : slug ? `#/p/${slug}` : undefined;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-x-8 gap-y-3 rounded-md border border-ink-200 bg-white p-3">
        <Choice
          legend="Largura"
          name={`${baseId}-largura`}
          options={PREVIEW_WIDTHS.map((w) => ({ value: w.key, label: w.label }))}
          value={width}
          onChange={setWidth}
        />
        <Choice legend="Ver como" name={`${baseId}-como`} options={AS_OPTIONS} value={as} onChange={setAs} />
        <Choice
          legend={GLOBALS_LEGEND[target]}
          name={`${baseId}-globais`}
          options={GLOBALS_OPTIONS}
          value={globals}
          onChange={setGlobals}
        />
      </div>

      {state.kind === "loading" ? (
        <p role="status" className="text-ink-700">
          Carregando a pré-visualização…
        </p>
      ) : null}
      {state.kind === "error" ? (
        <div className="flex flex-col items-start gap-2">
          <Notice variant="error" reference={state.reference}>
            {state.message}
          </Notice>
          <button
            type="button"
            className="text-brand-800 underline underline-offset-2 hover:text-brand-950"
            onClick={() => setRetry((n) => n + 1)}
          >
            Tentar de novo
          </button>
        </div>
      ) : null}
      {res && res.warnings.length > 0 ? (
        <Notice variant="warning" title="Avisos">
          <ul className="list-disc pl-5">
            {res.warnings.map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: avisos sem identidade própria, lista fixa
              <li key={i}>{warningText(w)}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {sheets?.tooLarge ? (
        <Notice variant="warning">
          Parte da aparência não pôde ser exibida: o estilo ficou grande demais.
        </Notice>
      ) : null}
      {linkNotice ? (
        <p role="status" className="text-sm text-ink-700">
          Na pré-visualização, os links não abrem outras páginas do site.
        </p>
      ) : null}

      {res && sheets ? (
        <section
          aria-label="Pré-visualização"
          className="overflow-x-auto rounded-md border border-ink-300 bg-ink-100 p-2"
        >
          <PreviewStyles css={sheets.css} />
          {/* o `.nx-site` é o contêiner de consulta `nx`: a largura vem só da classe */}
          <div
            data-testid="preview-site"
            data-width={width}
            onClickCapture={onClickCapture}
            className={`nx-site mx-auto flex min-h-[32rem] shrink-0 flex-col bg-[var(--nx-c-surface)] text-[var(--nx-c-text)] ${widthClass(width)}`}
          >
            <Header doc={res.header} ctx={ctx}>
              <Nav items={res.nav} {...(currentHref !== undefined ? { currentHref } : {})} />
            </Header>
            <div className="nx-main flex w-full flex-1 flex-col">
              <article className="nx-page flex flex-col">
                <h1 className={isHome ? "sr-only" : `${titleClass} px-4 pt-6`}>{title}</h1>
                {renderDoc(body, ctx)}
              </article>
            </div>
            <Footer doc={res.footer} ctx={ctx} />
          </div>
        </section>
      ) : null}
    </div>
  );
}

const siteNameSchema = {
  parse(value: unknown): { name: string } {
    const name = (value as { name?: unknown } | null)?.name;
    return { name: typeof name === "string" ? name.trim() : "" };
  },
};
