import { formatNumber } from "@nexhub/shared/i18n/format";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "../../../../../ui/Button.tsx";
import { FIELD_OK, type FieldBaseProps, type FieldResult } from "./types.ts";

/**
 * Lista de itens (T086): adicionar, remover, subir e descer, com o limite do esquema. Cada botão
 * diz de qual item é ("Remover link 2: RH") e o resultado é anunciado numa região `aria-live`.
 *
 * Um item novo que o esquema ainda não aceita vazio (ex.: telefone, que precisa de um número
 * válido) fica pendente só no painel até ser completado; só então entra no documento.
 */
export function ListInput<T>({
  label,
  value,
  onChange,
  hint,
  disabled,
  max,
  itemLabel,
  newItem,
  describe,
  renderItem,
}: FieldBaseProps<T[]> & {
  max: number;
  /** Nome de um item, em minúsculas (ex.: "link", "telefone"). */
  itemLabel: string;
  newItem: () => T;
  describe?: ((item: T, index: number) => string) | undefined;
  renderItem: (item: T, index: number, onItemChange: (next: T) => FieldResult) => ReactNode;
}) {
  const [pending, setPending] = useState<T | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const name = (item: T, i: number) => {
    const extra = describe?.(item, i).trim();
    return `${itemLabel} ${formatNumber(i + 1)}${extra ? `: ${extra}` : ""}`;
  };
  const total = value.length + (pending === null ? 0 : 1);
  const full = total >= max;

  const apply = (next: T[], announce: string): FieldResult => {
    const r = onChange(next);
    if (r.ok) {
      setMessage(null);
      setStatus(announce);
    } else setMessage(r.message);
    return r;
  };

  const swap = (i: number, j: number) => {
    const next = value.slice();
    [next[i], next[j]] = [next[j] as T, next[i] as T];
    apply(
      next,
      `${capitalize(itemLabel)} movido para a posição ${formatNumber(j + 1)} de ${formatNumber(value.length)}.`,
    );
  };

  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-ink-300 p-3">
      <legend className="px-1 text-sm font-medium text-ink-900">{label}</legend>
      {hint && <p className="text-sm text-ink-700">{hint}</p>}
      {value.length === 0 && pending === null && <p className="text-sm text-ink-700">Nenhum item.</p>}
      <ol className="flex flex-col gap-3">
        {value.map((item, i) => (
          // a posição é a identidade do item: os itens não têm id próprio no documento
          // biome-ignore lint/suspicious/noArrayIndexKey: itens sem id; a ordem é a identidade
          <li key={i} className="flex flex-col gap-2 rounded-md bg-ink-50 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink-900">{name(item, i)}</span>
              <span className="flex gap-1">
                <Button
                  variant="ghost"
                  aria-label={`Subir ${name(item, i)}`}
                  disabled={disabled || i === 0}
                  onClick={() => swap(i, i - 1)}
                >
                  <ArrowUp aria-hidden="true" className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Descer ${name(item, i)}`}
                  disabled={disabled || i === value.length - 1}
                  onClick={() => swap(i, i + 1)}
                >
                  <ArrowDown aria-hidden="true" className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Remover ${name(item, i)}`}
                  disabled={disabled}
                  onClick={() =>
                    apply(
                      value.filter((_, k) => k !== i),
                      `${capitalize(itemLabel)} removido. Restam ${formatNumber(value.length - 1)}.`,
                    )
                  }
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </span>
            </div>
            {renderItem(item, i, (next) => {
              const copy = value.slice();
              copy[i] = next;
              return onChange(copy);
            })}
          </li>
        ))}
        {pending !== null && (
          <li className="flex flex-col gap-2 rounded-md border border-dashed border-ink-400 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink-900">Novo {itemLabel} (ainda não incluído)</span>
              <Button
                variant="ghost"
                aria-label={`Descartar novo ${itemLabel}`}
                onClick={() => {
                  setPending(null);
                  setMessage(null);
                }}
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </Button>
            </div>
            {renderItem(pending, value.length, (next) => {
              setPending(next);
              const r = onChange([...value, next]);
              if (r.ok) {
                setPending(null);
                setMessage(null);
                setStatus(`${capitalize(itemLabel)} incluído.`);
              } else setMessage(`Complete o novo ${itemLabel} para incluí-lo: ${r.message}`);
              // o rascunho do item fica no painel; o campo em si não está errado
              return FIELD_OK;
            })}
          </li>
        )}
      </ol>
      {message && <p className="text-sm font-medium text-red-800">{message}</p>}
      <div>
        <Button
          variant="secondary"
          disabled={disabled || full || pending !== null}
          onClick={() => {
            const item = newItem();
            const r = onChange([...value, item]);
            if (r.ok) {
              setMessage(null);
              setStatus(`${capitalize(itemLabel)} incluído na posição ${formatNumber(value.length + 1)}.`);
            } else setPending(item);
          }}
        >
          <Plus aria-hidden="true" className="size-4" />
          Adicionar {itemLabel}
        </Button>
        {full && <p className="mt-1 text-sm text-ink-700">Limite de {formatNumber(max)} itens atingido.</p>}
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
    </fieldset>
  );
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
