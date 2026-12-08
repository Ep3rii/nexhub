import { useState } from "react";
import { controlClass, Field } from "../../../../../ui/Field.tsx";
import type { FieldBaseProps, SelectChoice } from "./types.ts";

/**
 * Seleção nativa (`<select>`, T086): leve, acessível e sem portal, cabe no painel lateral. Uma
 * escolha recusada pelo modelo não muda o valor e mostra o motivo.
 */
export function SelectInput({
  label,
  value,
  onChange,
  hint,
  disabled,
  options,
}: FieldBaseProps<string> & { options: readonly SelectChoice[] }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <Field label={label} hint={hint} error={error ?? undefined}>
      {({ inputId, describedBy }) => (
        <select
          id={inputId}
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={controlClass(Boolean(error))}
          onChange={(e) => {
            const r = onChange(e.target.value);
            setError(r.ok ? null : r.message);
          }}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
