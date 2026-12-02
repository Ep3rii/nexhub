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
  disabled,
  name,
  className,
}: CheckboxProps) {
  const auto = useId();
  const boxId = id ?? `c${auto}`;
  const hintId = hint ? `${boxId}-hint` : undefined;
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <RadixCheckbox.Root
        id={boxId}
        name={name}
        checked={checked}
        disabled={disabled}
        aria-describedby={hintId}
        onCheckedChange={(v) => onCheckedChange(v === true)}
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded border-2 border-slate-600 bg-white",
          "data-[state=checked]:border-blue-700 data-[state=checked]:bg-blue-700",
          "data-[state=indeterminate]:border-blue-700 data-[state=indeterminate]:bg-blue-700",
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
        <label htmlFor={boxId} className="text-sm font-medium text-slate-900">
          {label}
        </label>
        {hint && (
          <p id={hintId} className="text-sm text-slate-700">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}
