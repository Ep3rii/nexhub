import type { InputHTMLAttributes, Ref } from "react";
import { controlClass, Field } from "./Field.tsx";

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  id?: string;
  hint?: string;
  error?: string;
  ref?: Ref<HTMLInputElement>;
}

export function TextField({ label, id, hint, error, required, className, type, ...rest }: TextFieldProps) {
  return (
    <Field label={label} id={id} hint={hint} error={error} required={required} className={className}>
      {({ inputId, describedBy }) => (
        <input
          id={inputId}
          type={type ?? "text"}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={controlClass(Boolean(error))}
          {...rest}
        />
      )}
    </Field>
  );
}
