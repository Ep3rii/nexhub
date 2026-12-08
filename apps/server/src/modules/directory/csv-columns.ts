import type { DirectoryCsvKind, DirectoryKind } from "@nexhub/shared";

/** Colunas do CSV, na ordem do arquivo exportado (contracts/csv-diretorio.md, "Colunas"). */
export const DIRECTORY_CSV_COLUMNS = {
  departments: [
    "sigla",
    "nome",
    "sigla_superior",
    "categoria",
    "telefone",
    "ramal",
    "email",
    "local",
    "horario",
    "responsavel",
    "ordem",
    "ativo",
  ],
  systems: ["nome", "endereco", "categoria", "descricao", "sigla_departamento", "tipo", "ordem", "ativo"],
} as const satisfies Record<DirectoryCsvKind, readonly string[]>;

export type DirectoryCsvColumn<Kind extends DirectoryCsvKind> = (typeof DIRECTORY_CSV_COLUMNS)[Kind][number];
export type DirectoryCsvColumnName = DirectoryCsvColumn<DirectoryCsvKind>;

export const DIRECTORY_CSV_REQUIRED_COLUMNS = {
  departments: ["sigla", "nome"],
  systems: ["nome", "endereco"],
} as const satisfies Record<DirectoryCsvKind, readonly DirectoryCsvColumnName[]>;

/** Coluna que casa a linha com um item existente. */
export const DIRECTORY_CSV_KEY_COLUMN = {
  departments: "sigla",
  systems: "nome",
} as const satisfies Record<DirectoryCsvKind, DirectoryCsvColumnName>;

/** Campo da API gravado por coluna; o nome igual nos dois tipos tem o mesmo campo. */
export const DIRECTORY_CSV_FIELDS = {
  sigla: "acronym",
  nome: "name",
  sigla_superior: "parentId",
  categoria: "categoryId",
  telefone: "phone",
  ramal: "extension",
  email: "email",
  local: "location",
  horario: "hours",
  responsavel: "manager",
  endereco: "url",
  descricao: "description",
  sigla_departamento: "departmentId",
  tipo: "internal",
  ordem: "position",
  ativo: "active",
} as const satisfies Record<DirectoryCsvColumnName, string>;
export type DirectoryCsvField = (typeof DIRECTORY_CSV_FIELDS)[DirectoryCsvColumnName];

/** Colunas com a sigla ou o nome de outro item, gravadas como id. */
export const DIRECTORY_CSV_LINK_COLUMNS = ["sigla_superior", "categoria", "sigla_departamento"] as const;
export type DirectoryCsvLinkColumn = (typeof DIRECTORY_CSV_LINK_COLUMNS)[number];

/** Tipo das categorias de cada arquivo. */
export const DIRECTORY_CSV_CATEGORY_KIND = {
  departments: "department",
  systems: "system",
} as const satisfies Record<DirectoryCsvKind, DirectoryKind>;
