import { z } from "zod";

// CSV do diretório (FR-027a; specs/002-site-builder/contracts/csv-diretorio.md): cada arquivo tem um
// tipo só, escolhido em `?kind=`.

export const DIRECTORY_CSV_KINDS = ["departments", "systems"] as const;
export const directoryCsvKindSchema = z.enum(DIRECTORY_CSV_KINDS);
export type DirectoryCsvKind = z.infer<typeof directoryCsvKindSchema>;

export const directoryCsvQuerySchema = z.object({ kind: directoryCsvKindSchema });
