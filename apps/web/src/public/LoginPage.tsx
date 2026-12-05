/**
 * Login do site público (T108; FR-037b, FR-042; research R15, R15a).
 *
 * - Busca um token pré-sessão novo (`GET /public/auth/csrf`) logo antes de cada envio e o manda
 *   em `X-CSRF-Token` (pelo cliente `api.ts`).
 * - Aviso fixo de que administradores entram pelo painel, sem depender do usuário digitado (a
 *   recusa de Administrador é igual à de senha errada, P10). Nenhum link para o painel (FR-039).
 * - Mensagem genérica para usuário ou senha inválidos; no bloqueio, a contagem regressiva.
 * - WCAG 3.3.8: `autocomplete="username"` e `autocomplete="current-password"`, colar liberado e
 *   sem teste cognitivo; "Mostrar senha" opcional.
 * - Erros num `role="alert"` que recebe o foco; campos com rótulo visível e `aria-invalid`.
 */
import { retryIn, siteMessages } from "@nexhub/shared/i18n/site-messages";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { navigate } from "../router/index.ts";
import { login as defaultLogin, type LoginResult, PublicApiError } from "./api.ts";
import { session as defaultSession, type SessionStore } from "./session.ts";

export const fieldClass =
  "min-h-10 w-full rounded-[var(--nx-radius-sm)] border border-current bg-transparent px-3 py-2 text-[var(--nx-c-text)]";
export const labelClass = "flex flex-col gap-1 font-medium";
export const submitClass =
  "inline-flex min-h-10 items-center justify-center rounded-[var(--nx-radius-sm)] bg-[var(--nx-c-primary)] px-4 py-2 font-semibold text-[var(--nx-on-primary)] disabled:opacity-60";
export const toggleClass =
  "inline-flex min-h-6 min-w-6 items-center self-start rounded-[var(--nx-radius-sm)] px-1 text-sm text-[var(--nx-c-primary)] underline underline-offset-4";

export interface LoginPageProps {
  /** Caminho (já validado pelo casco) para onde voltar depois de entrar. */
  returnTo: string;
  /** Trocáveis nos testes. */
  loginFn?: (username: string, password: string) => Promise<LoginResult>;
  sessionStore?: SessionStore;
}

export function LoginPage({
  returnTo,
  loginFn = defaultLogin,
  sessionStore = defaultSession,
}: LoginPageProps): ReactNode {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const errorRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const noticeId = useId();
  const errorId = useId();

  // contagem do bloqueio: atualiza a cada segundo e libera o formulário no fim
  useEffect(() => {
    if (lockedUntil === null) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= lockedUntil) {
        setLockedUntil(null);
        setError(null);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const remaining = lockedUntil === null ? 0 : Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  const locked = lockedUntil !== null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || locked || !username || !password) return;
    setBusy(true);
    setError(null);
    try {
      const result = await loginFn(username, password);
      sessionStore.signedIn(result);
      if (result.mustChangePassword) {
        navigate(`/trocar-senha?volta=${encodeURIComponent(returnTo)}`, { replace: true });
      } else {
        navigate(returnTo, { replace: true });
      }
    } catch (err) {
      setPassword("");
      if (err instanceof PublicApiError && err.code === "locked") {
        const seconds = err.retryAfterSeconds ?? 60;
        const t = Date.now();
        setNow(t);
        setLockedUntil(t + seconds * 1000);
        setError(siteMessages.locked);
      } else if (err instanceof PublicApiError && err.code === "unauthenticated") {
        setError(siteMessages.invalidCredentials);
      } else if (err instanceof PublicApiError && err.code === "network") {
        setError(siteMessages.offline);
      } else {
        setError(siteMessages.loadError);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-4 px-4 py-8">
      <h1 id={titleId} className="text-3xl font-semibold">
        {siteMessages.loginTitle}
      </h1>
      <p id={noticeId}>{siteMessages.adminNotice}</p>
      {error ? (
        <div
          ref={errorRef}
          id={errorId}
          tabIndex={-1}
          role="alert"
          className="flex flex-col gap-1 font-medium"
        >
          <span>{error}</span>
          {remaining > 0 ? <span aria-live="off">{retryIn(remaining)}</span> : null}
        </div>
      ) : null}
      <form
        onSubmit={submit}
        aria-labelledby={titleId}
        aria-describedby={noticeId}
        className="flex flex-col gap-4"
        noValidate
      >
        <label className={labelClass}>
          {siteMessages.username}
          <input
            className={fieldClass}
            name="username"
            autoComplete="username"
            autoCapitalize="off"
            spellCheck={false}
            required
            aria-invalid={error === siteMessages.invalidCredentials ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className={labelClass}>
          {siteMessages.password}
          <input
            className={fieldClass}
            name="password"
            type={reveal ? "text" : "password"}
            autoComplete="current-password"
            required
            aria-invalid={error === siteMessages.invalidCredentials ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={toggleClass}
          aria-pressed={reveal}
          onClick={() => setReveal((v) => !v)}
        >
          {reveal ? siteMessages.hidePassword : siteMessages.showPassword}
        </button>
        <button
          type="submit"
          className={submitClass}
          disabled={busy || locked || !username || !password}
          aria-busy={busy || undefined}
        >
          {siteMessages.login}
        </button>
        <p className="text-sm">{siteMessages.forgotPassword}</p>
      </form>
    </div>
  );
}
