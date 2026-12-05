import { controlClass, Field } from "../../../../../ui/Field.tsx";
import type { FieldBaseProps } from "./types.ts";
import { useDraft } from "./useDraft.ts";

/** Texto longo com quebras de linha (T086), ex.: endereço do bloco Rodapé e contatos. */
export function TextareaInput({
  label,
  value,
  onChange,
  hint,
  disabled,
  max,
  rows = 3,
}: FieldBaseProps<string> & { max: number; rows?: number | undefined }) {
  const { draft, error, change } = useDraft(value, onChange);
  return (
    <Field label={label} hint={hint} error={error ?? undefined}>
      {({ inputId, describedBy }) => (
        <textarea
          id={inputId}
          value={draft}
          maxLength={max}
          rows={rows}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={controlClass(Boolean(error))}
          onChange={(e) => change(e.target.value)}
        />
      )}
    </Field>
  );
}
