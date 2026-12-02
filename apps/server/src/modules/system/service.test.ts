import { describe, expect, it } from "vitest";
import { DbHandle } from "../../core/db/connection.ts";
import { migrate } from "../../core/db/migrator.ts";
import type { AppError } from "../../core/http/errors.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import { m001 } from "./migrations/001.ts";
import { createJobStateStore, createSettingsService } from "./service.ts";

function setup() {
  const db = new DbHandle({ path: ":memory:" });
  migrate(db.get(), [{ module: "system", migrations: [m001] }]);
  const ctx = { db, clock: () => new Date("2026-12-02T10:00:00Z") } as unknown as CoreContext;
  return { db, settings: createSettingsService(ctx) };
}

describe("settings", () => {
  it("vem com os padrões gravados pela migração", () => {
    const { settings } = setup();
    expect(settings.get("site.name")).toEqual({ value: "Modelo Intranet", version: 1 });
    expect(settings.get("security.params").value.maxAttempts).toBe(5);
    expect(settings.tryGet("backup.keyring")).toBeUndefined();
  });

  it("grava com controle otimista e registra quem alterou", () => {
    const { settings, db } = setup();
    expect(settings.set("site.name", "Intranet ACME", { expectedVersion: 1, updatedBy: 7 })).toBe(2);
    expect(settings.get("site.name")).toEqual({ value: "Intranet ACME", version: 2 });
    expect(db.get().prepare("SELECT updated_by FROM system_settings WHERE key='site.name'").get()).toEqual({
      updated_by: 7,
    });
    try {
      settings.set("site.name", "Outra", { expectedVersion: 1 });
      expect.unreachable();
    } catch (e) {
      expect((e as AppError).reason).toBe("version_mismatch");
    }
  });

  it("valida o valor e recusa chave desconhecida", () => {
    const { settings } = setup();
    expect(() => settings.set("site.name", "")).toThrow();
    expect(() => settings.get("nao.existe" as "site.name")).toThrow(/desconhecida/);
  });

  it("instalador grava sem usuário (updated_by nulo)", () => {
    const { settings, db } = setup();
    settings.set("site.name", "Nome do instalador");
    expect(db.get().prepare("SELECT updated_by FROM system_settings WHERE key='site.name'").get()).toEqual({
      updated_by: null,
    });
  });

  it("persiste jobs.lastRun para o agendador", () => {
    const { settings } = setup();
    const store = createJobStateStore(settings);
    expect(store.load()).toEqual({});
    store.save({ "backup.daily": "2026-12-02" });
    expect(store.load()).toEqual({ "backup.daily": "2026-12-02" });
  });
});
