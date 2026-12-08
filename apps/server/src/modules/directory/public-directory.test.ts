import type { PublicDirectory } from "@nexhub/shared/site/directory-public";
import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import { publicDirectory } from "./public-directory.ts";
import { createDirectoryRepo } from "./repo.ts";
import { createDirectoryService } from "./service.ts";

/** Casos da projeção pública em que os dois tipos têm visibilidades diferentes (FR-030, FR-047). */

const SYSTEM_URL = "https://sistema.exemplo.gov.br";

async function setupProjection() {
  const app = await createTestApp();
  const repo = createDirectoryRepo(() => app.db.get());
  return {
    app,
    service: createDirectoryService(app.ctx),
    actor: { user: await app.createUser({ role: "admin" }) },
    setVisibility: (entity: string, field: string, visibility: string) =>
      app.db
        .get()
        .prepare("UPDATE directory_field_visibility SET visibility = ? WHERE entity = ? AND field = ?")
        .run(visibility, entity, field),
    project: (...query: [viewer: "anonymous" | "login", categories?: number[]]): PublicDirectory =>
      publicDirectory(repo, query[0], { categories: query[1] ?? [] }),
  };
}

const namesOf = (items: Array<{ name: string }>): string[] => items.map((item) => item.name);

describe("projeção pública: visibilidade por tipo", () => {
  it("categoria de sistema oculta não sai no item, na lista, na ordem nem no filtro", async () => {
    const { service, actor, setVisibility, project } = await setupProjection();
    const units = service.createCategory(actor, { kind: "department", name: "Unidades" }).id;
    const first = service.createCategory(actor, { kind: "system", name: "SEGREDO 1" }).id;
    const second = service.createCategory(actor, { kind: "system", name: "SEGREDO 2" }).id;
    service.createDepartment(actor, { name: "Gabinete", acronym: "GAB", categoryId: units });
    service.createSystem(actor, { name: "Z", url: SYSTEM_URL, categoryId: first });
    service.createSystem(actor, { name: "A", url: SYSTEM_URL, categoryId: second });
    setVisibility("system", "category", "hidden");

    const body = project("login");
    expect(namesOf(body.systems)).toEqual(["A", "Z"]);
    expect(body.departments[0]?.categoryId).toBe(units);
    expect(namesOf(body.categories)).toEqual(["Unidades"]);
    for (const system of body.systems) expect(system).not.toHaveProperty("categoryId");
    expect(project("login", [first])).toEqual(project("login", [second]));
    expect(namesOf(project("login", [first]).systems)).toEqual(["A", "Z"]);
  });

  it("item ligado a uma categoria do outro tipo sai sem categoria e não a revela", async () => {
    const { app, service, actor, setVisibility, project } = await setupProjection();
    const hidden = service.createCategory(actor, { kind: "department", name: "SEGREDO" }).id;
    service.createSystem(actor, { name: "Protocolo", url: SYSTEM_URL });
    // o serviço recusa esse vínculo; só um banco alterado por fora chega aqui
    app.db.get().prepare("UPDATE directory_systems SET category_id = ?").run(hidden);
    setVisibility("department", "category", "hidden");

    const body = project("login");
    expect(namesOf(body.systems)).toEqual(["Protocolo"]);
    expect(body.systems[0]).not.toHaveProperty("categoryId");
    expect(body.categories).toEqual([]);
    expect(project("login", [hidden]).systems).toEqual([]);
  });

  it("sigla só com login: a do departamento vinculado segue a mesma regra", async () => {
    const { service, actor, setVisibility, project } = await setupProjection();
    const parentId = service.createDepartment(actor, { name: "Gabinete", acronym: "SIGLA1" }).id;
    service.createDepartment(actor, { name: "Apoio", acronym: "SIGLA2", parentId });
    service.createSystem(actor, { name: "Protocolo", url: SYSTEM_URL, departmentId: parentId });
    setVisibility("department", "acronym", "login");

    expect(JSON.stringify(project("anonymous"))).not.toContain("SIGLA");
    const logged = project("login");
    expect(logged.departments[0]?.parent?.acronym).toBe("SIGLA1");
    expect(logged.systems[0]?.department?.acronym).toBe("SIGLA1");
  });

  it("categorias: departamentos antes de sistemas, depois position", async () => {
    const { service, actor, project } = await setupProjection();
    const system = service.createCategory(actor, { kind: "system", name: "Sistemas" }).id;
    const first = service.createCategory(actor, { kind: "department", name: "Primeira" }).id;
    const second = service.createCategory(actor, { kind: "department", name: "Segunda" }).id;
    service.createSystem(actor, { name: "Protocolo", url: SYSTEM_URL, categoryId: system });
    service.createDepartment(actor, { name: "Um", acronym: "UM", categoryId: first });
    service.createDepartment(actor, { name: "Dois", acronym: "DOIS", categoryId: second });
    service.reorder(actor, "categories", { kind: "department" }, [second, first]);

    expect(project("anonymous").categories).toEqual([
      { id: second, kind: "department", name: "Segunda", position: 0 },
      { id: first, kind: "department", name: "Primeira", position: 1 },
      { id: system, kind: "system", name: "Sistemas", position: 0 },
    ]);
  });
});
