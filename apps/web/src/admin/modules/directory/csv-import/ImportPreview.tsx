import { formatNumber } from "@nexhub/shared/i18n/format";
import type { DirectoryCsvKind, DirectoryImportPreview } from "@nexhub/shared/schemas/directory-csv";
import { type ReactElement, useId } from "react";
import { SingleActionButton } from "../SingleActionButton.tsx";
import { CountList } from "./CountList.tsx";
import { ImportPreviewTables } from "./ImportPreviewTables.tsx";
import { CSV_KIND_LABELS } from "./import-labels.ts";
import { useFocusOnMount } from "./useFocusOnMount.ts";

interface ImportPreviewProps {
  kind: DirectoryCsvKind;
  fileName: string;
  preview: DirectoryImportPreview;
  importing: boolean;
  onImport: () => void;
  onCancel: () => void;
}

const importLabel = (count: number): string =>
  `Importar ${formatNumber(count)} ${count === 1 ? "item" : "itens"}`;

function previewNotice(importCount: number, rejectedCount: number): string {
  if (importCount === 0) return "Não há nada para importar: nenhuma linha aceita traz item novo ou alterado.";
  if (rejectedCount === 0) return "Nada foi salvo ainda.";
  return "Nada foi salvo ainda. As linhas recusadas serão ignoradas.";
}

/** Resultado da conferência: o que a importação vai fazer, antes de gravar. */
export function ImportPreview({
  kind,
  fileName,
  preview,
  importing,
  onImport,
  onCancel,
}: ImportPreviewProps): ReactElement {
  const id = useId();
  const heading = useFocusOnMount<HTMLHeadingElement>();
  const { totals } = preview;
  const importCount = totals.create + totals.update;
  return (
    <section aria-labelledby={`${id}-titulo`} className="flex flex-col gap-4">
      <h3
        ref={heading}
        id={`${id}-titulo`}
        tabIndex={-1}
        aria-describedby={`${id}-contagem ${id}-aviso`}
        className="font-semibold text-ink-900"
      >
        Resultado da conferência
      </h3>
      <p className="wrap-anywhere text-ink-800">{`${CSV_KIND_LABELS[kind]}, arquivo ${fileName}`}</p>
      <CountList
        id={`${id}-contagem`}
        counts={[
          ["Novos", totals.create],
          ["Alterados", totals.update],
          ["Sem mudança", totals.unchanged],
          ["Recusados", totals.rejected],
        ]}
      />
      <p id={`${id}-aviso`} className="text-ink-800">
        {previewNotice(importCount, totals.rejected)}
      </p>
      {/* antes das tabelas: os botões não mudam de lugar ao trocar de página */}
      <div className="flex flex-wrap gap-2">
        {importCount > 0 ? (
          <SingleActionButton className="min-w-56" busy={importing} onAction={onImport}>
            {importing ? "Importando…" : importLabel(importCount)}
          </SingleActionButton>
        ) : null}
        <SingleActionButton variant="secondary" busy={importing} onAction={onCancel}>
          Cancelar
        </SingleActionButton>
      </div>
      <ImportPreviewTables kind={kind} preview={preview} />
    </section>
  );
}
