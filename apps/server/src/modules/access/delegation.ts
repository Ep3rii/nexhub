import type { Action, Scope } from "@mi/shared";

/**
 * Delegação (decisão do checkpoint da US3): quem não é administrador só concede o que já tem.
 * Uma célula da matriz está coberta por uma permissão quando o alcance não é maior
 * (Nenhum < Próprios < Todos) e as áreas cabem nas da permissão ("todas as áreas" cobre tudo).
 */

export interface Cell {
  resource: string;
  action: Action;
  scope: Scope;
  allAreas: boolean;
  areaIds: readonly number[];
}

const RANK: Record<Scope, number> = { none: 0, own: 1, all: 2 };

/** `cell` cabe inteiramente em alguma das permissões `held`? */
export function covers(held: readonly Cell[], cell: Cell): boolean {
  if (cell.scope === "none") return true;
  const g = held.find((h) => h.resource === cell.resource && h.action === cell.action);
  if (!g || RANK[g.scope] < RANK[cell.scope]) return false;
  if (g.allAreas) return true;
  if (cell.allAreas) return false;
  return cell.areaIds.every((a) => g.areaIds.includes(a));
}

/**
 * Células de `next` que ampliam o que havia em `before` e que `held` não cobre. Reduzir ou
 * manter o que já existia é sempre permitido.
 */
export function uncoveredGrants(
  held: readonly Cell[],
  before: readonly Cell[],
  next: readonly Cell[],
): Cell[] {
  return next.filter((cell) => !covers(before, cell) && !covers(held, cell));
}
