import type { DepartmentRow, SystemRow } from "./repo.ts";

// Os vínculos saem pela sigla ou pelo nome, e não pelo id, para o registro ser legível.

export function departmentAuditFields(row: DepartmentRow): Record<string, unknown> {
  return {
    name: row.name,
    acronym: row.acronym,
    parent: row.parent_acronym,
    category: row.category_name,
    areaId: row.area_id,
    phone: row.phone,
    extension: row.extension,
    email: row.email,
    location: row.location,
    hours: row.hours,
    manager: row.manager,
    position: row.position,
    active: row.active === 1,
  };
}

export function systemAuditFields(row: SystemRow): Record<string, unknown> {
  return {
    name: row.name,
    url: row.url,
    category: row.category_name,
    description: row.description,
    department: row.department_acronym,
    internal: row.internal === 1,
    position: row.position,
    active: row.active === 1,
  };
}
