import type { Action, Scope } from "@nexhub/shared";
import { AppError } from "../../core/http/errors.ts";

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

// ---------------------------------------------------------------- política

/** Quem age, do ponto de vista da delegação. */
export interface Delegator {
  id: number;
  isAdmin: boolean;
  roleId: number;
  grants: readonly Cell[];
}

const forbidden = (message: string) => new AppError("forbidden", { message });

/**
 * Regras de delegação num lugar só (decisão do checkpoint da US3 e revisão T114). Quem é
 * administrador passa direto; os demais:
 * - não alteram o próprio perfil nem trocam o próprio perfil;
 * - só atribuem perfis cujas permissões estão todas cobertas pelas suas;
 * - só administram contas cujo perfil está coberto pelas suas;
 * - num perfil, só ampliam uma célula até o que eles mesmos têm (reduzir é sempre permitido).
 */
export function delegationPolicy(grantsForRole: (roleId: number) => readonly Cell[]) {
  const coversRole = (actor: Delegator, roleId: number) =>
    uncoveredGrants(actor.grants, [], grantsForRole(roleId)).length === 0;

  return {
    /** Atribuir `roleId` a uma conta nova (`targetUserId` nulo) ou existente. */
    assertCanAssignRole(actor: Delegator, roleId: number, targetUserId: number | null): void {
      if (actor.isAdmin) return;
      if (targetUserId === actor.id) {
        throw forbidden("Você não pode trocar o seu próprio perfil. Peça a um administrador.");
      }
      if (!coversRole(actor, roleId)) {
        throw forbidden("Você só pode atribuir perfis com permissões que você também tem.");
      }
    },

    /** Alterar, desativar, excluir ou redefinir a senha de uma conta. */
    assertCanManageUser(actor: Delegator, user: { id: number; roleId: number }): void {
      if (actor.isAdmin || user.id === actor.id) return;
      if (!coversRole(actor, user.roleId)) {
        throw forbidden("Esta conta tem permissões que você não tem; só um administrador pode alterá-la.");
      }
    },

    /** Substituir a matriz de um perfil (`labelOf` dá o nome da célula na mensagem). */
    assertCanEditRole(
      actor: Delegator,
      roleId: number,
      before: readonly Cell[],
      next: readonly Cell[],
      labelOf: (cell: Cell) => string,
    ): void {
      if (actor.isAdmin) return;
      if (actor.roleId === roleId) {
        throw forbidden("Você não pode alterar o seu próprio perfil. Peça a um administrador.");
      }
      const wider = uncoveredGrants(actor.grants, before, next);
      if (wider.length > 0) {
        throw forbidden(
          `Você só pode conceder permissões que você também tem. Fora do seu alcance: ${wider.map(labelOf).join("; ")}.`,
        );
      }
    },
  };
}
export type DelegationPolicy = ReturnType<typeof delegationPolicy>;
