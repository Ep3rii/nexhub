import type { Action } from "@mi/shared";
import { LogOut, ShieldAlert } from "lucide-react";
import { type ComponentType, lazy, type ReactNode, Suspense, useEffect, useRef } from "react";
import { navigate, resolveRoute } from "../../router/index.ts";
import { Alert, Button, cn } from "../../ui/index.ts";
import { useSession } from "../session.tsx";
import { ChangePasswordPage } from "./ChangePasswordPage.tsx";
import { LoginPage } from "./LoginPage.tsx";

/**
 * Casca do painel (T069): login, troca de senha obrigatória, layout com menu filtrado por
 * permissão (FR-026), saída e aviso permanente de conexão sem criptografia.
 */

const SettingsPage = lazy(() => import("../modules/settings/SettingsPage.tsx"));

/** Quem vê cada item do menu: só administrador, ou quem tem a ação no recurso. */
type Requirement = { adminOnly: true } | { resource: string; action: Action } | null;

interface Screen {
  path: string;
  title: string;
  /** Item do menu (omitido = tela fora do menu). */
  menu?: string;
  requires: Requirement;
  Component: ComponentType;
}

function Home() {
  const { state } = useSession();
  const name = state.status === "ready" ? state.me.user.displayName : "";
  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold text-slate-900">Olá, {name}</h1>
      <p className="text-slate-700">Use o menu para administrar a intranet.</p>
    </section>
  );
}

function VoluntaryPasswordChange() {
  return <ChangePasswordPage mandatory={false} />;
}

export const SCREENS: Screen[] = [
  { path: "/admin", title: "Início", menu: "Início", requires: null, Component: Home },
  {
    path: "/admin/configuracoes",
    title: "Configurações",
    menu: "Configurações",
    requires: { adminOnly: true },
    Component: SettingsPage,
  },
  { path: "/admin/senha", title: "Trocar senha", requires: null, Component: VoluntaryPasswordChange },
];

function InsecureBanner() {
  if (typeof window === "undefined" || window.location.protocol !== "http:") return null;
  return (
    <div role="note" className="flex items-center gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-950">
      <ShieldAlert aria-hidden="true" className="size-4 shrink-0" />
      Conexão sem criptografia (HTTP): senhas e dados trafegam abertos na rede. Peça ao responsável pela
      instalação para ativar o HTTPS.
    </div>
  );
}

function Loading() {
  return (
    <p role="status" className="p-8 text-slate-700">
      Carregando…
    </p>
  );
}

export function AdminShell({ path }: { path: string }) {
  const { state, logout, can } = useSession();
  const mainRef = useRef<HTMLElement>(null);

  const allowed = (r: Requirement) =>
    r === null ||
    (state.status === "ready" && ("adminOnly" in r ? state.me.isAdmin : can(r.resource, r.action)));
  const match = resolveRoute(
    SCREENS.map((s) => ({ path: s.path, value: s })),
    path,
  );
  const screen = match?.value;

  // título da aba conforme o que está na tela (login e troca obrigatória mandam sobre a rota)
  const title =
    state.status === "anonymous"
      ? "Entrar"
      : state.status === "ready" && state.me.mustChangePassword
        ? "Defina uma nova senha"
        : (screen?.title ?? "Página não encontrada");
  useEffect(() => {
    document.title = `${title} · Painel`;
  }, [title]);

  // foco no conteúdo a cada troca de tela (navegação por leitor de tela)
  useEffect(() => {
    if (screen) mainRef.current?.focus();
  }, [screen]);

  if (state.status === "loading") return <Loading />;
  if (state.status === "anonymous") {
    return (
      <>
        <InsecureBanner />
        <LoginPage expired={state.expired} />
      </>
    );
  }

  const { me } = state;
  const menu = SCREENS.filter((s) => s.menu && allowed(s.requires));
  let content: ReactNode;
  if (me.mustChangePassword) content = <ChangePasswordPage mandatory />;
  else if (!screen) {
    content = (
      <section>
        <h1 className="text-2xl font-semibold text-slate-900">Página não encontrada</h1>
        <p className="mt-2">
          <a className="text-blue-800 underline" href="#/admin">
            Ir para o início do painel
          </a>
        </p>
      </section>
    );
  } else if (!allowed(screen.requires)) {
    content = <Alert variant="error">Você não tem permissão para acessar esta tela.</Alert>;
  } else {
    const { Component } = screen;
    content = (
      <Suspense fallback={<Loading />}>
        <Component />
      </Suspense>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      {/* botão, não link: o roteamento usa o hash da URL e "#conteudo" trocaria a rota */}
      <button
        type="button"
        onClick={() => mainRef.current?.focus()}
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-2"
      >
        Pular para o conteúdo
      </button>
      <InsecureBanner />
      <header className="flex items-center justify-between gap-4 border-b border-slate-300 bg-white px-6 py-3">
        <span className="font-semibold text-slate-900">Painel da intranet</span>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-slate-800">
            {me.user.displayName} <span className="text-slate-600">({me.user.role.name})</span>
          </span>
          {!me.mustChangePassword ? (
            <a className="text-blue-800 underline" href="#/admin/senha">
              Trocar senha
            </a>
          ) : null}
          <Button variant="ghost" onClick={() => logout()}>
            <LogOut aria-hidden="true" className="size-4" />
            Sair
          </Button>
        </div>
      </header>
      <div className="flex flex-1">
        {!me.mustChangePassword ? (
          <nav aria-label="Menu do painel" className="w-56 shrink-0 border-r border-slate-300 bg-white p-4">
            <ul className="flex flex-col gap-1">
              {menu.map((s) => {
                const current = screen?.path === s.path;
                return (
                  <li key={s.path}>
                    <a
                      href={`#${s.path}`}
                      aria-current={current ? "page" : undefined}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(s.path);
                      }}
                      className={cn(
                        "block rounded px-3 py-2 text-slate-800 hover:bg-slate-100",
                        current && "bg-blue-50 font-semibold text-blue-900",
                      )}
                    >
                      {s.menu}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        ) : null}
        <main id="conteudo" ref={mainRef} tabIndex={-1} className="flex-1 p-8 outline-none">
          {content}
        </main>
      </div>
    </div>
  );
}
