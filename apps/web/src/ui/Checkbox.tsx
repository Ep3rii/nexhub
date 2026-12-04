import { Check, Minus } from "lucide-react";
import { Checkbox as RadixCheckbox } from "radix-ui";
import { useId } from "react";
import { cn } from "./cn.ts";

export interface CheckboxProps {
  label: string;
  checked: boolean | "indeterminate";
  onCheckedChange: (checked: boolean) => void;
  id?: string;
  hint?: string;
  /** Mensagem de erro ligada à caixa por `aria-describedby`. */
  error?: string | undefined;
  disabled?: boolean;
  name?: string;
  className?: string;
}

export function Checkbox({
  label,
  checked,
  onCheckedChange,
  id,
  hint,
  error,
  disabled,
  name,
  className,
}: CheckboxProps) {
  const auto = useId();
  const boxId = id ?? `c${auto}`;
  const hintId = hint ? `${boxId}-hint` : undefined;
  const errorId = error ? `${boxId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <RadixCheckbox.Root
        id={boxId}
        name={name}
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        onCheckedChange={(v) => onCheckedChange(v === true)}
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded border-2 bg-white",
          error ? "border-red-700" : "border-ink-600",
          "data-[state=checked]:border-brand-700 data-[state=checked]:bg-brand-700",
          "data-[state=indeterminate]:border-brand-700 data-[state=indeterminate]:bg-brand-700",
          "disabled:cursor-not-allowed disabled:opacity-60",
        )}
      >
        <RadixCheckbox.Indicator className="text-white">
          {checked === "indeterminate" ? (
            <Minus aria-hidden="true" className="size-4" />
          ) : (
            <Check aria-hidden="true" className="size-4" />
          )}
        </RadixCheckbox.Indicator>
      </RadixCheckbox.Root>
      <div className="flex flex-col">
        <label htmlFor={boxId} className="text-sm font-medium text-ink-900">
          {label}
        </label>
        {hint && (
          <p id={hintId} className="text-sm text-ink-700">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} className="text-sm font-medium text-red-800">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
