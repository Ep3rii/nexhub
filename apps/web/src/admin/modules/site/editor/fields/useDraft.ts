import { useRef, useState } from "react";
import type { FieldResult } from "./types.ts";

/**
 * Rascunho local de um campo digitado (T086). Enquanto o texto não é aceito pelo modelo (ex.:
 * endereço da web pela metade, telefone com poucos dígitos), ele fica só no campo, com a
 * mensagem; quando o valor do modelo muda por fora (desfazer, outro bloco selecionado), o
 * rascunho volta a acompanhar o modelo.
 */
export function useDraft<T>(value: T, commit: (draft: T) => FieldResult) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const seen = useRef(value);
  if (!Object.is(seen.current, value)) {
    // valor novo vindo do modelo: o rascunho passa a ser ele
    seen.current = value;
    if (!Object.is(draft, value)) setDraft(value);
    if (error !== null) setError(null);
  }
  const change = (next: T) => {
    setDraft(next);
    const r = commit(next);
    setError(r.ok ? null : r.message);
    return r;
  };
  return { draft, error, change };
}
