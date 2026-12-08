import {
  type DepartmentRef,
  type DirectoryKind,
  departmentPageSchema,
  directoryCategoryListSchema,
} from "@nexhub/shared/schemas/directory";
import { useCallback, useEffect, useState } from "react";
import { controlClass, Field } from "../../../ui/Field.tsx";
import { TextField } from "../../../ui/index.ts";
import type { ApiClient } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { useLoad } from "../common.tsx";

/** Peças comuns das telas do diretório (T134). */

export const ENTRIES = "directory.entries";

export interface Option {
  value: string;
  label: string;
}

/** Lista suspensa nativa: boa para listas longas (categorias, departamentos) e para o teclado. */
export function NativeSelect({
  id,
  label,
  hint,
  error,
  value,
  options,
  disabled,
  className,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  value: string;
  options: Option[];
  disabled?: boolean;
  className?: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} id={id} hint={hint} error={error} className={className}>
      {({ inputId, describedBy }) => (
        <select
          id={inputId}
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={controlClass(Boolean(error))}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export const loadCategories = (api: ApiClient, kind?: DirectoryKind) =>
  api.get("/directory/categories", directoryCategoryListSchema, { query: { kind } });

export function useCategories(kind: DirectoryKind) {
  const { api } = useSession();
  return useLoad(useCallback(() => loadCategories(api, kind), [api, kind]));
}

/** Opções de categoria do formulário; a categoria atual continua listada se a carga falhar. */
export function categoryOptions(
  items: { id: number; name: string }[],
  value: string,
  current: { id: number; name: string } | null,
): Option[] {
  const options = items.map((c) => ({ value: String(c.id), label: c.name }));
  if (value && !options.some((o) => o.value === value)) {
    const name = current && String(current.id) === value ? current.name : `Categoria nº ${value}`;
    options.unshift({ value, label: name });
  }
  return [{ value: "", label: "Sem categoria" }, ...options];
}

export const departmentLabel = (d: DepartmentRef) => `${d.name} (${d.acronym})`;

/**
 * Escolha de departamento (superior ou responsável): busca no servidor e lista os primeiros 100
 * resultados. O escolhido continua na lista mesmo fora da busca.
 */
export function DepartmentPicker({
  id,
  label,
  searchLabel,
  hint,
  error,
  value,
  current,
  excludeId,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  searchLabel: string;
  hint?: string;
  error?: string | undefined;
  value: string;
  /** Departamento gravado, para mostrar o nome antes de qualquer busca. */
  current: DepartmentRef | null;
  excludeId?: number | undefined;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { api } = useSession();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ items: DepartmentRef[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<DepartmentRef | null>(null);

  useEffect(() => {
    if (disabled) return;
    const ctrl = new AbortController();
    const timer = setTimeout(
      () => {
        api
          .get("/directory/departments", departmentPageSchema, {
            query: { q: q.trim(), page: 1, pageSize: 100 },
            signal: ctrl.signal,
          })
          .then((page) => {
            if (ctrl.signal.aborted) return;
            setFound(page);
            setFailed(false);
          })
          .catch(() => {
            if (!ctrl.signal.aborted) setFailed(true);
          });
      },
      q ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [api, q, disabled]);

  const items = (found?.items ?? []).filter((d) => d.id !== excludeId);
  const options = items.map((d) => ({ value: String(d.id), label: departmentLabel(d) }));
  if (value && !options.some((o) => o.value === value)) {
    const known = [picked, current].find((d) => d && String(d.id) === value);
    options.unshift({ value, label: known ? departmentLabel(known) : `Departamento nº ${value}` });
  }

  return (
    <div className="flex flex-col gap-2">
      {disabled ? null : (
        <TextField
          id={`${id}-busca`}
          label={searchLabel}
          type="search"
          maxLength={120}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          // Enter na busca não envia o formulário
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
        />
      )}
      <NativeSelect
        id={id}
        label={label}
        hint={hint}
        error={error ?? (failed ? "Não foi possível carregar os departamentos." : undefined)}
        value={value}
        disabled={disabled}
        options={[{ value: "", label: "Nenhum" }, ...options]}
        onChange={(v) => {
          setPicked(items.find((d) => String(d.id) === v) ?? null);
          onChange(v);
        }}
      />
      {disabled ? null : (
        <p role="status" className="text-sm text-ink-700 empty:hidden">
          {found && q.trim() && items.length === 0
            ? "Nenhum departamento encontrado na busca."
            : found && found.total > found.items.length
              ? `Mostrando ${found.items.length} de ${found.total} departamentos: use a busca para achar os outros.`
              : ""}
        </p>
      )}
    </div>
  );
}
