import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import type { AccessService } from "../service-contracts.ts";

// T015: AccessService.areaExists / listActiveAreas / displayNames (fase 002).

async function setup() {
  const t = await createTestApp();
  return { t, access: t.ctx.service<AccessService>("access") };
}

describe("AccessService — consultas para outros módulos", () => {
  it("areaExists: ativa ou inativa existe; id inexistente ou inválido não", async () => {
    const { t, access } = await setup();
    const a = t.createArea("Comunicação");
    const b = t.createArea("Arquivo");
    t.db.get().prepare("UPDATE access_areas SET active = 0 WHERE id = ?").run(b);
    expect(access.areaExists(a)).toBe(true);
    expect(access.areaExists(b)).toBe(true);
    expect(access.areaExists(9999)).toBe(false);
    expect(access.areaExists(0)).toBe(false);
    expect(access.areaExists(1.5)).toBe(false);
  });

  it("listActiveAreas: só as ativas, com id e nome, em ordem de nome (pt-BR)", async () => {
    const { t, access } = await setup();
    const rh = t.createArea("RH");
    const com = t.createArea("Comunicação");
    const arq = t.createArea("Arquivo");
    const eng = t.createArea("Écologia");
    t.db.get().prepare("UPDATE access_areas SET active = 0 WHERE id = ?").run(arq);
    expect(access.listActiveAreas()).toEqual([
      { id: com, name: "Comunicação" },
      { id: eng, name: "Écologia" },
      { id: rh, name: "RH" },
    ]);
  });

  it("displayNames: inclui desativados, ignora inexistentes e repetidos", async () => {
    const { t, access } = await setup();
    const u1 = await t.createUser({ role: [] });
    const u2 = await t.createUser({ role: [] });
    t.db.get().prepare("UPDATE access_users SET status = 'disabled' WHERE id = ?").run(u2.id);
    const names = access.displayNames([u1.id, u2.id, u1.id, 424242, -1]);
    expect(names).toEqual(
      new Map([
        [u1.id, u1.displayName],
        [u2.id, u2.displayName],
      ]),
    );
    // o usuário desativado não tem sessão nem AuthUser, mas o nome continua legível
    expect(access.getAuthUser(u2.id)).toBeNull();
    expect(access.displayNames([]).size).toBe(0);
  });

  it("displayNames: listas grandes (acima do lote) funcionam", async () => {
    const { t, access } = await setup();
    const u = await t.createUser({ role: [] });
    const ids = [u.id, ...Array.from({ length: 1200 }, (_, i) => 100_000 + i)];
    expect(access.displayNames(ids).get(u.id)).toBe(u.displayName);
  });
});
