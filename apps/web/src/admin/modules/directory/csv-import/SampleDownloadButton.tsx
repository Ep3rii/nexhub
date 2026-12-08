import type { DirectoryCsvKind } from "@nexhub/shared/schemas/directory-csv";
import { Download } from "lucide-react";
import type { ReactElement } from "react";
import { useToast } from "../../../../ui/index.ts";
import { ProblemAlert } from "../../common.tsx";
import { SingleActionButton } from "../SingleActionButton.tsx";
import { useCsvDownload } from "../useCsvDownload.ts";

const FALLBACK_FILE_NAMES: Record<DirectoryCsvKind, string> = {
  departments: "exemplo-departamentos.csv",
  systems: "exemplo-sistemas.csv",
};

/** Planilha de exemplo do tipo escolhido: cabeçalho e uma linha fictícia. */
export function SampleDownloadButton({ kind }: { kind: DirectoryCsvKind }): ReactElement {
  const toast = useToast();
  const { downloadingKind, problem, downloadCsv } = useCsvDownload({
    path: "/directory/sample.csv",
    fallbackFileNames: FALLBACK_FILE_NAMES,
    onSaved: () => toast({ title: "Planilha de exemplo baixada", variant: "success" }),
  });
  return (
    <div className="flex flex-col items-start gap-4">
      <SingleActionButton
        variant="secondary"
        className="min-w-64"
        busy={downloadingKind !== null}
        onAction={() => void downloadCsv(kind)}
      >
        <Download aria-hidden="true" className="size-4" />
        {downloadingKind ? "Baixando…" : "Baixar planilha de exemplo"}
      </SingleActionButton>
      <ProblemAlert problem={problem} />
    </div>
  );
}
