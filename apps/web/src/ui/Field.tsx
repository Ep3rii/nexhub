import { type ReactNode, useId } from "react";
import { cn } from "./cn.ts";

export interface FieldIds {
  inputId: string;
  hintId: string | undefined;
  errorId: string | undefined;
  describedBy: string | undefined;
}

export interface FieldProps {
  label: string;
  /** id do controle; gerado se ausente (FormErrors usa este id para levar o foco ao campo). */
  id?: string | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean | undefined;
  className?: string | undefined;
  children: (ids: FieldIds) => ReactNode;
}

/** Rótulo, dica e erro ligados ao controle por `aria-describedby` (WCAG 1.3.1, 3.3.1). */
export function Field({ label, id, hint, error, required, className, children }: FieldProps) {
  const auto = useId();
  const inputId = id ?? `f${auto}`;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <label htmlFor={inputId} className="text-sm font-medium text-slate-900">
        {label}
        {required && (
          <span className="text-red-700" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </label>
      {hint && (
        <p id={hintId} className="text-sm text-slate-700">
          {hint}
        </p>
      )}
      {children({ inputId, hintId, errorId, describedBy })}
      {error && (
        <p id={errorId} className="text-sm font-medium text-red-800">
          {error}
        </p>
      )}
    </div>
  );
}

export const controlClass = (invalid: boolean) =>
  cn(
    "min-h-10 w-full rounded-md border bg-white px-3 py-2 text-slate-900",
    "disabled:cursor-not-allowed disabled:bg-slate-100",
    invalid ? "border-red-700" : "border-slate-500",
  );
