import { type ReactElement, useRef } from "react";
import { SingleActionButton } from "../SingleActionButton.tsx";
import { ImportFailureNotice } from "./ImportFailureNotice.tsx";
import { ImportFileField } from "./ImportFileField.tsx";
import { ImportKindField } from "./ImportKindField.tsx";
import { ImportPreview } from "./ImportPreview.tsx";
import { SampleDownloadButton } from "./SampleDownloadButton.tsx";
import type { DirectoryImport } from "./useDirectoryImport.ts";

/** Escolha do arquivo, conferência e confirmação, na mesma tela. */
export function ImportSteps({ directoryImport }: { directoryImport: DirectoryImport }): ReactElement {
  const { kind, step, failure, activity } = directoryImport;
  const fileInput = useRef<HTMLInputElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const importing = activity === "importing";

  function check(): void {
    if (!directoryImport.checkFile()) fileInput.current?.focus();
  }

  // "Conferir de novo" e "Cancelar" saem da tela: o foco vai antes para "Conferir planilha"
  function recheck(): void {
    checkButton.current?.focus();
    check();
  }

  function cancelPreview(): void {
    checkButton.current?.focus();
    directoryImport.cancelPreview();
  }

  return (
    <>
      <ImportKindField kind={kind} disabled={importing} onChoose={directoryImport.chooseKind} />
      <SampleDownloadButton kind={kind} />
      <ImportFileField
        file={directoryImport.file}
        error={directoryImport.fileError}
        disabled={importing}
        inputRef={fileInput}
        onChoose={directoryImport.chooseFile}
      />
      <div className="flex flex-wrap items-center gap-3">
        <SingleActionButton
          ref={checkButton}
          variant={step.name === "preview" ? "secondary" : "primary"}
          className="min-w-56"
          busy={activity !== null}
          onAction={check}
        >
          {activity === "checking" ? "Conferindo…" : "Conferir planilha"}
        </SingleActionButton>
        <p className="text-ink-800">A conferência mostra o que vai mudar e não salva nada.</p>
      </div>
      {failure ? <ImportFailureNotice failure={failure} onRecheck={recheck} /> : null}
      {step.name === "preview" ? (
        <ImportPreview
          kind={kind}
          fileName={step.fileName}
          preview={step.preview}
          importing={importing}
          onImport={directoryImport.importFile}
          onCancel={cancelPreview}
        />
      ) : null}
    </>
  );
}
