import type { Ref, SelectHTMLAttributes } from "react";
import { controlClass, Field } from "./Field.tsx";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "id"> {
  label: string;
  id?: string;
  hint?: string;
  error?: string;
  options: SelectOption[];
  /** Texto da opção vazia inicial (ex.: "Selecione…"). */
  placeholder?: string;
  ref?: Ref<HTMLSelectElement>;
}

/**
 * Seleção nativa: acessível em todos os leitores de tela e sem o `<style>` injetado pelo
 * Select do Radix, que a CSP `style-src 'self'` bloquearia.
 */
export function Select({
  label,
  id,
  hint,
  error,
  required,
  className,
  options,
  placeholder,
  ...rest
}: SelectProps) {
  return (
    <Field label={label} id={id} hint={hint} error={error} required={required} className={className}>
      {({ inputId, describedBy }) => (
        <select
          id={inputId}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={controlClass(Boolean(error))}
          {...rest}
        >
          {placeholder !== undefined && <option value="">{placeholder}</option>}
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
