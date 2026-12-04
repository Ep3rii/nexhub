import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Alert, BrandLogo, Button, PasswordField, TextField } from "../../ui/index.ts";
import { ApiError, describeError } from "../api/client.ts";
import { useSession } from "../session.tsx";

/**
 * Login do painel (T067): mensagem genérica (FR-013), contagem regressiva do bloqueio, foco no
 * primeiro campo e na mensagem de erro, anúncios para leitores de tela.
 */

function formatWait(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m} min ${String(s).padStart(2, "0")} s` : `${s} s`;
}

export function LoginPage({
  expired,
  problem,
}: {
  expired: boolean;
  /** Falha da carga inicial (rede, manutenção, IP fora das faixas permitidas). */
  problem?: { message: string; reference?: string | undefined } | undefined;
}) {
  const { login } = useSession();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; reference?: string | undefined } | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const userRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    userRef.current?.focus();
  }, []);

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

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || lockedUntil !== null) return;
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (err) {
      setPassword("");
      if (err instanceof ApiError && err.code === "locked" && err.retryAfterSeconds) {
        const until = Date.now() + err.retryAfterSeconds * 1000;
        setNow(Date.now());
        setLockedUntil(until);
        setError({ message: "Muitas tentativas sem sucesso. O acesso foi bloqueado temporariamente." });
      } else if (err instanceof ApiError && err.code === "unauthenticated") {
        setError({ message: "Usuário ou senha inválidos." });
      } else {
        setError(describeError(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-linear-135 from-brand-950 via-brand-900 to-brand-800 p-4">
      <form
        onSubmit={submit}
        aria-labelledby={titleId}
        className="flex w-full max-w-sm flex-col gap-4 rounded-lg bg-white p-8 shadow"
        noValidate
      >
        <BrandLogo className="h-10 self-start" />
        <h1 id={titleId} className="text-xl font-semibold text-brand-900">
          Entrar no painel
        </h1>
        {expired && !error ? <Alert variant="info">Sua sessão terminou. Entre novamente.</Alert> : null}
        {problem && !error ? (
          <Alert variant="error" reference={problem.reference}>
            {problem.message}
          </Alert>
        ) : null}
        {error ? (
          <div ref={errorRef} tabIndex={-1}>
            <Alert variant="error" reference={error.reference}>
              {error.message}
              {remaining > 0 ? (
                <span className="block" aria-live="off">
                  Tente novamente em {formatWait(remaining)}.
                </span>
              ) : null}
            </Alert>
          </div>
        ) : null}
        <TextField
          ref={userRef}
          label="Usuário"
          name="username"
          autoComplete="username"
          autoCapitalize="off"
          spellCheck={false}
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <PasswordField
          label="Senha"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="submit" loading={busy} disabled={lockedUntil !== null || !username || !password}>
          Entrar
        </Button>
        <p className="text-sm text-ink-700">
          Esqueceu a senha? Peça a um administrador uma senha temporária.
        </p>
      </form>
    </main>
  );
}
