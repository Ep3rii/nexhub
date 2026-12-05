import { z } from "zod";
import { spaceSchema } from "../style/style.ts";
import { safeText } from "../text.ts";
import { defineNode } from "./define.ts";

/** Grid (v1): grade com colunas por tamanho de tela, até 48 filhos (contracts/blocks.md, "Grid"). */

export const GRID_MAX_CHILDREN = 48;

export const gridPropsSchema = z
  .object({
    columns: z
      .object({
        desktop: z.number().int().min(1).max(4),
        tablet: z.number().int().min(1).max(3),
        mobile: z.number().int().min(1).max(2),
      })
      .strict(),
    gap: spaceSchema,
    label: safeText({ max: 80 }).optional(),
  })
  .strict();
export type GridProps = z.output<typeof gridPropsSchema>;

export const gridNode = defineNode<GridProps>({
  type: "Grid",
  label: "Grade",
  version: 1,
  container: "grid",
  props: gridPropsSchema as unknown as z.ZodType<GridProps>,
  scopes: { page: true, header: false, footer: false },
  root: true,
  nested: true,
  textBearing: () => false,
  incomplete: () => [],
  defaultProps: () => ({ columns: { desktop: 3, tablet: 2, mobile: 1 }, gap: "4" }),
  exampleProps: () => ({ columns: { desktop: 4, tablet: 2, mobile: 1 }, gap: "6", label: "Serviços" }),
});
