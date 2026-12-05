import type { TextDoc } from "@nexhub/shared/site/richtext";
import { astToPm, pmToAst } from "@nexhub/shared/site/richtext-convert";
import { useState } from "react";
import { RichTextField } from "../richtext/RichTextField.tsx";
import type { FieldBaseProps } from "./types.ts";

/**
 * Texto formatado (T086 sobre o campo ProseMirror de `richtext/`, T085): o valor do documento é a
 * AST (`TextDoc`); a conversão fica em `richtext-convert.ts` (shared). O campo é montado uma vez
 * por bloco (o editor o recria pela `key` do nó); uma alteração recusada pelo modelo (ex.: texto
 * acima do limite) mostra o motivo.
 */
export function RichTextInput({ label, value, onChange }: FieldBaseProps<TextDoc>) {
  const [frozen] = useState(() => astToPm(value));
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <RichTextField
        label={label}
        defaultValue={frozen}
        onChange={(pm) => {
          const r = onChange(pmToAst(pm));
          setError(r.ok ? null : r.message);
        }}
      />
      {error && (
        <p role="alert" className="text-sm font-medium text-red-800">
          {error}
        </p>
      )}
    </div>
  );
}
