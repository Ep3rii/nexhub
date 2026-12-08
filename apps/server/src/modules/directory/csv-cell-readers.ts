import {
  departmentAcronymSchema,
  departmentEmailSchema,
  departmentExtensionSchema,
  departmentHoursSchema,
  departmentLocationSchema,
  departmentManagerSchema,
  departmentPhoneSchema,
  directoryCategoryNameSchema,
  directoryNameSchema,
  directoryPositionSchema,
  systemDescriptionSchema,
  systemUrlSchema,
} from "@nexhub/shared";
import type { z } from "zod";
import type { DirectoryCsvColumnName } from "./csv-columns.ts";
import { foldUniqueKey, limitCombiningMarks } from "./text-folding.ts";

export type CsvCellValue = string | number | boolean | null;

/** `value` ausente = mantém o valor atual (ou usa o padrão, ao criar). */
export interface CsvCellReading {
  value?: CsvCellValue;
  /** Motivo da recusa, em pt-BR (contracts/csv-diretorio.md, "Motivos de recusa por linha"). */
  problem?: string;
}

type CsvCellReader = (text: string, column: DirectoryCsvColumnName) => CsvCellReading;
type TextSchema = z.ZodType<string | null>;
type InvalidTextMessage = (text: string, column: DirectoryCsvColumnName) => string;

const invalidCharacters: InvalidTextMessage = (_text, column) => `Caracteres não permitidos em ${column}`;

function invalidUrl(text: string): string {
  return /^https?:\/\//.test(text)
    ? "Endereço inválido: use um endereço completo, sem espaços, usuário ou senha"
    : "Endereço precisa começar com http:// ou https://";
}

/** Texto opcional, conferido pelo mesmo esquema do formulário do painel; vazio limpa o campo. */
function optionalText(schema: TextSchema, invalidMessage = invalidCharacters): CsvCellReader {
  return (text, column) => {
    if (text === "") return { value: null };
    const parsed = schema.safeParse(text);
    if (parsed.success) return { value: parsed.data };
    const [issue] = parsed.error.issues;
    if (issue?.code !== "too_big") return { problem: invalidMessage(text, column) };
    return { problem: `Texto acima de ${issue.maximum} caracteres em ${column}` };
  };
}

function requiredText(schema: TextSchema, invalidMessage = invalidCharacters): CsvCellReader {
  const readText = optionalText(schema, invalidMessage);
  return (text, column) =>
    text === "" ? { problem: `Campo obrigatório vazio: ${column}` } : readText(text, column);
}

/** Palavra de uma lista fechada, sem diferenciar maiúsculas; vazio mantém o valor. */
function keyword(values: ReadonlyMap<string, boolean>, expected: string): CsvCellReader {
  return (text, column) => {
    if (text === "") return {};
    const value = values.get(foldUniqueKey(text));
    return value === undefined
      ? { problem: `Valor não reconhecido em ${column}: use ${expected}` }
      : { value };
  };
}

const readPosition: CsvCellReader = (text, column) => {
  if (text === "") return {};
  const parsed = directoryPositionSchema.safeParse(/^\d+$/.test(text) ? Number(text) : undefined);
  return parsed.success
    ? { value: parsed.data }
    : { problem: `Valor não reconhecido em ${column}: use um número inteiro de 0 a 9999` };
};

const ACTIVE_WORDS = new Map([
  ["sim", true],
  ["não", false],
  ["nao", false],
]);
const INTERNAL_WORDS = new Map([
  ["interno", true],
  ["externo", false],
]);

const invalidAcronym = (): string => "Sigla com caracteres não permitidos";

const CELL_READERS: Record<DirectoryCsvColumnName, CsvCellReader> = {
  sigla: requiredText(departmentAcronymSchema, invalidAcronym),
  nome: requiredText(directoryNameSchema),
  sigla_superior: optionalText(departmentAcronymSchema),
  categoria: optionalText(directoryCategoryNameSchema),
  telefone: optionalText(departmentPhoneSchema, () => "Telefone com caracteres não permitidos"),
  ramal: optionalText(departmentExtensionSchema, () => "Ramal com caracteres não permitidos"),
  email: optionalText(departmentEmailSchema, () => "E-mail inválido"),
  local: optionalText(departmentLocationSchema),
  horario: optionalText(departmentHoursSchema),
  responsavel: optionalText(departmentManagerSchema),
  endereco: requiredText(systemUrlSchema, invalidUrl),
  descricao: optionalText(systemDescriptionSchema),
  sigla_departamento: optionalText(departmentAcronymSchema),
  tipo: keyword(INTERNAL_WORDS, "interno ou externo"),
  ordem: readPosition,
  ativo: keyword(ACTIVE_WORDS, "sim ou não"),
};

/** Espaços nas pontas e NFC; o endereço não é normalizado, porque NFC pode mudar o destino do link. */
export function cleanCsvCell(column: DirectoryCsvColumnName, text: string): string {
  return column === "endereco" ? text.trim() : limitCombiningMarks(text.trim()).normalize("NFC");
}

/** Lê uma célula já limpa. */
export function readCsvCell(column: DirectoryCsvColumnName, text: string): CsvCellReading {
  return CELL_READERS[column](text, column);
}
