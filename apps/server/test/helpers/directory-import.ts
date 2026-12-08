import type {
  DirectoryCsvKind,
  DirectoryImportPreview,
  DirectoryImportResult,
  ErrorBody,
} from "@nexhub/shared";
import { expect } from "vitest";
import { createDirectoryService } from "../../src/modules/directory/service.ts";
import { createTestApp, type TestSession } from "./app.ts";

/** Peças dos testes da importação do diretório em CSV (contracts/csv-diretorio.md). */

export type CsvFileContent = string | Uint8Array;

export const csvBytes = (content: CsvFileContent): Uint8Array =>
  typeof content === "string" ? new TextEncoder().encode(content) : content;

export async function setupDirectoryImport() {
  const t = await createTestApp();
  const admin = await t.userSession({ username: "chefe", role: "admin" });
  const directory = createDirectoryService(t.ctx);

  const requestPreview = (
    kind: DirectoryCsvKind,
    content: CsvFileContent,
    session: TestSession = admin,
  ): Promise<Response> =>
    t.request("POST", "/directory/import/preview", { session, query: { kind }, rawBody: csvBytes(content) });

  const requestCommit = (
    kind: DirectoryCsvKind,
    content: CsvFileContent,
    planHash: string,
    session: TestSession = admin,
  ): Promise<Response> =>
    t.request("POST", "/directory/import/commit", {
      session,
      query: { kind, planHash },
      rawBody: csvBytes(content),
    });

  async function preview(kind: DirectoryCsvKind, content: CsvFileContent): Promise<DirectoryImportPreview> {
    const res = await requestPreview(kind, content);
    const text = await res.text();
    expect(res.status, text).toBe(200);
    return JSON.parse(text) as DirectoryImportPreview;
  }

  /** Pré-visualiza e confirma o mesmo arquivo. */
  async function importCsv(kind: DirectoryCsvKind, content: CsvFileContent): Promise<DirectoryImportResult> {
    const { planHash } = await preview(kind, content);
    const res = await requestCommit(kind, content, planHash);
    const text = await res.text();
    expect(res.status, text).toBe(200);
    return JSON.parse(text) as DirectoryImportResult;
  }

  return {
    t,
    admin,
    directory,
    actor: { user: admin.user },
    requestPreview,
    requestCommit,
    preview,
    importCsv,
    department: (acronym: string) =>
      directory.listDepartments({ page: 1, pageSize: 100 }).items.find((item) => item.acronym === acronym),
    system: (name: string) =>
      directory.listSystems({ page: 1, pageSize: 100 }).items.find((item) => item.name === name),
    /** Motivos de cada linha recusada, pelo número da linha. */
    rejectedReasons: async (
      kind: DirectoryCsvKind,
      content: CsvFileContent,
    ): Promise<Record<number, string[]>> =>
      Object.fromEntries((await preview(kind, content)).rejected.map(({ line, reasons }) => [line, reasons])),
    /** Tudo o que a importação poderia gravar, para provar que nada mudou. */
    databaseSnapshot: () =>
      ["directory_categories", "directory_departments", "directory_systems", "audit_events"].map((table) =>
        t.db.get().prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
      ),
    directoryEvents: () =>
      t.db
        .get()
        .prepare(
          `SELECT action, outcome, username, ip, item_id, summary FROM audit_events
           WHERE action LIKE 'directory.%' ORDER BY id`,
        )
        .all(),
  };
}

export type DirectoryImportSetup = Awaited<ReturnType<typeof setupDirectoryImport>>;

export async function errorOf(res: Response): Promise<{ status: number } & ErrorBody["error"]> {
  return { status: res.status, ...((await res.json()) as ErrorBody).error };
}
