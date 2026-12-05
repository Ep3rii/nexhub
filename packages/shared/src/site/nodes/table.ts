import { z } from "zod";
import { type Link, linkSchema } from "../link.ts";
import { safeText } from "../text.ts";
import { defineNode } from "./define.ts";

/** Table (v1): só texto simples e links, até 8 colunas e 100 linhas (contracts/blocks.md, "Table"; FR-008a). */

export const TABLE_LIMITS = { columns: 8, rows: 100, caption: 200, header: 120, cell: 500 } as const;

const cellSchema = z
  .object({ text: safeText({ max: TABLE_LIMITS.cell }), link: linkSchema.optional() })
  .strict();

export const tableSchema = z
  .object({
    v: z.literal(1),
    caption: safeText({ max: TABLE_LIMITS.caption }),
    header: z
      .array(safeText({ max: TABLE_LIMITS.header }))
      .min(1, "A tabela precisa de ao menos uma coluna.")
      .max(TABLE_LIMITS.columns, `Use no máximo ${TABLE_LIMITS.columns} colunas.`),
    rows: z.array(z.array(cellSchema)).max(TABLE_LIMITS.rows, `Use no máximo ${TABLE_LIMITS.rows} linhas.`),
    rowHeaders: z.boolean().default(false),
  })
  .strict()
  .superRefine((t, ctx) => {
    t.rows.forEach((row, i) => {
      if (row.length !== t.header.length)
        ctx.addIssue({
          code: "custom",
          message: `A linha ${i + 1} precisa ter ${t.header.length} células.`,
          path: ["rows", i],
        });
    });
  });

export type TableCell = { text: string; link?: Link };
export type TableData = { v: 1; caption: string; header: string[]; rows: TableCell[][]; rowHeaders: boolean };
export type TableProps = { table: TableData };

export const tablePropsSchema = z.object({ table: tableSchema }).strict();

export const tableNode = defineNode<TableProps>({
  type: "Table",
  label: "Tabela",
  version: 1,
  container: false,
  props: tablePropsSchema as unknown as z.ZodType<TableProps>,
  scopes: { page: true, header: false, footer: false },
  root: true,
  nested: true,
  textBearing: () => true,
  incomplete: (p) =>
    p.table.caption.trim() === ""
      ? [{ field: "props.table.caption", message: "Escreva a legenda da tabela." }]
      : [],
  links: (p) => p.table.rows.flatMap((row) => row.flatMap((c) => (c.link ? [c.link] : []))),
  defaultProps: () => ({
    table: { v: 1, caption: "", header: ["Coluna 1", "Coluna 2"], rows: [], rowHeaders: false },
  }),
  exampleProps: () => ({
    table: {
      v: 1,
      caption: "Ramais",
      header: ["Setor", "Ramal"],
      rows: [[{ text: "RH", link: { kind: "page", pageId: 3 } }, { text: "1234" }]],
      rowHeaders: true,
    },
  }),
});
