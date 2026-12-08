import { directoryCsvQuerySchema, directoryImportCommitQuerySchema } from "@nexhub/shared";
import type { Context } from "hono";
import { requireSession } from "../../core/http/app.ts";
import type { AppEnv, Router } from "../../core/modules/types.ts";
import type { DirectoryCsvFile } from "./csv-file.ts";
import type { DirectoryImportActor } from "./csv-import.service.ts";
import { directoryCsvSample } from "./csv-sample.ts";
import { readCsvUpload } from "./csv-upload.ts";
import type { DirectoryService } from "./service.ts";

type C = Context<AppEnv>;

const VIEW = { access: { resource: "directory.entries", action: "view" } } as const;
/** O serviço exige também `create` e `edit`, conforme o plano (contracts/csv-diretorio.md, regra 10). */
const IMPORT = { ...VIEW, streamingBody: true } as const;

const importActorOf = (c: C): DirectoryImportActor => ({ session: requireSession(c), ip: c.get("ip") });

function csvDownload(c: C, file: DirectoryCsvFile, headers: Record<string, string> = {}): Response {
  return c.body(file.content, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${file.fileName}"`,
    "Cache-Control": "no-store",
    ...headers,
  });
}

/** Rotas do CSV do diretório (T131; contracts/api.md, "Diretório"). */
export function directoryCsvRoutes(r: Router, s: DirectoryService): void {
  r.get("/directory/sample.csv", VIEW, (c) =>
    csvDownload(c, directoryCsvSample(directoryCsvQuerySchema.parse(c.req.query()).kind)),
  );

  r.get("/directory/export.csv", VIEW, (c) => {
    const { kind } = directoryCsvQuerySchema.parse(c.req.query());
    const file = s.exportCsv({ user: requireSession(c).user, ip: c.get("ip") }, kind);
    return csvDownload(c, file, { "X-Total-Rows": String(file.rowCount) });
  });

  r.post("/directory/import/preview", IMPORT, async (c) => {
    const { kind } = directoryCsvQuerySchema.parse(c.req.query());
    return c.json(await s.previewImport(importActorOf(c), kind, await readCsvUpload(c.req.raw)));
  });

  r.post("/directory/import/commit", IMPORT, async (c) => {
    const { kind, planHash } = directoryImportCommitQuerySchema.parse(c.req.query());
    return c.json(await s.commitImport(importActorOf(c), kind, await readCsvUpload(c.req.raw), planHash));
  });
}
