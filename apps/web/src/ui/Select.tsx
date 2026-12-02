import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { Select as RadixSelect } from "radix-ui";
import type { Ref } from "react";
import { cspNonce } from "../csp.ts";
import { cn } from "./cn.ts";
import { controlClass, Field } from "./Field.tsx";

export interface SelectOption {
  /** Não pode ser vazio (regra da Radix); "sem seleção" é `value` indefinido + `placeholder`. */
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  label: string;
  options: SelectOption[];
  value?: string | undefined;
  defaultValue?: string | undefined;
  onValueChange?: (value: string) => void;
  /** Texto mostrado sem seleção (ex.: "Selecione…"). */
  placeholder?: string;
  id?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  /** Com `name`, a Radix inclui um `<select>` oculto para o envio do formulário. */
  name?: string;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Seleção sobre a Radix (combobox acessível com busca por digitação e lista estilizada). O
 * `<style>` interno da lista recebe o nonce da CSP (`Select.Viewport nonce`).
 */
export function Select({
  label,
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  id,
  hint,
  error,
  required,
  disabled,
  name,
  className,
  ref,
}: SelectProps) {
  return (
    <Field label={label} id={id} hint={hint} error={error} required={required} className={className}>
      {({ inputId, describedBy }) => (
        <RadixSelect.Root
          {...(value !== undefined ? { value } : {})}
          {...(defaultValue !== undefined ? { defaultValue } : {})}
          {...(onValueChange ? { onValueChange } : {})}
          {...(name ? { name } : {})}
          required={required}
          disabled={disabled}
        >
          <RadixSelect.Trigger
            ref={ref}
            id={inputId}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            aria-required={required || undefined}
            className={cn(
              controlClass(Boolean(error)),
              "flex items-center justify-between gap-2 text-left data-[placeholder]:text-slate-600",
            )}
          >
            <RadixSelect.Value placeholder={placeholder ?? "Selecione…"} />
            <RadixSelect.Icon>
              <ChevronDown aria-hidden="true" className="size-4 text-slate-700" />
            </RadixSelect.Icon>
          </RadixSelect.Trigger>
          <RadixSelect.Portal>
            <RadixSelect.Content
              position="popper"
              sideOffset={4}
              className="z-50 max-h-[min(20rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-slate-300 bg-white text-slate-900 shadow-lg"
            >
              <RadixSelect.ScrollUpButton className="flex h-6 items-center justify-center">
                <ChevronUp aria-hidden="true" className="size-4" />
              </RadixSelect.ScrollUpButton>
              <RadixSelect.Viewport className="p-1" nonce={cspNonce()}>
                {options.map((o) => (
                  <RadixSelect.Item
                    key={o.value}
                    value={o.value}
                    disabled={o.disabled}
                    className={cn(
                      "relative flex min-h-9 cursor-default items-center rounded px-8 py-1.5 outline-none select-none",
                      "data-[highlighted]:bg-blue-700 data-[highlighted]:text-white",
                      "data-[disabled]:text-slate-500",
                    )}
                  >
                    <RadixSelect.ItemIndicator className="absolute left-2 inline-flex items-center">
                      <Check aria-hidden="true" className="size-4" />
                    </RadixSelect.ItemIndicator>
                    <RadixSelect.ItemText>{o.label}</RadixSelect.ItemText>
                  </RadixSelect.Item>
                ))}
              </RadixSelect.Viewport>
              <RadixSelect.ScrollDownButton className="flex h-6 items-center justify-center">
                <ChevronDown aria-hidden="true" className="size-4" />
              </RadixSelect.ScrollDownButton>
            </RadixSelect.Content>
          </RadixSelect.Portal>
        </RadixSelect.Root>
      )}
    </Field>
  );
}
