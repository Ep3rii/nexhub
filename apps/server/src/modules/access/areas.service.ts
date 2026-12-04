import type { AreaDto, AreaPatch } from "@nexhub/shared";
import { AppError } from "../../core/http/errors.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import { foldName } from "./names.ts";
import type { AccessRepo, AreaRow } from "./repo.ts";

/**
 * Áreas (T077, FR-023a/023b, data-model.md `access_areas`). Uma área com itens vinculados (somados
 * pelos provedores `areaUsage` dos módulos) ou citada por alguma permissão não pode ser excluída,
 * só desativada. Desativar não muda nenhuma permissão: o alcance nunca aumenta.
 */

const NAME_TAKEN = "Já existe uma área com esse nome.";

export function toAreaDto(a: AreaRow): AreaDto {
  return { id: a.id, name: a.name, active: a.active === 1, version: a.version };
}

export function createAreasService(ctx: Pick<CoreContext, "clock" | "providers">, repo: AccessRepo) {
  const now = () => ctx.clock().toISOString();

  function load(id: number): AreaRow {
    const a = repo.areaById(id);
    if (!a) throw new AppError("not_found", { message: "Área não encontrada." });
    return a;
  }

  function nameFree(name: string, exceptId?: number) {
    const key = foldName(name);
    const other = repo.listAreas().find((a) => a.id !== exceptId && foldName(a.name) === key);
    if (other) throw new AppError("conflict", { fields: { name: NAME_TAKEN } });
  }

  function unique<T>(fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      if (String(e).includes("UNIQUE")) throw new AppError("conflict", { fields: { name: NAME_TAKEN } });
      throw e;
    }
  }

  return {
    list(): AreaDto[] {
      return repo.listAreas().map(toAreaDto);
    },

    create(name: string): AreaDto {
      nameFree(name);
      return toAreaDto(load(unique(() => repo.insertArea(name, now()))));
    },

    update(id: number, patch: AreaPatch): { before: AreaDto; after: AreaDto } {
      const before = toAreaDto(load(id));
      const { version, ...changes } = patch;
      if (changes.name !== undefined) nameFree(changes.name, id);
      const ok = unique(() => repo.updateArea(id, changes, version, now()));
      if (!ok) throw new AppError("conflict", { reason: "version_mismatch" });
      return { before, after: toAreaDto(load(id)) };
    },

    async delete(id: number): Promise<AreaDto> {
      const area = toAreaDto(load(id));
      let items = 0;
      for (const p of ctx.providers.areaUsage) items += await p.countItemsInArea(id);
      const permissions = repo.permissionsReferencingArea(id);
      if (items > 0 || permissions > 0) {
        const parts = [
          items > 0 ? `${items} ite${items === 1 ? "m vinculado" : "ns vinculados"}` : "",
          permissions > 0 ? `${permissions} permiss${permissions === 1 ? "ão" : "ões"} de perfil` : "",
        ].filter(Boolean);
        throw new AppError("conflict", {
          reason: "area_in_use",
          message: `A área tem ${parts.join(" e ")}. Desative-a em vez de excluir.`,
        });
      }
      repo.deleteArea(id);
      return area;
    },
  };
}

export type AreasService = ReturnType<typeof createAreasService>;
