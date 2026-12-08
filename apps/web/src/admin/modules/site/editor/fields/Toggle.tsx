import { useState } from "react";
import { Checkbox } from "../../../../../ui/Checkbox.tsx";
import type { FieldBaseProps } from "./types.ts";

/** Alternância (caixa de seleção, T086). Uma alteração recusada não muda a marca. */
export function ToggleInput({ label, value, onChange, hint, disabled }: FieldBaseProps<boolean>) {
  const [error, setError] = useState<string | null>(null);
  return (
    <Checkbox
      label={label}
      checked={value}
      disabled={disabled ?? false}
      {...(hint ? { hint } : {})}
      error={error ?? undefined}
      onCheckedChange={(next) => {
        const r = onChange(next);
        setError(r.ok ? null : r.message);
      }}
    />
  );
}
