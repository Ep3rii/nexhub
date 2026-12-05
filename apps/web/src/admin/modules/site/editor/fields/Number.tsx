import { formatNumber } from "@nexhub/shared/i18n/format";
import { controlClass, Field } from "../../../../../ui/Field.tsx";
import { FIELD_OK, type FieldBaseProps } from "./types.ts";
import { useDraft } from "./useDraft.ts";

/**
 * Número inteiro entre `min` e `max` (T086). Enquanto o texto não é um inteiro no intervalo, ele
 * fica só no campo, com a mensagem; nada vai ao modelo.
 */
export function NumberInput({
  label,
  value,
  onChange,
  hint,
  disabled,
  min,
  max,
}: FieldBaseProps<number> & { min: number; max: number }) {
  const { draft, error, change } = useDraft(String(value), (text) => {
    const n = Number(text);
    if (text.trim() === "" || !Number.isInteger(n) || n < min || n > max)
      return { ok: false, message: `Use um número de ${formatNumber(min)} a ${formatNumber(max)}.` };
    return n === value ? FIELD_OK : onChange(n);
  });
  return (
    <Field label={label} hint={hint} error={error ?? undefined}>
      {({ inputId, describedBy }) => (
        <input
          id={inputId}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={draft}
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
