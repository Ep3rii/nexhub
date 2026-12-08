/**
 * Comparação das chaves únicas. O `COLLATE NOCASE` do SQLite só ignora maiúsculas em ASCII
 * ("Ç" ≠ "ç"); aqui valem também as letras acentuadas. Acentos continuam distintos.
 */
export function foldUniqueKey(text: string): string {
  return text.normalize("NFC").trim().toLocaleLowerCase("pt-BR");
}

/** Maior que qualquer campo normalizado do diretório (500): o texto cortado continua longo demais para ser aceito. */
const MAX_COMBINING_MARKS_IN_A_ROW = 512;

/**
 * Corta sequências enormes de acentos combinantes antes de `normalize`, que leva tempo quadrático para
 * ordená-las: 300 KB delas param o servidor por dezenas de segundos.
 */
export function limitCombiningMarks(text: string): string {
  return text.replace(/\p{M}+/gu, (marks) => marks.slice(0, MAX_COMBINING_MARKS_IN_A_ROW));
}

/** Texto da busca do painel: sem acentos e em minúsculas. */
export function foldSearchText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
}
