import type { DepartmentDto, DirectoryCategoryDto, SystemDto } from "@nexhub/shared";
import type { DirectoryListedRow } from "./display-order.ts";
import type { CategoryRow, DepartmentRow, SystemRow } from "./repo.ts";

function toCategoryRef(
  row: Pick<DirectoryListedRow, "category_id" | "category_name">,
): DepartmentDto["category"] {
  return row.category_id === null ? null : { id: row.category_id, name: row.category_name ?? "" };
}

function toDepartmentRef(
  id: number | null,
  name: string | null,
  acronym: string | null,
): DepartmentDto["parent"] {
  return id === null ? null : { id, name: name ?? "", acronym: acronym ?? "" };
}

export function toCategoryDto(row: CategoryRow): DirectoryCategoryDto {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    position: row.position,
    itemCount: row.item_count,
    version: row.version,
  };
}

export function toDepartmentDto(row: DepartmentRow): DepartmentDto {
  return {
    id: row.id,
    name: row.name,
    acronym: row.acronym,
    parentId: row.parent_id,
    parent: toDepartmentRef(row.parent_id, row.parent_name, row.parent_acronym),
    categoryId: row.category_id,
    category: toCategoryRef(row),
    areaId: row.area_id,
    phone: row.phone,
    extension: row.extension,
    email: row.email,
    location: row.location,
    hours: row.hours,
    manager: row.manager,
    position: row.position,
    active: row.active === 1,
    childCount: row.child_count,
    systemCount: row.system_count,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toSystemDto(row: SystemRow): SystemDto {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    categoryId: row.category_id,
    category: toCategoryRef(row),
    description: row.description,
    departmentId: row.department_id,
    department: toDepartmentRef(row.department_id, row.department_name, row.department_acronym),
    internal: row.internal === 1,
    position: row.position,
    active: row.active === 1,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
