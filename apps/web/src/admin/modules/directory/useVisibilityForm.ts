import {
  type DirectoryVisibility,
  type DirectoryVisibilitySettings,
  directoryVisibilitySettingsSchema,
} from "@nexhub/shared/schemas/directory-visibility";
import { useState } from "react";
import { useToast } from "../../../ui/index.ts";
import { describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { type Problem, useSubmit } from "../common.tsx";
import {
  changedItems,
  type ForeignChange,
  foreignChanges,
  keepUnsaved,
  type UnsavedChoices,
  type VisibilityRow,
  visibilityRows,
} from "./visibility-choices.ts";

export const VISIBILITY_PATH = "/directory/visibility";

export interface VisibilityForm {
  rows: VisibilityRow[];
  choices: UnsavedChoices;
  /** O que outra pessoa mudou, depois de um conflito de versão; `null` = sem conflito. */
  conflict: ForeignChange[] | null;
  busy: boolean;
  problem: Problem | null;
  fields: Record<string, string> | undefined;
  reference: string | undefined;
  choose: (row: VisibilityRow, visibility: DirectoryVisibility) => void;
  discard: () => void;
  save: () => Promise<void>;
}

/**
 * Escolhas de visibilidade (T135). Num conflito de versão nada é gravado: as linhas são lidas de
 * novo, as escolhas da pessoa continuam, e ela decide se salva por cima do que a outra mudou.
 */
export function useVisibilityForm(initial: DirectoryVisibilitySettings): VisibilityForm {
  const { api } = useSession();
  const toast = useToast();
  const [rows, setRows] = useState<VisibilityRow[]>(() => visibilityRows(initial));
  const [choices, setChoices] = useState<UnsavedChoices>({});
  const [conflict, setConflict] = useState<ForeignChange[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const submitState = useSubmit({ conflictProblem: false, onConflict: () => void refreshAfterConflict() });
  const { run, setFields, setProblem, problem, fields, reference } = submitState;
  const busy = submitState.busy || refreshing;

  function showStored(settings: DirectoryVisibilitySettings): VisibilityRow[] {
    const latest = visibilityRows(settings);
    setRows(latest);
    setChoices(keepUnsaved(latest, choices));
    return latest;
  }

  async function refreshAfterConflict(): Promise<void> {
    setRefreshing(true);
    try {
      const latest = showStored(await api.get(VISIBILITY_PATH, directoryVisibilitySettingsSchema));
      setConflict(foreignChanges(rows, latest));
    } catch (err) {
      setProblem({
        message:
          "Nada foi salvo: outra pessoa alterou a visibilidade dos campos, e não foi possível atualizar a tela. Suas escolhas continuam aqui. Tente salvar de novo.",
        reference: describeError(err).reference,
      });
    } finally {
      setRefreshing(false);
    }
  }

  function choose(row: VisibilityRow, visibility: DirectoryVisibility): void {
    setChoices(keepUnsaved(rows, { ...choices, [row.id]: visibility }));
  }

  function discard(): void {
    setChoices({});
    setConflict(null);
    setProblem(null);
    setFields(undefined);
  }

  async function save(): Promise<void> {
    if (busy) return;
    const items = changedItems(rows, choices);
    if (items.length === 0) {
      discard();
      toast({ title: "Nenhuma alteração para salvar" });
      return;
    }
    setConflict(null); // o aviso de um conflito novo é anunciado de novo
    const saved = await run(() => api.put(VISIBILITY_PATH, { items }, directoryVisibilitySettingsSchema));
    if (!saved) return;
    showStored(saved);
    toast({ title: "Visibilidade salva", variant: "success" });
  }

  return { rows, choices, conflict, busy, problem, fields, reference, choose, discard, save };
}
