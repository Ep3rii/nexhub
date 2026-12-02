import { Eye, EyeOff } from "lucide-react";
import { type InputHTMLAttributes, type Ref, useState } from "react";
import { cn } from "./cn.ts";
import { controlClass, Field } from "./Field.tsx";

export interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "type"> {
  label: string;
  id?: string;
  hint?: string;
  error?: string;
  /** `current-password` (login) ou `new-password` (troca/criação). */
  autoComplete?: "current-password" | "new-password";
  ref?: Ref<HTMLInputElement>;
}

/** Campo de senha com botão para mostrar/ocultar (WCAG 3.3.8 — não impede colar). */
export function PasswordField({
  label,
  id,
  hint,
  error,
  required,
  className,
  autoComplete = "current-password",
  ...rest
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <Field label={label} id={id} hint={hint} error={error} required={required} className={className}>
      {({ inputId, describedBy }) => (
        <div className="relative">
          <input
            id={inputId}
            type={visible ? "text" : "password"}
            required={required}
            autoComplete={autoComplete}
            spellCheck={false}
            autoCapitalize="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn(controlClass(Boolean(error)), "pr-12")}
            {...rest}
          />
          <button
            type="button"
            className="absolute inset-y-0 right-0 flex min-w-10 items-center justify-center rounded-r-md text-slate-700 hover:text-slate-900"
            aria-label={visible ? "Ocultar senha" : "Mostrar senha"}
            aria-pressed={visible}
            aria-controls={inputId}
            onClick={() => setVisible((v) => !v)}
          >
            {visible ? (
              <EyeOff aria-hidden="true" className="size-5" />
            ) : (
              <Eye aria-hidden="true" className="size-5" />
            )}
          </button>
        </div>
      )}
    </Field>
  );
}
