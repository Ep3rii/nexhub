import { z } from "zod";

/**
 * Textos dos documentos do site (contracts/blocks.md, "Documento"): passam por NFC e não aceitam
 * caracteres de controle (C0, DEL, C1), separadores de linha Unicode nem marcas invisíveis de
 * direção; `\n` só onde o campo permite (`multiline`). Uso: servidor e editor (traz o Zod).
 */

// Sem `\n` (tratado à parte), sem TAB e sem CR.
// biome-ignore lint/suspicious/noControlCharactersInRegex: recusar caracteres de controle é o objetivo
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

export function hasForbiddenChars(value: string, multiline = false): boolean {
  return CONTROL.test(value) || (!multiline && value.includes("\n"));
}

export interface SafeTextOptions {
  min?: number;
  max: number;
  multiline?: boolean;
}

/** String normalizada em NFC, com limites de tamanho (em unidades UTF-16) e sem controles. */
export function safeText({ min = 0, max, multiline = false }: SafeTextOptions) {
  return z
    .string()
    .transform((s) => s.normalize("NFC"))
    .pipe(
      z
        .string()
        .min(min, min <= 1 ? "Preencha este campo." : `Use no mínimo ${min} caracteres.`)
        .max(max, `Use no máximo ${max} caracteres.`)
        .refine(
          (s) => !hasForbiddenChars(s, multiline),
          multiline
            ? "Caracteres de controle não são permitidos."
            : "Use uma só linha, sem caracteres de controle.",
        ),
    );
}

/** Chaves recusadas em qualquer nível (contracts/blocks.md, "Documento"). */
export const FORBIDDEN_KEYS: readonly string[] = Object.freeze(["__proto__", "constructor", "prototype"]);

/** Caminho da primeira chave proibida encontrada em `value` (ou `null`). */
export function findForbiddenKey(value: unknown, path = ""): string | null {
  if (typeof value !== "object" || value === null) return null;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const found = findForbiddenKey(value[i], `${path}[${i}]`);
      if (found !== null) return found;
    }
    return null;
  }
  for (const key of Object.keys(value)) {
    const here = path ? `${path}.${key}` : key;
    if (FORBIDDEN_KEYS.includes(key)) return here;
    const found = findForbiddenKey((value as Record<string, unknown>)[key], here);
    if (found !== null) return found;
  }
  return null;
}
