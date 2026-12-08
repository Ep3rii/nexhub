import type { DirectoryCsvKind, DirectoryImportResult } from "@nexhub/shared/schemas/directory-csv";
import { type ReactElement, useId } from "react";
import { SingleActionButton } from "../SingleActionButton.tsx";
import { CountList } from "./CountList.tsx";
import { CSV_KIND_LABELS } from "./import-labels.ts";
import { useFocusOnMount } from "./useFocusOnMount.ts";

interface ImportResultSummaryProps {
  kind: DirectoryCsvKind;
  fileName: string;
  result: DirectoryImportResult;
  onStartOver: () => void;
}

export function ImportResultSummary({
  kind,
  fileName,
  result,
  onStartOver,
}: ImportResultSummaryProps): ReactElement {
  const id = useId();
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <section aria-labelledby={`${id}-titulo`} className="flex flex-col items-start gap-4">
      <h3
        ref={heading}
        id={`${id}-titulo`}
        tabIndex={-1}
        aria-describedby={`${id}-contagem`}
        className="font-semibold text-ink-900"
      >
        Importação concluída
      </h3>
      <p className="wrap-anywhere text-ink-800">{`${CSV_KIND_LABELS[kind]}, arquivo ${fileName}`}</p>
      <CountList
        id={`${id}-contagem`}
        counts={[
          ["Criados", result.created],
          ["Atualizados", result.updated],
          ["Recusados (ignorados)", result.rejected],
          ["Categorias criadas", result.categoriesCreated],
        ]}
      />
      <SingleActionButton variant="secondary" busy={false} onAction={onStartOver}>
        Importar outra planilha
      </SingleActionButton>
    </section>
  );
}
