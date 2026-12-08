import { DIRECTORY_POSITION_MAX, type DirectoryKind } from "@nexhub/shared";
import type { CategoryRow } from "./repo.ts";

/** Posição de uma categoria nova: o fim da ordem do tipo. */
export function nextCategoryPosition(categories: readonly CategoryRow[], kind: DirectoryKind): number {
  const lastPosition = categories
    .filter((row) => row.kind === kind)
    .reduce((highest, row) => Math.max(highest, row.position), -1);
  return Math.min(lastPosition + 1, DIRECTORY_POSITION_MAX);
}
