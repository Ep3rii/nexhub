import type { ReactNode } from "react";
import { Button } from "./Button.tsx";
import { ScrollableTableArea } from "./ScrollableTableArea.tsx";

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Cabeçalho de linha (`<th scope="row">`), normalmente o nome do item. */
  rowHeader?: boolean;
  className?: string;
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}

export interface TableProps<T> {
  /** Título da tabela, lido pelo leitor de tela (`<caption>`). */
  caption: string;
  /** Mostrar o caption visualmente (padrão: só para leitor de tela). */
  showCaption?: boolean;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  emptyMessage?: string;
  pagination?: Pagination;
  busy?: boolean;
  /** A carga falhou (o erro aparece fora da tabela): sem linhas, não afirma que a lista está vazia. */
  failed?: boolean;
}

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

interface PageButtonProps {
  unavailable: boolean;
  onClick: () => void;
  children: ReactNode;
}

/** Sem `disabled`: ao chegar à última página, o botão que acabou de ser usado perderia o foco. */
function PageButton({ unavailable, onClick, children }: PageButtonProps): ReactNode {
  return (
    <Button
      variant="secondary"
      aria-disabled={unavailable || undefined}
      className="aria-disabled:cursor-not-allowed aria-disabled:text-ink-500"
      onClick={unavailable ? undefined : onClick}
    >
      {children}
    </Button>
  );
}

export function Table<T>({
  caption,
  showCaption = false,
  columns,
  rows,
  rowKey,
  emptyMessage = "Nenhum registro encontrado.",
  pagination,
  busy = false,
  failed = false,
}: TableProps<T>) {
  const pages = pagination ? pageCount(pagination.total, pagination.pageSize) : 1;
  return (
    <div className="flex flex-col gap-3">
      <ScrollableTableArea label={caption}>
        <table className="w-full border-collapse text-left text-sm" aria-busy={busy || undefined}>
          <caption className={showCaption ? "p-3 text-left font-semibold" : "sr-only"}>{caption}</caption>
          <thead className="bg-ink-100">
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" className="px-3 py-2 font-semibold text-ink-900">
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-3 py-6 text-center text-ink-700">
                  {busy ? "Carregando…" : failed ? "Não foi possível carregar a lista." : emptyMessage}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={rowKey(row)} className="border-t border-ink-200">
                  {columns.map((c) =>
                    c.rowHeader ? (
                      <th key={c.key} scope="row" className={c.className ?? "px-3 py-2 font-medium"}>
                        {c.render(row)}
                      </th>
                    ) : (
                      <td key={c.key} className={c.className ?? "px-3 py-2"}>
                        {c.render(row)}
                      </td>
                    ),
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </ScrollableTableArea>
      {pagination && pagination.total > 0 && (
        <nav
          aria-label={`Paginação de ${caption}`}
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <p className="text-sm text-ink-700" aria-live="polite">
            Página {pagination.page} de {pages} · {pagination.total}{" "}
            {pagination.total === 1 ? "registro" : "registros"}
          </p>
          <div className="flex gap-2">
            <PageButton
              unavailable={pagination.page <= 1 || busy}
              onClick={() => pagination.onPageChange(pagination.page - 1)}
            >
              Anterior
            </PageButton>
            <PageButton
              unavailable={pagination.page >= pages || busy}
              onClick={() => pagination.onPageChange(pagination.page + 1)}
            >
              Próxima
            </PageButton>
          </div>
        </nav>
      )}
    </div>
  );
}
