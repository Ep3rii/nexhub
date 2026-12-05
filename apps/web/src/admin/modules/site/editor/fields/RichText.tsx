import type { TextDoc } from "@nexhub/shared/site/richtext";
import { useState } from "react";
import { RichTextField } from "../richtext/RichTextField.tsx";
import type { FieldBaseProps } from "./types.ts";

/**
 * Texto formatado (T086 sobre o campo ProseMirror de `richtext/`, T085): o valor do documento é a
 * AST (`TextDoc`), que o campo recebe e devolve direto. O campo guarda o próprio estado e entrega a
 * alteração ao sair dele (um passo do histórico, research R22); o valor trocado **por fora**
 * (desfazer, refazer, carregar) recria o conteúdo quando o campo está sem foco, então o cursor não
 * salta enquanto se digita. Uma alteração recusada pelo modelo (ex.: texto acima do limite) mostra
 * o motivo; um valor novo vindo de fora limpa o aviso.
 */
export function RichTextInput({ label, value, onChange, hint }: FieldBaseProps<TextDoc>) {
  const [error, setError] = useState<{ message: string; for: TextDoc } | null>(null);
  // aviso de uma alteração recusada vale só enquanto o valor do modelo for o mesmo
  const shown = error && error.for === value ? error.message : undefined;

  return (
    <RichTextField
      label={label}
      value={value}
      hint={hint}
      error={shown}
      onCommit={(doc) => {
        const r = onChange(doc);
        setError(r.ok ? null : { message: r.message, for: value });
      }}
    />
  );
}
