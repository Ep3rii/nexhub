/**
 * Troca obrigatória de senha pelo site (T108; FR-037b, FR-042).
 *
 * Só a troca obrigatória (sessão `site` com `mustChangePassword`); a troca voluntária fica no
 * painel, sob as faixas de IP. O indicador da política mostra "n de m caracteres" enquanto a nova
 * senha é digitada; a regra que vale é a do servidor (`400 validation/password_policy`, cuja
 * mensagem é exibida porque depende do valor configurado). `autocomplete` certo em cada campo e
 * colar liberado (WCAG 3.3.8).
 */
import { passwordLength, retryIn, siteMessages } from "@nexhub/shared/i18n/site-messages";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { navigate } from "../router/index.ts";
import { changePassword as defaultChange, PublicApiError } from "./api.ts";
import { fieldClass, labelClass, submitClass } from "./LoginPage.tsx";
import { session as defaultSession, type SessionStore } from "./session.ts";

/**
 * Tamanho mínimo exibido no indicador. É o padrão da política da 001 (`minPasswordLength`); a
 * resposta de `/public/auth/session` não traz a política, e o servidor é quem decide.
 */
export const MIN_PASSWORD_LENGTH = 12;

export interface ChangePasswordPageProps {
  /** Token CSRF da sessão. */
  csrfToken: string;
  /** Caminho (já validado pelo casco) para onde voltar depois da troca. */
  returnTo: string;
  minLength?: number;
  /** Trocáveis nos testes. */
  changeFn?: (csrfToken: string, currentPassword: string, newPassword: string) => Promise<void>;
  sessionStore?: SessionStore;
}

type Problem = { field: "current" | "confirm" | null; message: string };

export function ChangePasswordPage({
  csrfToken,
  returnTo,
  minLength = MIN_PASSWORD_LENGTH,
  changeFn = defaultChange,
  sessionStore = defaultSession,
}: ChangePasswordPageProps): ReactNode {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const problemRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const noticeId = useId();
  const policyId = useId();
  const problemId = useId();

  useEffect(() => {
    if (lockedUntil === null) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= lockedUntil) {
        setLockedUntil(null);
        setProblem(null);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  useEffect(() => {
    if (problem) problemRef.current?.focus();
  }, [problem]);

  const remaining = lockedUntil === null ? 0 : Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  const lengthOk = next.length >= minLength;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || lockedUntil !== null) return;
    if (!current) {
      setProblem({ field: "current", message: siteMessages.currentPasswordRequired });
      return;
    }
    if (next !== confirm) {
      setProblem({ field: "confirm", message: siteMessages.passwordMismatch });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await changeFn(csrfToken, current, next);
      sessionStore.changed();
      navigate(returnTo, { replace: true });
    } catch (err) {
      setCurrent("");
      if (err instanceof PublicApiError && err.code === "locked") {
        const t = Date.now();
        setNow(t);
        setLockedUntil(t + (err.retryAfterSeconds ?? 60) * 1000);
        setProblem({ field: null, message: siteMessages.locked });
      } else if (err instanceof PublicApiError && err.code === "unauthenticated") {
        // a sessão terminou (a senha atual errada é `400`, não `401`): volta ao login
        sessionStore.expire();
        navigate(`/entrar?volta=${encodeURIComponent(returnTo)}`, { replace: true });
      } else if (err instanceof PublicApiError && err.code === "validation") {
        // senha atual incorreta ou política recusada: a mensagem do servidor traz o motivo e o
        // valor exigido (configurável), que não cabem numa mensagem fixa
        setProblem({ field: null, message: err.serverMessage ?? siteMessages.loadError });
      } else if (err instanceof PublicApiError && err.code === "network") {
        setProblem({ field: null, message: siteMessages.offline });
      } else {
        setProblem({ field: null, message: siteMessages.loadError });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-4 px-4 py-8">
      <h1 id={titleId} className="text-3xl font-semibold">
        {siteMessages.changePasswordTitle}
      </h1>
      <p id={noticeId}>{siteMessages.changePasswordNotice}</p>
      {problem ? (
        <div
          ref={problemRef}
          id={problemId}
          tabIndex={-1}
          role="alert"
          className="flex flex-col gap-1 font-medium"
        >
          <span>{problem.message}</span>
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
          {siteMessages.currentPassword}
          <input
            className={fieldClass}
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            required
            aria-invalid={problem?.field === "current" ? true : undefined}
            aria-describedby={problem?.field === "current" ? problemId : undefined}
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </label>
        <label className={labelClass}>
          {siteMessages.newPassword}
          <input
            className={fieldClass}
            name="newPassword"
            type="password"
            autoComplete="new-password"
            required
            aria-describedby={policyId}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </label>
        <p id={policyId} className="text-sm" aria-live="polite">
          {lengthOk ? siteMessages.passwordLengthOk : passwordLength(next.length, minLength)}
        </p>
        <label className={labelClass}>
          {siteMessages.confirmPassword}
          <input
            className={fieldClass}
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={problem?.field === "confirm" ? true : undefined}
            aria-describedby={problem?.field === "confirm" ? problemId : undefined}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className={submitClass}
          // o tamanho mínimo exibido é o padrão; o configurado (10 a 64) só o servidor conhece, então
          // o envio não é travado por ele: a recusa do servidor traz a regra que vale
          disabled={busy || lockedUntil !== null || !next || !confirm}
          aria-busy={busy || undefined}
        >
          {siteMessages.savePassword}
        </button>
      </form>
    </div>
  );
}
