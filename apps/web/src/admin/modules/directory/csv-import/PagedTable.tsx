import { type ReactElement, useState } from "react";
import { type Column, Table } from "../../../../ui/index.ts";

const PAGE_SIZE = 25;

interface PagedTableProps<T> {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
}

/** Tabela com todas as linhas já na memória, mostradas em páginas: a planilha tem até 2.000. */
export function PagedTable<T>({ caption, columns, rows, rowKey }: PagedTableProps<T>): ReactElement | null {
  const [page, setPage] = useState(1);
  if (rows.length === 0) return null;
  const pagination = { page, pageSize: PAGE_SIZE, total: rows.length, onPageChange: setPage };
  return (
    <Table
      caption={caption}
      showCaption
      columns={columns}
      rows={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
      rowKey={rowKey}
      {...(rows.length > PAGE_SIZE ? { pagination } : {})}
    />
  );
}
