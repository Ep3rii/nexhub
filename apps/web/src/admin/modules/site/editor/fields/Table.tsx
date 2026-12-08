import { formatNumber } from "@nexhub/shared/i18n/format";
import { TABLE_LIMITS, type TableCell, type TableData } from "@nexhub/shared/site/nodes/table";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../../../ui/Button.tsx";
import { controlClass } from "../../../../../ui/Field.tsx";
import { TextInput } from "./Text.tsx";
import { ToggleInput } from "./Toggle.tsx";
import type { FieldBaseProps, FieldResult } from "./types.ts";

/**
 * Campo da tabela (T086; contracts/blocks.md, "Table"; FR-008a): legenda, cabeçalho de 1 a 8
 * colunas, até 100 linhas de texto simples e a opção de primeira coluna como cabeçalho de linha.
 * Cada linha tem sempre tantas células quanto o cabeçalho; incluir ou excluir uma coluna ajusta
 * todas as linhas no mesmo comando. Os links que já existem nas células são preservados.
 */
export function TableInput({ label, value, onChange, disabled }: FieldBaseProps<TableData>) {
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const t = value;
  const cols = t.header.length;

  const apply = (next: TableData, announce?: string): FieldResult => {
    const r = onChange(next);
    setError(r.ok ? null : r.message);
    if (r.ok && announce) setStatus(announce);
    return r;
  };

  const setCell = (ri: number, ci: number, text: string) => {
    const rows = t.rows.map((row, i) =>
      i === ri ? row.map((c, j) => (j === ci ? { ...c, text } : c)) : row,
    );
    apply({ ...t, rows });
  };

  const emptyRow = (): TableCell[] => Array.from({ length: cols }, () => ({ text: "" }));

  const moveRow = (i: number, j: number) => {
    const rows = t.rows.slice();
    [rows[i], rows[j]] = [rows[j] as TableCell[], rows[i] as TableCell[]];
    apply(
      { ...t, rows },
      `Linha movida para a posição ${formatNumber(j + 1)} de ${formatNumber(rows.length)}.`,
    );
  };

  const colName = (ci: number) => t.header[ci]?.trim() || `Coluna ${formatNumber(ci + 1)}`;

  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-ink-300 p-3">
      <legend className="px-1 text-sm font-medium text-ink-900">{label}</legend>
      <TextInput
        label="Legenda da tabela"
        hint="Diz do que trata a tabela; é lida antes do conteúdo."
        max={TABLE_LIMITS.caption}
        value={t.caption}
        disabled={disabled}
        onChange={(caption) => apply({ ...t, caption })}
      />
      <ToggleInput
        label="Primeira coluna como cabeçalho das linhas"
        value={t.rowHeaders}
        disabled={disabled}
        onChange={(rowHeaders) => apply({ ...t, rowHeaders })}
      />

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-ink-900">
          Cabeçalho ({formatNumber(cols)} de {formatNumber(TABLE_LIMITS.columns)} colunas)
        </legend>
        {t.header.map((h, ci) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: colunas sem id; a posição é a identidade
          <div key={ci} className="flex items-end gap-2">
            <label className="flex flex-1 flex-col gap-1 text-sm text-ink-900">
              Título da coluna {formatNumber(ci + 1)}
              <input
                type="text"
                value={h}
                maxLength={TABLE_LIMITS.header}
                disabled={disabled}
                className={controlClass(false)}
                onChange={(e) =>
                  apply({ ...t, header: t.header.map((x, j) => (j === ci ? e.target.value : x)) })
                }
              />
            </label>
            <Button
              variant="ghost"
              aria-label={`Excluir a coluna ${colName(ci)}`}
              disabled={disabled || cols <= 1}
              onClick={() =>
                apply(
                  {
                    ...t,
                    header: t.header.filter((_, j) => j !== ci),
                    rows: t.rows.map((row) => row.filter((_, j) => j !== ci)),
                  },
                  `Coluna excluída. Restam ${formatNumber(cols - 1)}.`,
                )
              }
            >
              <Trash2 aria-hidden="true" className="size-4" />
            </Button>
          </div>
        ))}
        <div>
          <Button
            variant="secondary"
            disabled={disabled || cols >= TABLE_LIMITS.columns}
            onClick={() =>
              apply(
                {
                  ...t,
                  header: [...t.header, `Coluna ${formatNumber(cols + 1)}`],
                  rows: t.rows.map((row) => [...row, { text: "" }]),
                },
                `Coluna incluída. Agora são ${formatNumber(cols + 1)}.`,
              )
            }
          >
            <Plus aria-hidden="true" className="size-4" />
            Adicionar coluna
          </Button>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-ink-900">
          Linhas ({formatNumber(t.rows.length)} de {formatNumber(TABLE_LIMITS.rows)})
        </legend>
        {t.rows.map((row, ri) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: linhas sem id; a posição é a identidade
          <fieldset key={ri} className="flex flex-col gap-2 rounded-md bg-ink-50 p-2">
            <legend className="sr-only">Linha {formatNumber(ri + 1)}</legend>
            <div className="flex items-center justify-between gap-2">
              <span aria-hidden="true" className="text-sm font-medium text-ink-900">
                Linha {formatNumber(ri + 1)}
              </span>
              <span className="flex gap-1">
                <Button
                  variant="ghost"
                  aria-label={`Subir a linha ${formatNumber(ri + 1)}`}
                  disabled={disabled || ri === 0}
                  onClick={() => moveRow(ri, ri - 1)}
                >
                  <ArrowUp aria-hidden="true" className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Descer a linha ${formatNumber(ri + 1)}`}
                  disabled={disabled || ri === t.rows.length - 1}
                  onClick={() => moveRow(ri, ri + 1)}
                >
                  <ArrowDown aria-hidden="true" className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Excluir a linha ${formatNumber(ri + 1)}`}
                  disabled={disabled}
                  onClick={() =>
                    apply(
                      { ...t, rows: t.rows.filter((_, i) => i !== ri) },
                      `Linha excluída. Restam ${formatNumber(t.rows.length - 1)}.`,
                    )
                  }
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </span>
            </div>
            {row.map((cell, ci) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: células sem id; a posição é a identidade
              <label key={ci} className="flex flex-col gap-1 text-sm text-ink-900">
                {colName(ci)}
                <input
                  type="text"
                  value={cell.text}
                  maxLength={TABLE_LIMITS.cell}
                  disabled={disabled}
                  className={controlClass(false)}
                  onChange={(e) => setCell(ri, ci, e.target.value.replace(/[\r\n]+/g, " "))}
                />
              </label>
            ))}
          </fieldset>
        ))}
        <div>
          <Button
            variant="secondary"
            disabled={disabled || t.rows.length >= TABLE_LIMITS.rows}
            onClick={() =>
              apply(
                { ...t, rows: [...t.rows, emptyRow()] },
                `Linha incluída. Agora são ${formatNumber(t.rows.length + 1)}.`,
              )
            }
          >
            <Plus aria-hidden="true" className="size-4" />
            Adicionar linha
          </Button>
        </div>
      </fieldset>
      {error && <p className="text-sm font-medium text-red-800">{error}</p>}
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
    </fieldset>
  );
}
