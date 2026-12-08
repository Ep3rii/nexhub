import type { DirectoryCsvKind } from "@nexhub/shared";
import { csvRow } from "../../core/http/csv.ts";
import type { DirectoryCsvColumn } from "./csv-columns.ts";
import { DIRECTORY_CSV_COLUMNS } from "./csv-columns.ts";
import { DIRECTORY_CSV_FILE_KINDS, type DirectoryCsvFile, directoryCsvContent } from "./csv-file.ts";

const DEPARTMENT_SAMPLE: Record<DirectoryCsvColumn<"departments">, string> = {
  sigla: "ADM",
  nome: "Administração",
  sigla_superior: "",
  categoria: "Áreas-meio",
  telefone: "(61) 3333-0000",
  ramal: "1234",
  email: "adm@exemplo.org",
  local: "Bloco A, sala 1",
  horario: "8h às 18h",
  responsavel: "",
  ordem: "10",
  ativo: "sim",
};

const SYSTEM_SAMPLE: Record<DirectoryCsvColumn<"systems">, string> = {
  nome: "Protocolo",
  endereco: "https://protocolo.exemplo.org",
  categoria: "Atendimento",
  descricao: "Abertura e consulta de processos",
  sigla_departamento: "ADM",
  tipo: "interno",
  ordem: "10",
  ativo: "sim",
};

const SAMPLE_ROWS: Record<DirectoryCsvKind, string> = {
  departments: csvRow(DIRECTORY_CSV_COLUMNS.departments.map((column) => DEPARTMENT_SAMPLE[column])),
  systems: csvRow(DIRECTORY_CSV_COLUMNS.systems.map((column) => SYSTEM_SAMPLE[column])),
};

/** Planilha de exemplo: cabeçalho completo e uma linha fictícia (contracts/csv-diretorio.md). */
export function directoryCsvSample(kind: DirectoryCsvKind): DirectoryCsvFile {
  return {
    fileName: `exemplo-${DIRECTORY_CSV_FILE_KINDS[kind]}.csv`,
    content: directoryCsvContent(kind, [SAMPLE_ROWS[kind]]),
  };
}
