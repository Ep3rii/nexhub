/**
 * Casco do site público (T106; FR-037 a FR-042; research R16, R20). Não importa nada do painel
 * (FR-061; regra do Biome).
 *
 * Roteador por hash: `#/` (página inicial), `#/p/<endereço>`, `#/entrar`, `#/trocar-senha` e
 * "Página não encontrada" para o resto. O casco traz o link "Pular para o conteúdo", o
 * cabeçalho (com o menu e as ações de sessão), o `<main tabindex="-1">` que recebe o foco a cada
 * navegação e o rodapé, tudo dentro de `<div class="nx-site">`, que é o contêiner de consulta
 * (`nx`) e recebe as variáveis do tema.
 *
 * `/public/chrome` é buscado de novo ao carregar, a cada navegação e a cada mudança de sessão
 * (FR-037, SC-002): o menu nunca mostra item de página despublicada nem de página "somente com
 * login" depois de sair. O título da aba é `"<título> — <nome do site>"` (FR-040).
 *
 * Nada institucional fica fixo aqui (SC-003): só o nome do site (de `/public/site`; o último
 * recebido fica guardado no navegador, para o app instalado mostrar o nome certo sem rede) e as
 * mensagens de `siteMessages`.
 */
import { documentTitle, siteMessages } from "@nexhub/shared/i18n/site-messages";
import { isSlugFormat } from "@nexhub/shared/site/slug";
import { type MouseEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { matchPath, navigate, queryFromHash, useHash } from "../router/index.ts";
import { Footer } from "../site/chrome/Footer.tsx";
import { Header } from "../site/chrome/Header.tsx";
import { Nav } from "../site/chrome/Nav.tsx";
import { type Chrome, fetchChrome, fetchSiteName, logout, PublicApiError } from "./api.ts";
import { ChangePasswordPage } from "./ChangePasswordPage.tsx";
import { LoginPage } from "./LoginPage.tsx";
import { Loading, NotFound, PageView } from "./PageView.tsx";
import { session, useSession } from "./session.ts";
import { swapSheet } from "./styles.ts";

/** Nome usado antes da primeira resposta de `/public/site` (o do produto, não o institucional). */
const DEFAULT_NAME = "Nexhub";
/** Única chave do armazenamento do navegador usada pelo casco (`pwa.test.ts`). */
const STORAGE_KEY = "nexhub.site.name";
/** Alvo do link "Pular para o conteúdo". */
const MAIN_ID = "conteudo";

// ---------------------------------------------------------------- rotas

export type PublicRoute =
  | { kind: "home" }
  | { kind: "page"; slug: string }
  | { kind: "login" }
  | { kind: "change-password" }
  | { kind: "not-found" };

/** Rota do casco para um caminho do hash (já normalizado por `pathFromHash`). */
export function resolvePublicRoute(path: string): PublicRoute {
  if (path === "/") return { kind: "home" };
  if (path === "/entrar") return { kind: "login" };
  if (path === "/trocar-senha") return { kind: "change-password" };
  const slug = matchPath("/p/:slug", path)?.slug;
  if (slug !== undefined && isSlugFormat(slug)) return { kind: "page", slug };
  return { kind: "not-found" };
}

/**
 * Destino de volta depois de entrar ou trocar a senha (`?volta=`). Só a página inicial ou uma
 * página do site; qualquer outro valor (painel, endereço externo, caminho estranho) vira `/`.
 */
export function safeReturnPath(value: string | null): string {
  if (value === null || value === "/") return "/";
  const route = resolvePublicRoute(value);
  return route.kind === "page" && value === `/p/${route.slug}` ? value : "/";
}

// ---------------------------------------------------------------- nome do site

function storedName(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || DEFAULT_NAME;
  } catch {
    return DEFAULT_NAME;
  }
}

function useSiteName(): string {
  const [name, setName] = useState(storedName);
  useEffect(() => {
    const ctrl = new AbortController();
    fetchSiteName(ctrl.signal)
      .then((n) => {
        if (n === null || ctrl.signal.aborted) return;
        setName(n);
        try {
          localStorage.setItem(STORAGE_KEY, n);
        } catch {
          // navegador sem armazenamento (modo privado restrito): segue sem guardar
        }
      })
      .catch(() => {
        // sem rede: fica o nome guardado (FR-041)
      });
    return () => ctrl.abort();
  }, []);
  return name;
}

// ---------------------------------------------------------------- casco (menu, cabeçalho, rodapé)

/**
 * Busca `/public/chrome` sempre que `key` muda (navegação ou sessão). As folhas do tema, do
 * cabeçalho e do rodapé são trocadas antes de o casco novo aparecer (ou após 1,5 s). Sem rede, o
 * último casco recebido continua na tela.
 */
function useChrome(key: string): { chrome: Chrome | null; offline: boolean } {
  const [chrome, setChrome] = useState<Chrome | null>(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    // `key` só dispara a nova busca
    void key;
    const ctrl = new AbortController();
    fetchChrome(ctrl.signal)
      .then(async (next) => {
        await Promise.all([
          swapSheet("theme", next.styles.theme),
          swapSheet("header", next.styles.header),
          swapSheet("footer", next.styles.footer),
        ]);
        if (ctrl.signal.aborted) return;
        setChrome(next);
        setOffline(false);
        session.reconcile(next.session);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setOffline(err instanceof PublicApiError && err.code === "network");
      });
    return () => ctrl.abort();
  }, [key]);
  return { chrome, offline };
}

const actionClass =
  "inline-flex min-h-6 min-w-6 items-center rounded-[var(--nx-radius-sm)] px-3 py-2 text-[var(--nx-c-primary)] underline-offset-4 hover:underline";

function SessionActions({
  loginAvailable,
  returnTo,
  onSignOut,
}: {
  loginAvailable: boolean;
  returnTo: string;
  onSignOut: () => void;
}): ReactNode {
  const state = useSession();
  if (state.status === "authenticated") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{state.displayName}</span>
        <button type="button" className={actionClass} onClick={onSignOut}>
          {siteMessages.logout}
        </button>
      </div>
    );
  }
  if (!loginAvailable || state.status === "unknown") return null;
  return (
    <a className={actionClass} href={`#/entrar?volta=${encodeURIComponent(returnTo)}`}>
      {siteMessages.login}
    </a>
  );
}

/** `#/trocar-senha`: só com sessão `site` que precisa trocar a senha. */
function ChangePasswordRoute({ returnTo }: { returnTo: string }): ReactNode {
  const state = useSession();
  useEffect(() => {
    if (state.status === "anonymous") {
      navigate(`/entrar?volta=${encodeURIComponent(returnTo)}`, { replace: true });
    } else if (state.status === "authenticated" && !state.mustChangePassword) {
      navigate(returnTo, { replace: true });
    }
  }, [state, returnTo]);
  if (state.status !== "authenticated" || !state.mustChangePassword) return <Loading />;
  return <ChangePasswordPage csrfToken={state.csrfToken} returnTo={returnTo} />;
}

// ---------------------------------------------------------------- aplicativo

export function PublicApp({ path }: { path: string }): ReactNode {
  const hash = useHash();
  const siteName = useSiteName();
  const state = useSession();
  const route = resolvePublicRoute(path);
  const returnTo = safeReturnPath(queryFromHash(hash).get("volta"));
  const mainRef = useRef<HTMLElement>(null);
  const [pageTitle, setPageTitle] = useState("");

  // sessão: canal entre abas e releitura em visibilitychange/pageshow (FR-037c)
  useEffect(() => {
    session.start();
    return () => session.stop();
  }, []);

  const { chrome, offline } = useChrome(`${hash}|${state.status}:${state.epoch}`);

  // foco no conteúdo a cada navegação (não no primeiro carregamento)
  const firstRender = useRef(true);
  useEffect(() => {
    void hash;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus();
  }, [hash]);

  // título da aba (FR-040)
  const title =
    route.kind === "login"
      ? siteMessages.loginTitle
      : route.kind === "change-password"
        ? siteMessages.changePasswordTitle
        : route.kind === "not-found"
          ? siteMessages.notFoundTitle
          : pageTitle;
  useEffect(() => {
    document.title = documentTitle(title, siteName);
  }, [title, siteName]);

  const onPageTitle = useCallback((t: string) => setPageTitle(t), []);

  const skip = (e: MouseEvent<HTMLAnchorElement>) => {
    // o hash é do roteador: em vez de mudar o endereço, só leva o foco ao conteúdo
    e.preventDefault();
    mainRef.current?.focus();
  };

  async function signOut(): Promise<void> {
    if (state.status !== "authenticated") return;
    try {
      await logout(state.csrfToken);
    } catch {
      // sem rede ou sessão já encerrada: o estado local é limpo do mesmo jeito
    } finally {
      // limpa aqui e avisa as outras abas depois do servidor, para a releitura delas já ver a
      // sessão encerrada (FR-037c)
      session.signOut();
    }
  }

  const currentHref = route.kind === "home" ? "#/" : route.kind === "page" ? `#/p/${route.slug}` : undefined;
  const ctx = { siteName };
  const backTo = route.kind === "page" ? `/p/${route.slug}` : route.kind === "home" ? "/" : returnTo;

  let content: ReactNode;
  switch (route.kind) {
    case "home":
    case "page":
      content = (
        <PageView
          key={route.kind === "page" ? route.slug : ""}
          slug={route.kind === "page" ? route.slug : null}
          siteName={siteName}
          onTitle={onPageTitle}
        />
      );
      break;
    case "login":
      // login do site desligado (nenhuma demanda, R15): a rota não existe para quem está fora
      content =
        chrome !== null && !chrome.loginAvailable && state.status !== "authenticated" ? (
          <NotFound />
        ) : (
          <LoginPage returnTo={returnTo} />
        );
      break;
    case "change-password":
      content = <ChangePasswordRoute returnTo={returnTo} />;
      break;
    case "not-found":
      content = <NotFound />;
      break;
  }

  return (
    <div className="nx-site flex min-h-screen flex-col bg-[var(--nx-c-surface)] text-[var(--nx-c-text)]">
      <a className="nx-skip" href={`#${MAIN_ID}`} onClick={skip}>
        {siteMessages.skipToContent}
      </a>
      {chrome !== null ? (
        <Header doc={chrome.header} ctx={ctx}>
          <Nav items={chrome.nav} {...(currentHref !== undefined ? { currentHref } : {})} />
          <SessionActions loginAvailable={chrome.loginAvailable} returnTo={backTo} onSignOut={signOut} />
        </Header>
      ) : (
        // antes do casco (ou sem rede na primeira visita): só o nome guardado (FR-041)
        <header className="nx-header">
          <p className="px-4 py-3 text-lg font-semibold">{siteName}</p>
        </header>
      )}
      <main ref={mainRef} id={MAIN_ID} tabIndex={-1} className="nx-main flex w-full flex-1 flex-col">
        {offline && chrome === null && route.kind !== "home" && route.kind !== "page" ? (
          <p role="status" className="px-4 pt-4">
            {siteMessages.offline}
          </p>
        ) : null}
        {content}
      </main>
      {chrome !== null ? <Footer doc={chrome.footer} ctx={ctx} /> : null}
    </div>
  );
}
