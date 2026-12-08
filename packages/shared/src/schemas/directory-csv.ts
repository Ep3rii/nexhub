import { z } from "zod";

// CSV do diretório (FR-027a; specs/002-site-builder/contracts/csv-diretorio.md): cada arquivo tem um
// tipo só, escolhido em `?kind=`.

export const DIRECTORY_CSV_KINDS = ["departments", "systems"] as const;
export const directoryCsvKindSchema = z.enum(DIRECTORY_CSV_KINDS);
export type DirectoryCsvKind = z.infer<typeof directoryCsvKindSchema>;

export const directoryCsvQuerySchema = z.object({ kind: directoryCsvKindSchema });

/** SHA-256 do plano em hexadecimal: a confirmação só grava o plano que a pessoa viu. */
const planHashSchema = z.string().regex(/^[0-9a-f]{64}$/);

/** `?kind=&planHash=` de `POST /directory/import/commit`. */
export const directoryImportCommitQuerySchema = directoryCsvQuerySchema.extend({ planHash: planHashSchema });

const count = z.number().int().min(0);

export const directoryImportItemSchema = z.object({
  /** Linha como no Excel: o cabeçalho é a 1. */
  line: z.number().int(),
  action: z.enum(["create", "update", "unchanged"]),
  /** Sigla do departamento ou nome do sistema. */
  key: z.string(),
  /** Só em `update`: nomes das colunas do CSV que mudam. */
  changes: z.array(z.string()).optional(),
});
export type DirectoryImportItem = z.infer<typeof directoryImportItemSchema>;

export const directoryImportRejectionSchema = z.object({
  line: z.number().int(),
  key: z.string().optional(),
  reasons: z.array(z.string()),
});
export type DirectoryImportRejection = z.infer<typeof directoryImportRejectionSchema>;

/** Resposta de `POST /directory/import/preview`; nada é gravado. */
export const directoryImportPreviewSchema = z.object({
  totals: z.object({ rows: count, create: count, update: count, unchanged: count, rejected: count }),
  categoriesToCreate: z.array(z.string()),
  items: z.array(directoryImportItemSchema),
  rejected: z.array(directoryImportRejectionSchema),
  planHash: planHashSchema,
});
export type DirectoryImportPreview = z.infer<typeof directoryImportPreviewSchema>;

/** Resposta de `POST /directory/import/commit`. */
export const directoryImportResultSchema = z.object({
  created: count,
  updated: count,
  rejected: count,
  categoriesCreated: count,
});
export type DirectoryImportResult = z.infer<typeof directoryImportResultSchema>;
