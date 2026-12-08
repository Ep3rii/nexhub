import { createHash } from "node:crypto";
import type { DirectoryImportPlan } from "./csv-import-plan.ts";

/**
 * `planHash` (regra 8): o que a pessoa viu na pré-visualização, mais a `version` de cada item que vai
 * ser atualizado. As recusas entram também, para um arquivo trocado nunca passar pelo conferido.
 */
export function hashDirectoryImportPlan(plan: DirectoryImportPlan): string {
  const content = {
    kind: plan.kind,
    items: plan.items.map(({ line, action, key, values, links, changes, current }) => ({
      line,
      action,
      key,
      values,
      links,
      // um item apagado e criado de novo pode repetir o `id` e a `version`
      changes,
      ...(action === "update" ? { id: current?.id, version: current?.version } : {}),
    })),
    rejected: plan.rejected,
    newCategories: plan.newCategories,
  };
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}
