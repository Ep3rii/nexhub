import type { DirectoryCsvKind } from "@nexhub/shared/schemas/directory-csv";
import { Download } from "lucide-react";
import type { MouseEvent, ReactElement } from "react";
import { Button } from "../../../ui/index.ts";
import { PageHeader, ProblemAlert } from "../common.tsx";
import { ignoreHeldEnter } from "./held-enter.ts";
import { useDirectoryExport } from "./useDirectoryExport.ts";

const EXPORT_BUTTONS: readonly { kind: DirectoryCsvKind; label: string }[] = [
  { kind: "departments", label: "Exportar departamentos" },
  { kind: "systems", label: "Exportar sistemas" },
];

// largura mínima do maior texto: com "Exportando…", o botão encolheria e o vizinho sairia do lugar
const EXPORT_BUTTON_CLASS = "min-w-56 aria-disabled:cursor-wait aria-disabled:opacity-70";

/** Planilhas do diretório (FR-027a): por enquanto, só a exportação. */
export default function CsvScreen(): ReactElement {
  return (
    <section className="flex max-w-4xl flex-col gap-4">
      <PageHeader title="Planilhas (CSV)" />
      <ExportSection />
    </section>
  );
}

function ExportSection(): ReactElement {
  const { exportingKind, problem, exportDirectory } = useDirectoryExport();

  function startExport(event: MouseEvent, kind: DirectoryCsvKind): void {
    // num clique duplo, o primeiro download pode terminar antes do segundo clique
    if (event.detail > 1) return;
    void exportDirectory(kind);
  }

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
          // sem `disabled` durante o download: o botão perderia o foco; `exportDirectory` ignora o clique
          <Button
            key={kind}
            variant="secondary"
            className={EXPORT_BUTTON_CLASS}
            aria-disabled={exportingKind !== null || undefined}
            onClick={(event) => startExport(event, kind)}
            onKeyDown={ignoreHeldEnter}
          >
            <Download aria-hidden="true" className="size-4" />
            {exportingKind === kind ? "Exportando…" : label}
          </Button>
        ))}
      </div>
    </section>
  );
}
