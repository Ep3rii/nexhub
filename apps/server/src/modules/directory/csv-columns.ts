import type { DirectoryCsvKind } from "@nexhub/shared";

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
