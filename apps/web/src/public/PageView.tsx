/**
 * Conteúdo de uma página do site público (T107; FR-037, FR-037a, FR-037c, FR-038, FR-041;
 * research R16, R20).
 *
 * Fica no lugar do conteúdo, dentro do `<main>` do casco: cabeçalho, menu e rodapé já estão na
 * tela enquanto a página carrega, e aqui aparece "Carregando…" (FR-037). Estados:
 * - **página**: `<h1>` com o título (os blocos começam em `h2`, blocks.md) e o documento pelo
 *   `renderDoc`; o conteúdo só troca quando a folha da página carregou ou após 1,5 s
 *   (`swapSheet`);
 * - **não encontrada** (`404`): o mesmo aviso para inexistente, rascunho e despublicada (FR-038);
 * - **somente com login** (`401 login_required`): o aviso para entrar, sem título nem conteúdo;
 * - **sem conexão**: "Sem conexão…" com "Tentar de novo" (o casco mostra o nome guardado);
 * - **troca de senha pendente** (`401 must_change_password`): vai para `#/trocar-senha`.
 *
 * Conteúdo restrito nunca fica em armazenamento (R16): só em memória, e é descartado na hora
 * quando a sessão muda (`epoch`), junto com o `<link>` da folha da página.
 */
import { siteMessages } from "@nexhub/shared/i18n/site-messages";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { navigate } from "../router/index.ts";
import { renderDoc } from "../site/render/renderDoc.tsx";
import { fetchPage, PublicApiError, type PublicPage } from "./api.ts";
import { session as defaultSession, type SessionStore, useSession } from "./session.ts";
import { removeSheet, swapSheet } from "./styles.ts";

type View =
  | { kind: "loading" }
  | { kind: "page"; page: PublicPage }
  | { kind: "not_found" }
  | { kind: "login_required" }
  | { kind: "offline" }
  | { kind: "error" };

const titleClass = "text-3xl font-semibold text-[var(--nx-c-text)]";
const linkClass = "text-[var(--nx-c-primary)] underline underline-offset-4";
const buttonClass =
  "inline-flex min-h-6 min-w-6 items-center rounded-[var(--nx-radius-sm)] border border-current px-4 py-2 text-[var(--nx-c-primary)]";

/** Destino de volta de uma página (para o login). */
export const pagePath = (slug: string | null): string => (slug === null ? "/" : `/p/${slug}`);

/** "Página não encontrada" (FR-038): a mesma para rota desconhecida e página indisponível. */
export function NotFound(): ReactNode {
  return (
    <div className="flex flex-col gap-4">
      <h1 className={titleClass}>{siteMessages.notFoundTitle}</h1>
      <p>{siteMessages.notFoundText}</p>
      <p>
        <a className={linkClass} href="#/">
          {siteMessages.backToHome}
        </a>
      </p>
    </div>
  );
}

/** "Carregando…" no lugar do conteúdo (FR-037). */
export function Loading(): ReactNode {
  return <p role="status">{siteMessages.loading}</p>;
}

/** Sem rede (FR-041, R16). */
export function Offline({ onRetry }: { onRetry: () => void }): ReactNode {
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 className={titleClass}>{siteMessages.offlineTitle}</h1>
      <p role="alert">{siteMessages.offline}</p>
      <button type="button" className={buttonClass} onClick={onRetry}>
        {siteMessages.tryAgain}
      </button>
    </div>
  );
}

export interface PageViewProps {
  /** Endereço da página; `null` é a página inicial. */
  slug: string | null;
  siteName: string;
  /** Título da aba (sem o nome do site); chamado quando o estado da página se define. */
  onTitle: (title: string) => void;
  /** Sessão (trocável nos testes). */
  sessionStore?: SessionStore;
}

export function PageView({
  slug,
  siteName,
  onTitle,
  sessionStore = defaultSession,
}: PageViewProps): ReactNode {
  const state = useSession(sessionStore);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [retry, setRetry] = useState(0);
  const shownRef = useRef<PublicPage | null>(null);
  const onTitleRef = useRef(onTitle);
  onTitleRef.current = onTitle;
  // muda quando a sessão é limpa (`epoch`) e quando alguém entra: a página é buscada de novo
  const sessionKey = `${state.epoch}:${state.status === "authenticated"}`;
  const ended = state.status === "anonymous" && state.ended;

  useEffect(() => {
    // `sessionKey` e `retry` só disparam a nova busca
    void sessionKey;
    void retry;
    const ctrl = new AbortController();
    // conteúdo restrito sai da tela (e do DOM) antes de qualquer resposta (FR-037c)
    if (shownRef.current?.loginOnly) removeSheet("page");
    shownRef.current = null;
    setView({ kind: "loading" });

    const show = (next: View, title: string) => {
      if (ctrl.signal.aborted) return;
      setView(next);
      onTitleRef.current(title);
    };

    fetchPage(slug, ctrl.signal)
      .then(async (page) => {
        await swapSheet("page", page.styles.page);
        if (ctrl.signal.aborted) return;
        shownRef.current = page;
        show({ kind: "page", page }, page.title);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        if (err instanceof PublicApiError && err.code === "not_found") {
          removeSheet("page");
          show({ kind: "not_found" }, siteMessages.notFoundTitle);
        } else if (err instanceof PublicApiError && err.reason === "must_change_password") {
          removeSheet("page");
          navigate(`/trocar-senha?volta=${encodeURIComponent(pagePath(slug))}`, { replace: true });
        } else if (err instanceof PublicApiError && err.code === "unauthenticated") {
          removeSheet("page");
          // quem estava dentro e recebeu 401: a sessão terminou (FR-037c)
          sessionStore.expire();
          show({ kind: "login_required" }, siteMessages.loginRequiredTitle);
        } else if (err instanceof PublicApiError && err.code === "network") {
          show({ kind: "offline" }, siteMessages.offlineTitle);
        } else {
          // sem título próprio: a aba mostra só o nome do site
          show({ kind: "error" }, "");
        }
      });
    return () => ctrl.abort();
  }, [slug, sessionKey, retry, sessionStore]);

  // ao sair da página (outra rota), a folha de uma página restrita não fica no DOM
  useEffect(
    () => () => {
      if (shownRef.current?.loginOnly) removeSheet("page");
    },
    [],
  );

  switch (view.kind) {
    case "loading":
      return <Loading />;
    case "not_found":
      return <NotFound />;
    case "offline":
      return <Offline onRetry={() => setRetry((n) => n + 1)} />;
    case "error":
      return (
        <div className="flex flex-col items-start gap-4">
          <p role="alert">{siteMessages.loadError}</p>
          <button type="button" className={buttonClass} onClick={() => setRetry((n) => n + 1)}>
            {siteMessages.tryAgain}
          </button>
        </div>
      );
    case "login_required":
      return (
        <div className="flex flex-col gap-4">
          <h1 className={titleClass}>{siteMessages.loginRequiredTitle}</h1>
          {ended ? <p role="alert">{siteMessages.sessionEnded}</p> : null}
          <p>{siteMessages.loginRequired}</p>
          <p>
            <a className={linkClass} href={`#/entrar?volta=${encodeURIComponent(pagePath(slug))}`}>
              {siteMessages.loginRequiredAction}
            </a>
          </p>
        </div>
      );
    case "page": {
      const { page } = view;
      return (
        <article className="nx-page flex flex-col">
          {/* na página inicial o título fica só para leitores de tela (o logo já se apresenta) */}
          <h1 className={page.isHome ? "sr-only" : `${titleClass} px-4 pt-6`}>{page.title}</h1>
          {renderDoc(page.doc, { siteName })}
        </article>
      );
    }
  }
}
