import { LogOut, ShieldAlert, Wrench } from "lucide-react";
import { Component, lazy, type ReactNode, Suspense, useEffect, useRef } from "react";
import { navigate, resolveRoute } from "../../router/index.ts";
import { Alert, BrandLogo, Button, cn, ErrorBoundary } from "../../ui/index.ts";
import { type AdminScreen, MODULE_SCREENS, type Requirement } from "../modules/index.ts";
import { useSession } from "../session.tsx";
import { ChangePasswordPage } from "./ChangePasswordPage.tsx";
import { LoginPage } from "./LoginPage.tsx";
import { useLogout } from "./useLogout.ts";

/**
 * Casca do painel (T069): login, troca de senha obrigatória, layout com menu filtrado por
 * permissão (FR-026), saída e aviso permanente de conexão sem criptografia.
 */

const SettingsPage = lazy(() => import("../modules/settings/SettingsPage.tsx"));

function Home() {
  const { state } = useSession();
  const name = state.status === "ready" ? state.me.user.displayName : "";
  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold text-ink-900">Olá, {name}</h1>
      <p className="text-ink-700">Use o menu para administrar o Nexhub.</p>
    </section>
  );
}

function VoluntaryPasswordChange() {
  return <ChangePasswordPage mandatory={false} />;
}

/** Telas da casca + as dos módulos (T082); a ordem define o menu. */
export const SCREENS: AdminScreen[] = [
  { path: "/admin", title: "Início", menu: "Início", requires: null, Component: Home },
  ...MODULE_SCREENS,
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

/** Aviso global enquanto a API responde `503 maintenance` (ex.: durante uma restauração). */
export function MaintenanceBanner() {
  const { maintenance } = useSession();
  if (!maintenance) return null;
  return (
    <div role="status" className="flex items-center gap-2 bg-brand-100 px-4 py-2 text-sm text-brand-950">
      <Wrench aria-hidden="true" className="size-4 shrink-0" />O sistema está em manutenção (por exemplo,
      restaurando um backup). Algumas ações podem falhar: aguarde alguns instantes e tente de novo.
    </div>
  );
}

function Loading() {
  return (
    <p role="status" className="p-8 text-ink-700">
      Carregando…
    </p>
  );
}

/** Some com o trecho se ele falhar (ex.: o chunk do contador não baixou), sem aviso. */
class SilentBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Agrupa os itens seguidos do mesmo `group` (ex.: "Site") para o menu; a ordem é a de SCREENS. */
function menuSections(items: AdminScreen[]): { group: string | undefined; items: AdminScreen[] }[] {
  const sections: { group: string | undefined; items: AdminScreen[] }[] = [];
  for (const item of items) {
    const last = sections.at(-1);
    if (last && item.group && last.group === item.group) last.items.push(item);
    else sections.push({ group: item.group, items: [item] });
  }
  return sections;
}

const groupId = (group: string) => `menu-grupo-${group.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

function MenuLink({ screen, current }: { screen: AdminScreen; current: boolean }) {
  const { MenuBadge } = screen;
  return (
    <li>
      <a
        href={`#${screen.path}`}
        aria-current={current ? "page" : undefined}
        onClick={(e) => {
          e.preventDefault();
          navigate(screen.path);
        }}
        className={cn(
          "flex items-center justify-between rounded px-3 py-2 text-ink-800 hover:bg-ink-100",
          current && "bg-brand-50 font-semibold text-brand-900",
        )}
      >
        {screen.menu}
        {MenuBadge ? (
          // o contador nunca derruba o menu: falha de carga = sem contador
          <SilentBoundary>
            <Suspense fallback={null}>
              <MenuBadge />
            </Suspense>
          </SilentBoundary>
        ) : null}
      </a>
    </li>
  );
}

export function AdminShell({ path }: { path: string }) {
  const { state, can } = useSession();
  const { logout, busy: leaving } = useLogout();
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

  // Único mecanismo de foco ao trocar de tela (o leitor de tela anuncia a troca): o título (h1)
  // da tela nova assim que ele aparecer, inclusive em telas carregadas sob demanda; até lá, o
  // próprio <main>.
  const mustChange = state.status === "ready" && state.me.mustChangePassword;
  const focusKey = state.status === "ready" ? `${mustChange}:${path}` : state.status;
  useEffect(() => {
    const main = mainRef.current;
    if (!main || !focusKey.includes(":")) return;
    // a tela carregada sob demanda pode entrar no DOM ainda escondida (Suspense): só conta como
    // feito quando o foco de fato chegou ao título
    const focusTitle = () => {
      const h1 = main.querySelector("h1");
      if (!h1) return false;
      if (!h1.hasAttribute("tabindex")) h1.setAttribute("tabindex", "-1");
      h1.focus();
      return document.activeElement === h1;
    };
    if (focusTitle()) return;
    main.focus();
    const until = Date.now() + 5000;
    let frame = 0;
    const tick = () => {
      // se a pessoa já levou o foco para outro lugar, não o rouba de volta
      const active = document.activeElement;
      if (active && active !== main && active !== document.body) return;
      if (focusTitle() || Date.now() > until) return;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [focusKey]);

  if (state.status === "loading") return <Loading />;
  if (state.status === "anonymous") {
    return (
      <>
        <InsecureBanner />
        <MaintenanceBanner />
        <LoginPage expired={state.expired} problem={state.problem} />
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
        <h1 className="text-2xl font-semibold text-ink-900">Página não encontrada</h1>
        <p className="mt-2">
          <a className="text-brand-800 underline" href="#/admin">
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
      // a chave zera o aviso de falha ao trocar de tela
      <ErrorBoundary key={screen.path}>
        <Suspense fallback={<Loading />}>
          <Component params={match?.params ?? {}} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-ink-50">
      {/* botão, não link: o roteamento usa o hash da URL e "#conteudo" trocaria a rota */}
      <button
        type="button"
        onClick={() => mainRef.current?.focus()}
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-2"
      >
        Pular para o conteúdo
      </button>
      <InsecureBanner />
      <MaintenanceBanner />
      <header className="flex items-center justify-between gap-4 border-b border-ink-300 bg-white px-6 py-3">
        <span className="flex items-center gap-3">
          <BrandLogo className="h-7" />
          <span className="border-l border-ink-300 pl-3 font-semibold text-brand-900">Painel</span>
        </span>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-ink-800">
            {me.user.displayName} <span className="text-ink-600">({me.user.role.name})</span>
          </span>
          {!me.mustChangePassword ? (
            <a className="text-brand-800 underline" href="#/admin/senha">
              Trocar senha
            </a>
          ) : null}
          <Button variant="ghost" loading={leaving} onClick={() => logout()}>
            <LogOut aria-hidden="true" className="size-4" />
            Sair
          </Button>
        </div>
      </header>
      <div className="flex flex-1">
        {!me.mustChangePassword ? (
          <nav aria-label="Menu do painel" className="w-56 shrink-0 border-r border-ink-300 bg-white p-4">
            <ul className="flex flex-col gap-1">
              {menuSections(menu).map((section) =>
                section.group ? (
                  <li key={`grupo:${section.group}`} className="mt-2 flex flex-col gap-1">
                    <span
                      id={groupId(section.group)}
                      className="px-3 pt-1 text-xs font-semibold uppercase tracking-wide text-ink-600"
                    >
                      {section.group}
                    </span>
                    <ul aria-labelledby={groupId(section.group)} className="flex flex-col gap-1">
                      {section.items.map((s) => (
                        <MenuLink key={s.path} screen={s} current={screen?.path === s.path} />
                      ))}
                    </ul>
                  </li>
                ) : (
                  section.items.map((s) => (
                    <MenuLink key={s.path} screen={s} current={screen?.path === s.path} />
                  ))
                ),
              )}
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
