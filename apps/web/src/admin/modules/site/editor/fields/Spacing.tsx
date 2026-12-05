import { SPACES, type Space } from "@nexhub/shared/site/style/tokens";
import { SelectInput } from "./Select.tsx";
import type { FieldBaseProps, SelectChoice } from "./types.ts";

/** Nomes pt-BR da escala de espaçamento do tema (contracts/blocks.md, `Space`). */
export const SPACE_LABELS: Record<Space, string> = {
  "0": "Nenhum",
  "1": "Mínimo",
  "2": "Muito pequeno",
  "3": "Pequeno",
  "4": "Médio",
  "6": "Grande",
  "8": "Muito grande",
  "12": "Máximo",
};

const DEFAULT = "";

/**
 * Espaçamento da escala do tema (T086): só os valores de `Space`, nunca medidas livres. Com
 * `allowDefault`, a primeira opção ("Padrão") grava a ausência do valor.
 */
export function SpacingInput({
  label,
  value,
  onChange,
  hint,
  disabled,
  allowDefault = false,
}: FieldBaseProps<Space | undefined> & { allowDefault?: boolean }) {
  const options: SelectChoice[] = [
    ...(allowDefault ? [{ value: DEFAULT, label: "Padrão" }] : []),
    ...SPACES.map((s) => ({ value: s, label: SPACE_LABELS[s] })),
  ];
  return (
    <SelectInput
      label={label}
      hint={hint}
      disabled={disabled}
      options={options}
      value={value ?? DEFAULT}
      onChange={(v) => onChange(v === DEFAULT ? undefined : (v as Space))}
    />
  );
}
