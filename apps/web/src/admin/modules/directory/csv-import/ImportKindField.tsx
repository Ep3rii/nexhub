import { DIRECTORY_CSV_KINDS, type DirectoryCsvKind } from "@nexhub/shared/schemas/directory-csv";
import type { ReactElement } from "react";
import { CSV_KIND_LABELS } from "./import-labels.ts";

interface ImportKindFieldProps {
  kind: DirectoryCsvKind;
  disabled: boolean;
  onChoose: (kind: DirectoryCsvKind) => void;
}

export function ImportKindField({ kind, disabled, onChoose }: ImportKindFieldProps): ReactElement {
  return (
    <fieldset disabled={disabled} className="flex flex-wrap gap-x-6">
      <legend className="text-sm font-medium text-ink-900">O que importar</legend>
      {DIRECTORY_CSV_KINDS.map((option) => (
        <label key={option} className="flex min-h-10 items-center gap-2">
          <input
            type="radio"
            name="tipo-da-planilha"
            value={option}
            checked={option === kind}
            onChange={() => onChoose(option)}
            className="size-4"
          />
          {CSV_KIND_LABELS[option]}
        </label>
      ))}
    </fieldset>
  );
}
