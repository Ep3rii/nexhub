import { useEffect, useRef } from "react";

export interface FormErrorsProps {
  /** Mensagens por campo (`fields` do erro da API). */
  errors: Record<string, string> | undefined;
  /** Rótulo legível de cada campo; campos sem rótulo usam a chave. */
  labels?: Record<string, string>;
  /** id do controle de cada campo, para o link levar o foco até ele; padrão = a própria chave. */
  fieldIds?: Record<string, string>;
  title?: string;
  /** Código de referência da resposta da API (FR-052), mostrado junto do resumo. */
  reference?: string | undefined;
}

/**
 * Resumo de erros do formulário (WCAG 3.3.1): recebe o foco ao aparecer e lista links que levam
 * a cada campo com problema.
 */
export function FormErrors({
  errors,
  labels = {},
  fieldIds = {},
  title = "Corrija os campos abaixo:",
  reference,
}: FormErrorsProps) {
  const ref = useRef<HTMLDivElement>(null);
  const entries = Object.entries(errors ?? {});
  const signature = entries.map(([k, v]) => `${k}:${v}`).join("|");

  useEffect(() => {
    if (signature) ref.current?.focus();
  }, [signature]);

  if (entries.length === 0) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="rounded-md border border-red-300 bg-red-50 p-4 text-red-950"
    >
      <p className="font-semibold">{title}</p>
      <ul className="mt-2 list-disc pl-5">
        {entries.map(([field, message]) => {
          const target = fieldIds[field] ?? field;
          return (
            <li key={field}>
              <a
                href={`#${target}`}
                className="underline"
                onClick={(e) => {
                  // o hash é do roteador; só move o foco, sem navegar
                  e.preventDefault();
                  document.getElementById(target)?.focus();
                }}
              >
                {labels[field] ?? field}: {message}
              </a>
            </li>
          );
        })}
      </ul>
      {reference ? (
        <p className="mt-2 text-sm">
          Código de referência: <code className="font-mono">{reference}</code>
        </p>
      ) : null}
    </div>
  );
}
