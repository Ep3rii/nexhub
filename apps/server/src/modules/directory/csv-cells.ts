import type { DirectoryCsvColumn } from "./csv-columns.ts";
import type { DepartmentRow, SystemRow } from "./repo.ts";

/** Valor de cada coluna; `null` = célula vazia. */
type DirectoryCsvCells<Column extends string> = Record<Column, string | null>;

const activeCell = (active: 0 | 1): string => (active === 1 ? "sim" : "não");

/** A área de permissão fica fora do CSV: só o painel a define (FR-027). */
export function departmentCsvCells(row: DepartmentRow): DirectoryCsvCells<DirectoryCsvColumn<"departments">> {
  return {
    sigla: row.acronym,
    nome: row.name,
    sigla_superior: row.parent_acronym,
    categoria: row.category_name,
    telefone: row.phone,
    ramal: row.extension,
    email: row.email,
    local: row.location,
    horario: row.hours,
    responsavel: row.manager,
    ordem: String(row.position),
    ativo: activeCell(row.active),
  };
}

export function systemCsvCells(row: SystemRow): DirectoryCsvCells<DirectoryCsvColumn<"systems">> {
  return {
    nome: row.name,
    endereco: row.url,
    categoria: row.category_name,
    descricao: row.description,
    sigla_departamento: row.department_acronym,
    tipo: row.internal === 1 ? "interno" : "externo",
    ordem: String(row.position),
    ativo: activeCell(row.active),
  };
}
