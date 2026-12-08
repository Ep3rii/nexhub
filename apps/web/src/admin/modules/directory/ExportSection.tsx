import type { DirectoryCsvKind } from "@nexhub/shared/schemas/directory-csv";
import { Download } from "lucide-react";
import type { ReactElement } from "react";
import { ProblemAlert } from "../common.tsx";
import { SingleActionButton } from "./SingleActionButton.tsx";
import { useDirectoryExport } from "./useDirectoryExport.ts";

const EXPORT_BUTTONS: readonly { kind: DirectoryCsvKind; label: string }[] = [
  { kind: "departments", label: "Exportar departamentos" },
  { kind: "systems", label: "Exportar sistemas" },
];

/** Exportação do diretório (FR-027a). */
export function ExportSection(): ReactElement {
  const { downloadingKind, problem, downloadCsv } = useDirectoryExport();
  return (
    <section aria-labelledby="exportar-diretorio" className="flex flex-col gap-4">
      <h2 id="exportar-diretorio" className="text-lg font-semibold text-ink-900">
        Exportar
      </h2>
      <p className="text-ink-800">
        O arquivo abre no Excel e traz os itens ativos e inativos com todos os campos, inclusive os ocultos no
        site: cuidado ao compartilhar. A área de permissão não vai no arquivo.
      </p>
      <ProblemAlert problem={problem} />
      <div className="flex flex-wrap gap-2">
        {EXPORT_BUTTONS.map(({ kind, label }) => (
          // largura mínima do maior texto: com "Exportando…", o botão encolheria e o vizinho sairia do lugar
          <SingleActionButton
            key={kind}
            variant="secondary"
            className="min-w-56"
            busy={downloadingKind !== null}
            onAction={() => void downloadCsv(kind)}
          >
            <Download aria-hidden="true" className="size-4" />
            {downloadingKind === kind ? "Exportando…" : label}
          </SingleActionButton>
        ))}
      </div>
    </section>
  );
}
