/**
 * Comparação das chaves únicas. O `COLLATE NOCASE` do SQLite só ignora maiúsculas em ASCII
 * ("Ç" ≠ "ç"); aqui valem também as letras acentuadas. Acentos continuam distintos.
 */
export function foldUniqueKey(text: string): string {
  return text.normalize("NFC").trim().toLocaleLowerCase("pt-BR");
}

/** Texto da busca do painel: sem acentos e em minúsculas. */
export function foldSearchText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
}
