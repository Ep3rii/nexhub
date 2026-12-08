/** Um ou mais `'` seguidos de um início de fórmula: o que a exportação e a importação tratam como proteção. */
const QUOTED_FORMULA = /^'+[=+\-@]/;

/**
 * Ida e volta da exportação (contracts/csv-diretorio.md): um texto que já começa com a proteção recebe
 * mais um `'`, para a importação não tirar um `'` que é do próprio texto. A fórmula sem `'` continua
 * protegida por `csvField`.
 */
export function guardQuotedFormula(text: string): string {
  return QUOTED_FORMULA.test(text) ? `'${text}` : text;
}

/** Desfaz a proteção da exportação: tira um `'`, nunca mais de um. */
export function removeFormulaGuard(text: string): string {
  return QUOTED_FORMULA.test(text) ? text.slice(1) : text;
}
