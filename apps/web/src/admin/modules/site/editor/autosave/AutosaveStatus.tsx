import { Alert } from "../../../../../ui/Alert.tsx";
import { Button } from "../../../../../ui/Button.tsx";
import { AUTOSAVE_TEXT as T } from "./messages.ts";
import type { Autosave } from "./useAutosave.ts";

/**
 * Indicador e avisos do salvamento automático (FR-017a, research R25): "Salvo às 14:32",
 * "Salvando…" ou "Alterações não salvas"; conflito com "Recarregar"; contraste com "Ir para o
 * primeiro"; cota do navegador esgotada; e a oferta "Recuperar alterações não salvas".
 */

/** Texto do indicador para o estado atual. */
export function autosaveLabel(autosave: Pick<Autosave<unknown>, "status" | "savedAt">): string {
  if (autosave.status === "saving") return T.saving;
  if (autosave.status === "unsaved") return T.unsaved;
  return autosave.savedAt === null ? T.saved : T.savedAt(autosave.savedAt);
}

export function AutosaveIndicator({ autosave }: { autosave: Autosave<unknown> }) {
  return (
    <p role="status" aria-live="polite" className="text-sm text-ink-700" data-autosave={autosave.status}>
      {autosaveLabel(autosave)}
    </p>
  );
}

export interface AutosaveNoticesProps {
  autosave: Autosave<unknown>;
  /** "Recarregar" depois de um conflito (padrão: recarrega a aba; a cópia local fica guardada). */
  onReload?: () => void;
  /** Leva ao bloco com contraste insuficiente ou recusado pelo servidor (caminho do nó). */
  onGoTo?: (path: string) => void;
  /** Texto do conflito (padrão: o da página). */
  conflictText?: string;
}

export function AutosaveNotices({ autosave, onReload, onGoTo, conflictText }: AutosaveNoticesProps) {
  const { problem, localCopyFailed } = autosave;
  const refused = problem?.kind === "error" ? problem.block : undefined;
  const first = problem?.kind === "contrast" ? problem.paths[0] : undefined;
  return (
    <>
      {problem?.kind === "conflict" && (
        <Alert variant="warning">
          <p>{conflictText ?? T.conflict}</p>
          <Button variant="secondary" className="mt-2" onClick={onReload ?? (() => window.location.reload())}>
            {T.reload}
          </Button>
        </Alert>
      )}
      {problem?.kind === "contrast" && (
        <Alert variant="warning">
          <p>{T.contrast(problem.count)}</p>
          {onGoTo && first !== undefined && (
            <Button variant="secondary" className="mt-2" onClick={() => onGoTo(first)}>
              {T.goToFirst}
            </Button>
          )}
        </Alert>
      )}
      {problem?.kind === "confirm" && <Alert variant="warning">{T.confirmRecovered}</Alert>}
      {problem?.kind === "error" && (
        <Alert variant="error" reference={problem.reference}>
          <p>{T.error(problem.message)}</p>
          {problem.retry && <p>{T.errorRetry}</p>}
          {refused?.message && <p>{refused.message}</p>}
          {onGoTo && refused && (
            <Button variant="secondary" className="mt-2" onClick={() => onGoTo(refused.path)}>
              {T.goToBlock}
            </Button>
          )}
        </Alert>
      )}
      {localCopyFailed && <Alert variant="warning">{T.quota}</Alert>}
    </>
  );
}

export interface RecoveryPromptProps<C> {
  autosave: Autosave<C>;
  /** Aplica o conteúdo recuperado no editor (como uma edição: fica "Alterações não salvas"). */
  onRecover: (content: C) => void;
}

/** "Recuperar alterações não salvas" ao reabrir o documento com uma cópia local mais nova. */
export function RecoveryPrompt<C>({ autosave, onRecover }: RecoveryPromptProps<C>) {
  const { recovery } = autosave;
  if (!recovery) return null;
  return (
    <section aria-labelledby="autosave-recovery-title">
      <Alert variant="info">
        <h2 id="autosave-recovery-title" className="font-semibold">
          {T.recoveryTitle}
        </h2>
        <p>{T.recoveryBody(recovery.savedAt)}</p>
        {recovery.overwrites && <p>{T.recoveryOverwrite}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            onClick={() => {
              const content = autosave.recover();
              if (content !== null) onRecover(content);
            }}
          >
            {T.recover}
          </Button>
          <Button variant="secondary" onClick={autosave.discardRecovery}>
            {T.discard}
          </Button>
        </div>
      </Alert>
    </section>
  );
}
