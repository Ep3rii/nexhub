import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "../../ui/index.ts";
import { describeError } from "../api/client.ts";

/** Peças comuns das telas de administração (usuários, perfis, áreas). */

export type Problem = ReturnType<typeof describeError>;

/** Título da tela com foco programático (leitor de tela anuncia a troca) e ações à direita. */
export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 ref={ref} tabIndex={-1} className="text-2xl font-semibold text-slate-900 outline-none">
        {title}
      </h1>
      {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
    </div>
  );
}

export function ProblemAlert({ problem }: { problem: Problem | null }) {
  if (!problem) return null;
  return (
    <Alert variant="error" reference={problem.reference}>
      {problem.message}
    </Alert>
  );
}

export function Loading() {
  return (
    <p role="status" className="text-slate-700">
      Carregando…
    </p>
  );
}

/**
 * Carrega dados com `load` e recarrega quando ele muda (memoize com `useCallback`). Respostas
 * fora de ordem são descartadas.
 */
export function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(true);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setBusy(true);
    try {
      const value = await load();
      if (mine !== seq.current) return;
      setData(value);
      setProblem(null);
    } catch (err) {
      if (mine === seq.current) setProblem(describeError(err));
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [load]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { data, setData, problem, busy, reload };
}

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function formatDateTime(iso: string | null): string {
  return iso ? dateTime.format(new Date(iso)) : "Nunca";
}

/** Botão com aparência de link para navegar pelo hash sem recarregar. */
export function linkClass(): string {
  return "text-blue-800 underline underline-offset-2 hover:text-blue-950";
}
