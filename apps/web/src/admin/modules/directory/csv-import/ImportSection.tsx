import { type ReactElement, useRef } from "react";
import { ImportResultSummary } from "./ImportResultSummary.tsx";
import { ImportSteps } from "./ImportSteps.tsx";
import { useDirectoryImport } from "./useDirectoryImport.ts";

/** Importação do diretório (FR-027a): escolher, conferir sem gravar e só então importar. */
export function ImportSection(): ReactElement {
  const directoryImport = useDirectoryImport();
  const { kind, step } = directoryImport;
  const heading = useRef<HTMLHeadingElement>(null);

  function startOver(): void {
    directoryImport.startOver();
    // o botão usado sai da tela
    heading.current?.focus();
  }

  return (
    <section aria-labelledby="importar-diretorio" className="flex flex-col gap-4">
      <h2 ref={heading} id="importar-diretorio" tabIndex={-1} className="text-lg font-semibold text-ink-900">
        Importar
      </h2>
      {step.name === "done" ? (
        <ImportResultSummary
          kind={kind}
          fileName={step.fileName}
          result={step.result}
          onStartOver={startOver}
        />
      ) : (
        <ImportSteps directoryImport={directoryImport} />
      )}
    </section>
  );
}
