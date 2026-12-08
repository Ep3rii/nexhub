import type {
  PublicDepartment,
  PublicDepartmentRef,
  PublicDirectory,
  PublicSystem,
} from "@nexhub/shared/site/directory-public";
import { isEmail, isSafeHttpUrl } from "@nexhub/shared/site/link-check";
import type { DepartmentRow, SystemRow } from "./repo.ts";

type VisibleFields = PublicDirectory["visibility"];

const PLAIN_DEPARTMENT_FIELDS = ["phone", "extension", "location", "hours", "manager"] as const;

const isFilled = (text: string | null): text is string => text !== null && text.trim() !== "";

interface LinkedDepartment {
  id: number | null;
  name: string | null;
  acronym: string | null;
  active: 0 | 1 | null;
}

/** Departamento vinculado: só ativo, e com a sigla só se ela é visível. */
function toPublicDepartmentRef(
  linked: LinkedDepartment,
  isAcronymVisible: boolean,
): PublicDepartmentRef | null {
  const { id, name, acronym, active } = linked;
  if (id === null || active !== 1 || !isFilled(name)) return null;
  return isAcronymVisible && isFilled(acronym) ? { id, name, acronym } : { id, name };
}

function publicParent(row: DepartmentRow, visible: VisibleFields): PublicDepartmentRef | null {
  if (!visible.department.parent) return null;
  return toPublicDepartmentRef(
    { id: row.parent_id, name: row.parent_name, acronym: row.parent_acronym, active: row.parent_active },
    visible.department.acronym !== undefined,
  );
}

function publicResponsibleDepartment(row: SystemRow, visible: VisibleFields): PublicDepartmentRef | null {
  if (!visible.system.department) return null;
  return toPublicDepartmentRef(
    {
      id: row.department_id,
      name: row.department_name,
      acronym: row.department_acronym,
      active: row.department_active,
    },
    visible.department.acronym !== undefined,
  );
}

/** Só os campos visíveis e preenchidos; e-mail inválido não sai. */
export function toPublicDepartment(row: DepartmentRow, visible: VisibleFields): PublicDepartment {
  const shown = visible.department;
  const department: PublicDepartment = { id: row.id, name: row.name };
  if (shown.acronym && isFilled(row.acronym)) department.acronym = row.acronym;
  const parent = publicParent(row, visible);
  if (parent) department.parent = parent;
  if (row.category_id !== null) department.categoryId = row.category_id;
  for (const field of PLAIN_DEPARTMENT_FIELDS) {
    const text = row[field];
    if (shown[field] && isFilled(text)) department[field] = text;
  }
  if (shown.email && isEmail(row.email)) department.email = row.email;
  return department;
}

/** Só os campos visíveis e preenchidos; endereço inseguro não sai. */
export function toPublicSystem(row: SystemRow, visible: VisibleFields): PublicSystem {
  const shown = visible.system;
  const system: PublicSystem = { id: row.id, name: row.name };
  if (shown.url && isSafeHttpUrl(row.url)) system.url = row.url;
  if (row.category_id !== null) system.categoryId = row.category_id;
  if (shown.description && isFilled(row.description)) system.description = row.description;
  const department = publicResponsibleDepartment(row, visible);
  if (department) system.department = department;
  if (shown.internal) system.internal = row.internal === 1;
  return system;
}
