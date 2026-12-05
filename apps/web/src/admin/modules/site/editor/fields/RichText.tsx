import type { TextDoc } from "@nexhub/shared/site/richtext";
import { astToPm, pmToAst } from "@nexhub/shared/site/richtext-convert";
import { useEffect, useRef, useState } from "react";
import { RichTextField } from "../richtext/RichTextField.tsx";
import type { FieldBaseProps } from "./types.ts";

/**
 * Texto formatado (T086 sobre o campo ProseMirror de `richtext/`, T085): o valor do documento é a
 * AST (`TextDoc`); a conversão fica em `richtext-convert.ts` (shared). O ProseMirror guarda o
 * próprio estado, então o campo só é recriado quando o valor muda **por fora** (desfazer, refazer,
 * carregar): a alteração que o próprio campo enviou não o recria (o cursor fica onde está). Uma
 * alteração recusada pelo modelo (ex.: texto acima do limite) mostra o motivo.
 */
export function RichTextInput({ label, value, onChange }: FieldBaseProps<TextDoc>) {
  const [mount, setMount] = useState(() => ({ key: 0, initial: astToPm(value), seen: value }));
  const [error, setError] = useState<string | null>(null);
  // último conteúdo aceito vindo do próprio campo (ou o valor com que ele foi montado)
  const emitted = useRef<TextDoc>(value);

  if (mount.seen !== value) {
    const own = sameDoc(value, emitted.current);
    setMount(own ? { ...mount, seen: value } : { key: mount.key + 1, initial: astToPm(value), seen: value });
    if (!own && error !== null) setError(null);
  }

  // o valor que o campo mostra passa a ser a referência (também depois de recriado por fora)
  useEffect(() => {
    emitted.current = mount.seen;
  }, [mount.seen]);

  return (
    <div className="flex flex-col gap-1">
      <RichTextField
        key={mount.key}
        label={label}
        defaultValue={mount.initial}
        onChange={(pm) => {
          const doc = pmToAst(pm);
          const r = onChange(doc);
          if (r.ok) emitted.current = doc;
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

/** Mesmo conteúdo, sem depender da ordem das chaves (o modelo devolve o objeto validado). */
function sameDoc(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object" && v !== null) {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}
