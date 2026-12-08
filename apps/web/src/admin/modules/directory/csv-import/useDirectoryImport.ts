import {
  type DirectoryCsvKind,
  type DirectoryImportPreview,
  type DirectoryImportResult,
  directoryImportPreviewSchema,
  directoryImportResultSchema,
} from "@nexhub/shared/schemas/directory-csv";
import { useRef, useState } from "react";
import { useSession } from "../../../session.tsx";
import { describeImportFailure, type ImportActivity, type ImportFailure } from "./import-failure.ts";
import { importFileError, MISSING_FILE, readFileContent } from "./import-file.ts";

export type ImportStep =
  | { name: "choose" }
  | { name: "preview"; preview: DirectoryImportPreview; fileName: string; content: Blob }
  | { name: "done"; result: DirectoryImportResult; fileName: string };

const CHOOSE: ImportStep = { name: "choose" };

export interface DirectoryImport {
  kind: DirectoryCsvKind;
  file: File | null;
  fileError: string | null;
  step: ImportStep;
  failure: ImportFailure | null;
  /** Pedido em andamento; `null` = nenhum. */
  activity: ImportActivity | null;
  chooseKind: (kind: DirectoryCsvKind) => void;
  chooseFile: (file: File) => void;
  /** Devolve `false` sem arquivo válido: nada foi enviado. */
  checkFile: () => boolean;
  importFile: () => void;
  /** Descarta a conferência e mantém o arquivo escolhido. */
  cancelPreview: () => void;
  startOver: () => void;
}

/**
 * Importação do diretório (FR-027a): conferir não grava nada; importar envia os mesmos bytes e o
 * `planHash` da conferência. Um pedido por vez.
 */
export function useDirectoryImport(): DirectoryImport {
  const { api } = useSession();
  const [kind, setKind] = useState<DirectoryCsvKind>("departments");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [step, setStep] = useState<ImportStep>(CHOOSE);
  const [failure, setFailure] = useState<ImportFailure | null>(null);
  const [activity, setActivity] = useState<ImportActivity | null>(null);
  // o estado só muda no próximo desenho da tela; a referência barra o segundo clique na hora
  const running = useRef<{ activity: ImportActivity; controller: AbortController } | null>(null);

  /** Um pedido descartado (`signal.aborted`) não muda mais a tela. */
  async function runRequest(
    nextActivity: ImportActivity,
    send: (signal: AbortSignal) => Promise<ImportStep>,
  ): Promise<void> {
    if (running.current) return;
    const controller = new AbortController();
    running.current = { activity: nextActivity, controller };
    setActivity(nextActivity);
    setFailure(null);
    let outcome: { step: ImportStep; failure: ImportFailure | null };
    try {
      outcome = { step: await send(controller.signal), failure: null };
    } catch (err) {
      outcome = { step: CHOOSE, failure: describeImportFailure(err, nextActivity) };
    }
    if (controller.signal.aborted) return;
    running.current = null;
    setActivity(null);
    setStep(outcome.step);
    setFailure(outcome.failure);
  }

  /** Volta à escolha do arquivo; uma gravação em andamento não pode ser descartada. */
  function discardCheck(): boolean {
    if (running.current?.activity === "importing") return false;
    running.current?.controller.abort();
    running.current = null;
    setActivity(null);
    setStep(CHOOSE);
    setFailure(null);
    return true;
  }

  function chooseKind(nextKind: DirectoryCsvKind): void {
    if (discardCheck()) setKind(nextKind);
  }

  function chooseFile(nextFile: File): void {
    if (!discardCheck()) return;
    const error = importFileError(nextFile);
    setFileError(error);
    setFile(error ? null : nextFile);
  }

  function checkFile(): boolean {
    if (!file) {
      setFileError((current) => current ?? MISSING_FILE);
      return false;
    }
    if (running.current) return true;
    setStep(CHOOSE);
    void runRequest("checking", async (signal) => {
      const content = await readFileContent(file);
      signal.throwIfAborted();
      const preview = await api.post("/directory/import/preview", content, directoryImportPreviewSchema, {
        query: { kind },
        signal,
      });
      return { name: "preview", preview, fileName: file.name, content };
    });
    return true;
  }

  function importFile(): void {
    if (step.name !== "preview") return;
    const { preview, fileName, content } = step;
    void runRequest("importing", async () => {
      const result = await api.post("/directory/import/commit", content, directoryImportResultSchema, {
        query: { kind, planHash: preview.planHash },
      });
      return { name: "done", result, fileName };
    });
  }

  function startOver(): void {
    if (!discardCheck()) return;
    setFile(null);
    setFileError(null);
  }

  return {
    kind,
    file,
    fileError,
    step,
    failure,
    activity,
    chooseKind,
    chooseFile,
    checkFile,
    importFile,
    cancelPreview: discardCheck,
    startOver,
  };
}
