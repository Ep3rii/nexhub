import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import { createDirectoryService } from "./service.ts";

/** Conteúdo dos registros de auditoria do diretório (FR-035): ação, item, IP e resumo. */

async function setupAudit() {
  const app = await createTestApp();
  return {
    service: createDirectoryService(app.ctx),
    actor: { user: await app.createUser({ role: "admin" }), ip: "10.0.0.7" },
    auditEvents: () =>
      (
        app.db
          .get()
          .prepare(
            "SELECT action, item_id, ip, summary FROM audit_events WHERE resource = 'directory.entries' ORDER BY id",
          )
          .all() as Array<{ action: string; item_id: string; ip: string | null; summary: string }>
      ).map((event) => ({ ...event, summary: JSON.parse(event.summary) as unknown })),
  };
}

describe("diretório: conteúdo da auditoria", () => {
  it("categoria: criar, renomear e excluir; a ordem começa do zero em cada tipo", async () => {
    const { service, actor, auditEvents } = await setupAudit();
    service.createCategory(actor, { kind: "department", name: "Unidades" });
    const { id } = service.createCategory(actor, { kind: "system", name: "Antes" });
    expect(service.listCategories("system").items[0]?.position).toBe(0);
    service.updateCategory(actor, id, { name: "Depois", version: 1 });
    service.deleteCategory(actor, id, 2);

    const common = { item_id: String(id), ip: "10.0.0.7" };
    expect(auditEvents().slice(1)).toEqual([
      { ...common, action: "directory.category.create", summary: { tipo: "system", nome: "Antes" } },
      {
        ...common,
        action: "directory.category.update",
        summary: { tipo: "system", alteracoes: { nome: { de: "Antes", para: "Depois" } } },
      },
      { ...common, action: "directory.category.delete", summary: { tipo: "system", nome: "Depois" } },
    ]);
  });

  it("sistema e departamento: só o que mudou, com o vínculo pela sigla, e a exclusão", async () => {
    const { service, actor, auditEvents } = await setupAudit();
    const department = service.createDepartment(actor, { name: "Gabinete", acronym: "GAB" }).id;
    const system = service.createSystem(actor, { name: "Protocolo", url: "https://a.gov.br" }).id;
    service.updateSystem(actor, system, { departmentId: department, internal: false, version: 1 });
    service.deleteSystem(actor, system, 2);
    service.deleteDepartment(actor, department, 1);

    const ip = "10.0.0.7";
    expect(auditEvents().slice(2)).toEqual([
      {
        action: "directory.system.update",
        item_id: String(system),
        ip,
        summary: {
          nome: "Protocolo",
          alteracoes: { department: { de: null, para: "GAB" }, internal: { de: true, para: false } },
        },
      },
      { action: "directory.system.delete", item_id: String(system), ip, summary: { nome: "Protocolo" } },
      { action: "directory.department.delete", item_id: String(department), ip, summary: { sigla: "GAB" } },
    ]);
  });
});
