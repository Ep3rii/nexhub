import { DIRECTORY_VISIBILITY_FIELDS } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import type { SessionService } from "../service-contracts.ts";

// T043: registro do módulo `directory` (data-model.md, "Permissões"), `areaUsage` e demanda de
// login.

const AT = "2026-12-02T12:00:00.000Z";

describe("módulo directory: registro", () => {
  it("registra directory.entries e directory.settings como em data-model.md", async () => {
    const t = await createTestApp();
    const entries = t.ctx.resources.get("directory.entries");
    expect(entries).toMatchObject({
      label: "Diretório",
      actions: ["view", "create", "edit", "delete"],
      ownable: false,
      areaScoped: false,
    });
    expect(entries?.adminOnly).toBeFalsy();
    expect(t.ctx.resources.get("directory.settings")).toMatchObject({
      label: "Visibilidade do diretório",
      actions: ["view", "edit"],
      ownable: false,
      areaScoped: false,
      adminOnly: true,
    });
  });

  it("aplica os defaultGrants (Editor com delete: all) e nada em directory.settings", async () => {
    const t = await createTestApp();
    const grants = (seed: string) =>
      t.db
        .get()
        .prepare(
          `SELECT p.resource, p.action, p.scope FROM access_role_permissions p
           JOIN access_roles r ON r.id = p.role_id
           WHERE r.seed_key = ? AND p.resource LIKE 'directory.%' AND p.scope <> 'none'
           ORDER BY p.resource, p.action`,
        )
        .all(seed)
        .map((r) => {
          const row = r as { resource: string; action: string; scope: string };
          return `${row.resource}:${row.action}:${row.scope}`;
        });
    expect(grants("editor")).toEqual([
      "directory.entries:create:all",
      "directory.entries:delete:all",
      "directory.entries:edit:all",
      "directory.entries:view:all",
    ]);
    expect(grants("author")).toEqual([]);
  });

  it("areaUsage conta os departamentos da área e impede excluí-la", async () => {
    const t = await createTestApp();
    const admin = await t.userSession({ role: "admin" });
    const area = (await (
      await t.request("POST", "/areas", { session: admin, body: { name: "TI" } })
    ).json()) as {
      id: number;
    };
    const counts = async () => {
      let n = 0;
      for (const p of t.ctx.providers.areaUsage) n += await p.countItemsInArea(area.id);
      return n;
    };
    expect(await counts()).toBe(0);
    t.db
      .get()
      .prepare(
        "INSERT INTO directory_departments (name, acronym, area_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run("Tecnologia", "TI", area.id, AT, AT);
    t.db
      .get()
      .prepare(
        "INSERT INTO directory_departments (name, acronym, created_at, updated_at) VALUES (?, ?, ?, ?)",
      )
      .run("Sem área", "SA", AT, AT);
    expect(await counts()).toBe(1);
    const del = await t.request("DELETE", `/areas/${area.id}`, { session: admin });
    expect(del.status).toBe(409);
  });

  it("a lista fechada da visibilidade é a mesma no esquema e no banco", async () => {
    const t = await createTestApp();
    const rows = t.db.get().prepare("SELECT entity, field FROM directory_field_visibility").all() as Array<{
      entity: string;
      field: string;
    }>;
    const listed = Object.entries(DIRECTORY_VISIBILITY_FIELDS).flatMap(([entity, fields]) =>
      fields.map((field) => `${entity}.${field}`),
    );
    expect(rows.map((r) => `${r.entity}.${r.field}`).sort()).toEqual(listed.sort());
  });

  it("demanda de login: algum campo com visibilidade login", async () => {
    const t = await createTestApp();
    const sessions = t.ctx.service<SessionService>("auth");
    // semente: tudo public, exceto manager hidden → sem demanda
    expect(sessions.publicLoginAvailable()).toBe(false);
    const set = (v: string) =>
      t.db
        .get()
        .prepare(
          "UPDATE directory_field_visibility SET visibility = ? WHERE entity = 'department' AND field = 'phone'",
        )
        .run(v);
    set("login");
    expect(sessions.publicLoginAvailable()).toBe(true);
    set("hidden");
    expect(sessions.publicLoginAvailable()).toBe(false);
  });
});
