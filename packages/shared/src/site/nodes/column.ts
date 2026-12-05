import { z } from "zod";
import { defineNode } from "./define.ts";

/** Column (v1): sem props; só como filho direto de `Section` (contracts/blocks.md, "Column"). */

export const columnPropsSchema = z.object({}).strict();
export type ColumnProps = z.output<typeof columnPropsSchema>;

export const columnNode = defineNode<ColumnProps>({
  type: "Column",
  label: "Coluna",
  version: 1,
  container: "column",
  props: columnPropsSchema,
  scopes: { page: true, header: true, footer: true },
  root: false,
  nested: false,
  textBearing: () => false,
  incomplete: () => [],
  defaultProps: () => ({}),
  exampleProps: () => ({}),
});
