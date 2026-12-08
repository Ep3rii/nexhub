import type { DirectoryKind } from "@nexhub/shared/schemas/directory";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../../../../ui/Button.tsx";
import { Checkbox } from "../../../../../ui/Checkbox.tsx";
import { SelectInput } from "./Select.tsx";
import { type DirectoryCategoryOption, useFieldServices } from "./services.tsx";
import type { FieldResult } from "./types.ts";

/**
 * O que o bloco Diretório exibe (T133; FR-028): departamentos, sistemas ou os dois, e todas as
 * categorias (lista vazia) ou algumas. Os dois valores mudam no mesmo comando, porque o servidor
 * recusa a página com categoria inexistente ou de outro tipo:
 * - ao trocar o tipo, saem as categorias que não servem mais;
 * - uma categoria excluída depois de escolhida aparece à parte, com "Retirar".
 *
 * Sem `directory.entries: view` (`directoryCategories` ausente), nada é buscado: o campo explica e
 * ainda deixa retirar as categorias escolhidas.
 */

const KIND_CHOICES = [
  { value: "department,system", label: "Departamentos e sistemas" },
  { value: "department", label: "Só departamentos" },
  { value: "system", label: "Só sistemas" },
];
const GROUP_LABEL: Record<DirectoryKind, string> = {
  department: "Categorias de departamentos",
  system: "Categorias de sistemas",
};

/** Aviso quando o bloco mostra os dois tipos e nenhuma categoria de um deles foi escolhida. */
const MISSING_TEXT: Record<DirectoryKind, string> = {
  department:
    "Nenhum departamento vai aparecer: marque também uma categoria de departamentos ou mostre todas.",
  system: "Nenhum sistema vai aparecer: marque também uma categoria de sistemas ou mostre todas.",
};

type State = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; items: DirectoryCategoryOption[] };

export interface CategoriesInputProps {
  label: string;
  hint?: string | undefined;
  kinds: readonly DirectoryKind[];
  value: readonly number[];
  onChange: (next: { kinds?: DirectoryKind[]; categoryIds?: number[] }) => FieldResult;
}

export function CategoriesInput({ label, hint, kinds, value, onChange }: CategoriesInputProps) {
  const load = useFieldServices().directoryCategories;
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const group = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    void attempt; // só dispara a nova busca
    if (!load) return;
    const ctrl = new AbortController();
    setState({ kind: "loading" });
    load(ctrl.signal)
      .then((items) => {
        if (!ctrl.signal.aborted) setState({ kind: "ready", items });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ kind: "failed" });
      });
    return () => ctrl.abort();
  }, [load, attempt]);

  const items = load && state.kind === "ready" ? state.items : null;

  const apply = (next: Parameters<typeof onChange>[0], message: string | null = null): FieldResult => {
    const r = onChange(next);
    setError(r.ok ? null : r.message);
    setNotice(r.ok ? message : null);
    return r;
  };

  const changeKinds = (raw: string): FieldResult => {
    const next = raw.split(",") as DirectoryKind[];
    const widens = kinds.every((k) => next.includes(k));
    // sem a lista não dá para saber o tipo de cada categoria: saem todas
    const kept = widens
      ? [...value]
      : value.filter((id) => items?.some((c) => c.id === id && next.includes(c.kind)));
    const change = { kinds: next, categoryIds: kept };
    if (kept.length === value.length) return onChange(change);
    const r = onChange(change);
    if (r.ok)
      setNotice(
        kept.length === 0
          ? "As categorias escolhidas foram retiradas. O bloco mostra todas."
          : "As categorias que não servem para esta escolha foram retiradas.",
      );
    return r;
  };

  const remove = (id: number) => apply({ categoryIds: value.filter((v) => v !== id) });

  /** O botão usado some com a mudança: o foco fica no grupo. */
  const keepFocus = (r: FieldResult) => {
    if (r.ok) group.current?.focus();
  };

  // escolhidas que não aparecem nas caixas: excluídas, de outro tipo ou ainda sem nome
  const loose = value.flatMap((id) => {
    const found = items?.find((c) => c.id === id);
    if (found && kinds.includes(found.kind)) return [];
    if (found) return [{ id, name: `${found.name} (de outro tipo)` }];
    return [{ id, name: items ? `Categoria nº ${id} (excluída)` : `Categoria nº ${id}` }];
  });

  // com os dois tipos e só categorias de um, o servidor não devolve nada do outro
  const chosenKinds = (items ?? []).filter((c) => value.includes(c.id)).map((c) => c.kind);
  const missing = chosenKinds.length > 0 ? kinds.find((k) => !chosenKinds.includes(k)) : undefined;

  return (
    <>
      <SelectInput
        label="O que mostrar"
        options={KIND_CHOICES}
        value={kinds.join(",")}
        // sem os tipos das categorias, a troca retiraria todas as escolhidas
        disabled={load !== undefined && state.kind === "loading"}
        onChange={changeKinds}
      />
      <fieldset
        ref={group}
        tabIndex={-1}
        className="flex flex-col gap-3 rounded-md border border-ink-300 p-3"
      >
        <legend className="px-1 text-sm font-medium text-ink-900">{label}</legend>
        {hint && <p className="text-sm text-ink-700">{hint}</p>}
        <p className="text-sm text-ink-700">
          {value.length === 0
            ? "O bloco mostra todas as categorias. Marque algumas para mostrar só elas."
            : "O bloco mostra só os itens das categorias escolhidas. Itens sem categoria ficam de fora."}
        </p>
        {!load && (
          <p className="text-sm text-ink-700">
            Seu perfil não pode ver o diretório, por isso não dá para escolher categorias aqui.
          </p>
        )}
        {load && state.kind === "loading" && (
          <p role="status" className="text-sm text-ink-700">
            Carregando as categorias…
          </p>
        )}
        {load && state.kind === "failed" && (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-sm font-medium text-red-800">
              Não foi possível carregar as categorias.
            </p>
            <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </Button>
          </div>
        )}
        {items &&
          kinds.map((kind) => {
            const options = items.filter((c) => c.kind === kind);
            return (
              <fieldset key={kind} className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium text-ink-900">{GROUP_LABEL[kind]}</legend>
                {options.length === 0 && (
                  <p className="text-sm text-ink-700">Nenhuma categoria cadastrada.</p>
                )}
                {options.map((c) => (
                  <Checkbox
                    key={c.id}
                    label={c.name}
                    checked={value.includes(c.id)}
                    onCheckedChange={(on) => {
                      if (on) apply({ categoryIds: [...value, c.id] });
                      else remove(c.id);
                    }}
                  />
                ))}
              </fieldset>
            );
          })}
        {missing && <p className="text-sm font-medium text-ink-900">{MISSING_TEXT[missing]}</p>}
        {loose.length > 0 && (
          <div className="flex flex-col gap-2">
            {items && (
              <p className="text-sm font-medium text-red-800">
                Retire as categorias abaixo: com elas, a página não pode ser salva.
              </p>
            )}
            <ul className="flex flex-col gap-2">
              {loose.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 text-sm text-ink-900">
                  {c.name}
                  <Button
                    variant="secondary"
                    aria-label={`Retirar ${c.name}`}
                    onClick={() => keepFocus(remove(c.id))}
                  >
                    Retirar
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {value.length > 0 && (
          <Button variant="secondary" onClick={() => keepFocus(apply({ categoryIds: [] }))}>
            Mostrar todas as categorias
          </Button>
        )}
        <p role="status" className="text-sm text-ink-700">
          {notice}
        </p>
        {error && (
          <p role="alert" className="text-sm font-medium text-red-800">
            {error}
          </p>
        )}
      </fieldset>
    </>
  );
}
