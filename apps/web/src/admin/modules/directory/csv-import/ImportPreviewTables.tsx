import type {
  DirectoryCsvKind,
  DirectoryImportItem,
  DirectoryImportPreview,
  DirectoryImportRejection,
} from "@nexhub/shared/schemas/directory-csv";
import type { ReactElement } from "react";
import type { Column } from "../../../../ui/index.ts";
import { CSV_KEY_LABELS } from "./import-labels.ts";
import { PagedTable } from "./PagedTable.tsx";

const SHORT_TEXT_CELL = "px-3 py-2 align-top";
const LONG_TEXT_CELL = "min-w-32 px-3 py-2 align-top wrap-anywhere";
/** Maior chave válida; numa linha recusada, a célula pode ter um texto de qualquer tamanho. */
const MAX_KEY_LENGTH = 120;

const ACTION_LABELS: Record<DirectoryImportItem["action"], string> = {
  create: "Novo",
  update: "Alterado",
  unchanged: "Sem mudança",
};

function shortKey(key: string | undefined): string {
  if (!key) return "—";
  return key.length > MAX_KEY_LENGTH ? `${key.slice(0, MAX_KEY_LENGTH)}…` : key;
}

function rowColumns<T extends { line: number; key?: string | undefined }>(
  kind: DirectoryCsvKind,
): Column<T>[] {
  return [
    { key: "line", header: "Linha", className: SHORT_TEXT_CELL, render: (row) => row.line },
    {
      key: "key",
      header: CSV_KEY_LABELS[kind],
      rowHeader: true,
      className: `${LONG_TEXT_CELL} font-medium`,
      render: (row) => shortKey(row.key),
    },
  ];
}

const REASONS_COLUMN: Column<DirectoryImportRejection> = {
  key: "reasons",
  header: "Motivos",
  className: LONG_TEXT_CELL,
  render: (row) => (
    <ul>
      {[...new Set(row.reasons)].map((reason) => (
        <li key={reason}>{reason}</li>
      ))}
    </ul>
  ),
};

const CHANGE_COLUMNS: Column<DirectoryImportItem>[] = [
  {
    key: "action",
    header: "Situação",
    className: SHORT_TEXT_CELL,
    render: (item) => ACTION_LABELS[item.action],
  },
  {
    key: "changes",
    header: "Colunas alteradas",
    className: LONG_TEXT_CELL,
    render: (item) => item.changes?.join(", ") || "—",
  },
];

const CATEGORY_COLUMNS: Column<string>[] = [
  { key: "name", header: "Categoria", className: LONG_TEXT_CELL, render: (name) => name },
];

interface ImportPreviewTablesProps {
  kind: DirectoryCsvKind;
  preview: DirectoryImportPreview;
}

/** Detalhes da conferência; as linhas sem mudança ficam só na contagem. */
export function ImportPreviewTables({ kind, preview }: ImportPreviewTablesProps): ReactElement {
  return (
    <>
      <PagedTable
        caption="Linhas recusadas"
        columns={[...rowColumns<DirectoryImportRejection>(kind), REASONS_COLUMN]}
        rows={preview.rejected}
        rowKey={(row) => row.line}
      />
      <PagedTable
        caption="Categorias que serão criadas"
        columns={CATEGORY_COLUMNS}
        rows={preview.categoriesToCreate}
        rowKey={(name) => name}
      />
      <PagedTable
        caption="Itens novos e alterados"
        columns={[...rowColumns<DirectoryImportItem>(kind), ...CHANGE_COLUMNS]}
        rows={preview.items.filter((item) => item.action !== "unchanged")}
        rowKey={(item) => item.line}
      />
    </>
  );
}
