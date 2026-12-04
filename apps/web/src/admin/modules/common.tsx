import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "../../ui/index.ts";
import { ApiError, describeError } from "../api/client.ts";

/** Peças comuns das telas de administração (usuários, perfis, áreas). */

export type Problem = ReturnType<typeof describeError>;

/**
 * Título da tela e ações à direita. O foco ao trocar de tela é da casca do painel (AdminApp), que
 * leva o foco para o primeiro h1 do conteúdo.
 */
export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 tabIndex={-1} className="text-2xl font-semibold text-ink-900 outline-none">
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
    <p role="status" className="text-ink-700">
      Carregando…
    </p>
  );
}

/**
 * Carrega dados com `load` e recarrega quando ele muda (memoize com `useCallback`). Respostas
 * fora de ordem são descartadas.
 */
/**
 * Envio de formulário (T114): ocupado, erros por campo e problema geral num lugar só. `run(fn)`
 * devolve o resultado, ou `undefined` se falhou; edição concorrente (`version_mismatch`) mostra a
 * mensagem padrão e chama `onConflict` (ex.: recarregar os dados). Erros por campo vindos da API
 * guardam o código de referência em `reference`, para o resumo de erros (`FormErrors`) mostrar.
 * Com `conflictProblem: false` o conflito não vira `problem`: a tela mostra o próprio aviso (ex.:
 * guardado no componente pai, para sobreviver à remontagem por `key` depois de recarregar).
 */
export function useSubmit(opts: { onConflict?: () => void; conflictProblem?: boolean } = {}) {
  const [state, setState] = useState<{ fields: Record<string, string> | undefined; reference?: string }>({
    fields: undefined,
  });
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const onConflict = useRef(opts.onConflict);
  onConflict.current = opts.onConflict;
  const conflictProblem = useRef(opts.conflictProblem ?? true);
  conflictProblem.current = opts.conflictProblem ?? true;

  /** Erros por campo da validação local (sem código de referência). */
  const setFields = useCallback((fields: Record<string, string> | undefined) => setState({ fields }), []);

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setState({ fields: undefined });
    setProblem(null);
    try {
      return await fn();
    } catch (err) {
      const conflict = err instanceof ApiError && err.reason === "version_mismatch";
      if (err instanceof ApiError && err.fields) {
        setState({ fields: err.fields, ...(err.ref ? { reference: err.ref } : {}) });
      } else if (!conflict || conflictProblem.current) setProblem(describeError(err));
      if (conflict) onConflict.current?.();
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    fields: state.fields,
    reference: state.reference,
    setFields,
    problem,
    setProblem,
    busy,
    run,
  };
}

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

/** Datas no formato brasileiro, compartilhado com o servidor (T111). */
export { formatDateTime } from "@nexhub/shared";

/** Botão com aparência de link para navegar pelo hash sem recarregar. */
export function linkClass(): string {
  return "text-brand-800 underline underline-offset-2 hover:text-brand-950";
}
