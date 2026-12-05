import { z } from "zod";
import { spaceSchema } from "../style/style.ts";
import { layoutColumns, SECTION_LAYOUTS, SECTION_WIDTHS, STACK_ON } from "../style/tokens.ts";
import { safeText } from "../text.ts";
import { defineNode } from "./define.ts";

/** Section (v1): linha de colunas (contracts/blocks.md, "Section"; FR-010a, FR-010b). */

export const STACK_NEVER_MESSAGE = "Com 3 ou 4 colunas, as colunas precisam empilhar em telas estreitas.";

export const sectionPropsSchema = z
  .object({
    layout: z.enum(SECTION_LAYOUTS),
    width: z.enum(SECTION_WIDTHS),
    gap: spaceSchema,
    stackOn: z.enum(STACK_ON).default("mobile"),
    mobileOrder: z.array(z.number().int().min(0).max(3)).max(4).optional(),
    label: safeText({ max: 80 }).optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    const n = layoutColumns(p.layout);
    if (p.stackOn === "never" && n > 2)
      ctx.addIssue({ code: "custom", message: STACK_NEVER_MESSAGE, path: ["stackOn"] });
    if (p.mobileOrder && !isPermutation(p.mobileOrder, n))
      ctx.addIssue({
        code: "custom",
        message: `A ordem no celular precisa listar cada uma das ${n} colunas uma vez.`,
        path: ["mobileOrder"],
      });
  });
export type SectionProps = z.output<typeof sectionPropsSchema>;

/** `order` é uma permutação de `0..n-1`. */
export function isPermutation(order: readonly unknown[], n: number): boolean {
  if (order.length !== n) return false;
  const seen = new Set<number>();
  for (const v of order) {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v >= n || seen.has(v)) return false;
    seen.add(v);
  }
  return true;
}

export const sectionNode = defineNode<SectionProps>({
  type: "Section",
  label: "Seção",
  version: 1,
  container: "section",
  props: sectionPropsSchema as unknown as z.ZodType<SectionProps>,
  scopes: { page: true, header: true, footer: true },
  root: true,
  nested: true,
  textBearing: () => false,
  incomplete: () => [],
  defaultProps: () => ({ layout: "1", width: "contained", gap: "4", stackOn: "mobile" }),
  exampleProps: () => ({
    layout: "1-2",
    width: "contained",
    gap: "6",
    stackOn: "mobile",
    mobileOrder: [1, 0],
    label: "Destaques",
  }),
});
