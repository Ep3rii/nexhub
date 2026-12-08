import type { MeResponse } from "@nexhub/shared";
import type { DirectoryImportPreview, DirectoryImportResult } from "@nexhub/shared/schemas/directory-csv";
import { act } from "react";
import {
  buttonByText,
  captureDownloads,
  fakeFetch,
  type Handler,
  json,
  me,
  render,
  until,
} from "../../../test-utils.tsx";

/** Tela "Planilhas (CSV)", parte da importação (FR-027a), contra a API simulada. */

export const PLAN_HASH = "a".repeat(64);

export function previewOf(overrides: Partial<DirectoryImportPreview> = {}): DirectoryImportPreview {
  return {
    totals: { rows: 4, create: 1, update: 1, unchanged: 1, rejected: 1 },
    categoriesToCreate: ["Áreas-meio"],
    items: [
      { line: 2, action: "create", key: "ADM" },
      { line: 3, action: "update", key: "FIN", changes: ["ramal", "local"] },
      { line: 4, action: "unchanged", key: "JUR" },
    ],
    rejected: [{ line: 5, key: "TI", reasons: ["E-mail inválido", "Campo obrigatório vazio: nome"] }],
    planHash: PLAN_HASH,
    ...overrides,
  };
}

export const RESULT: DirectoryImportResult = { created: 1, updated: 1, rejected: 1, categoriesCreated: 1 };

export type DirectoryAction = "view" | "create" | "edit";

const permissionsFor = (actions: readonly DirectoryAction[]): MeResponse["permissions"] =>
  actions.map((action) => ({
    resource: "directory.entries",
    action,
    scope: "all",
    allAreas: true,
    areaIds: [],
  }));

interface ImportScreenOptions {
  actions?: readonly DirectoryAction[];
  preview?: Handler | Handler[];
  commit?: Handler | Handler[];
  sample?: Handler | Handler[];
}

async function sentText(body: BodyInit | null | undefined): Promise<string> {
  if (!(body instanceof Blob)) throw new Error("o corpo enviado não é um arquivo");
  return body.text();
}

export async function openImportScreen({
  actions = ["view", "create", "edit"],
  preview = () => json(200, previewOf()),
  commit = () => json(200, RESULT),
  sample = () => new Response("sigla;nome\r\n"),
}: ImportScreenOptions = {}) {
  const saved = captureDownloads();
  const { fetch } = fakeFetch({
    "GET /auth/me": () => json(200, me({ isAdmin: false, permissions: permissionsFor(actions) })),
    "GET /directory/sample.csv": sample,
    "POST /directory/import/preview": preview,
    "POST /directory/import/commit": commit,
  });
  const el = await render("/admin/diretorio/planilhas");
  await until(() => buttonByText("Exportar departamentos", el) !== undefined);
  const requests = (path: string) =>
    fetch.mock.calls
      .filter(([url]) => String(url).includes(path))
      .map(([url, init]) => ({ url: String(url), init, sentText: () => sentText(init?.body) }));
  return { el, saved, requests };
}

export function button(label: string): HTMLButtonElement {
  const found = buttonByText(label);
  if (!found) throw new Error(`botão não encontrado: ${label}`);
  return found;
}

export const click = (label: string): void => act(() => button(label).click());

export const fileInput = (): HTMLInputElement =>
  document.querySelector('input[type="file"]') as HTMLInputElement;

export const csvFile = (content = "sigla;nome\r\nADM;Administração\r\n", name = "areas.csv"): File =>
  new File([content], name, { type: "text/csv" });

export function chooseFile(file: File): void {
  Object.defineProperty(fileInput(), "files", { configurable: true, value: [file] });
  act(() => {
    fileInput().dispatchEvent(new Event("change", { bubbles: true }));
  });
}

export const chooseKind = (kind: "departments" | "systems"): void =>
  act(() => (document.querySelector(`input[type="radio"][value="${kind}"]`) as HTMLInputElement).click());

export const headingText = (): string => document.activeElement?.textContent ?? "";
export const mainText = (): string => document.querySelector("main")?.textContent ?? "";

/** Escolhe um arquivo e espera o resultado da conferência. */
export async function checkFile(file = csvFile()): Promise<void> {
  chooseFile(file);
  click("Conferir planilha");
  await until(() => headingText() === "Resultado da conferência");
}
