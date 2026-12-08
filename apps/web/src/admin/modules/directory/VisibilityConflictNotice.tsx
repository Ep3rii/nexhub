import type { ReactElement } from "react";
import { Alert } from "../../../ui/index.ts";
import {
  type ForeignChange,
  KIND_LABELS,
  type UnsavedChoices,
  VISIBILITY_LABELS,
} from "./visibility-choices.ts";

function describeChange({ row, previous }: ForeignChange, choices: UnsavedChoices): string {
  const change = `${KIND_LABELS[row.entity]}, ${row.label}: de ${VISIBILITY_LABELS[previous]} para ${VISIBILITY_LABELS[row.visibility]}.`;
  const mine = choices[row.id];
  if (!mine) return change;
  return `${change} Você escolheu ${VISIBILITY_LABELS[mine]}; salvar troca a escolha da outra pessoa.`;
}

/** Aviso do `409 version_mismatch` (T135): o que a outra pessoa mudou e o que acontece ao salvar. */
export function VisibilityConflictNotice({
  changes,
  choices,
}: {
  changes: ForeignChange[];
  choices: UnsavedChoices;
}): ReactElement {
  return (
    <Alert variant="warning">
      <p>
        Nada foi salvo: outra pessoa alterou a visibilidade dos campos enquanto você editava. Suas escolhas
        continuam na tela, e o resto foi atualizado. Confira e salve de novo.
      </p>
      {changes.length > 0 ? (
        <>
          <p className="mt-2">O que a outra pessoa mudou:</p>
          <ul className="list-disc pl-5">
            {changes.map((change) => (
              <li key={change.row.id}>{describeChange(change, choices)}</li>
            ))}
          </ul>
        </>
      ) : null}
    </Alert>
  );
}
