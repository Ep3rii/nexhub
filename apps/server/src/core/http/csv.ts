/**
 * Partes genéricas de CSV (research da 002, "Divisão em módulos"; contracts/csv-diretorio.md):
 * escrita com `;`, BOM e proteção contra fórmulas, e o leitor RFC 4180. O núcleo não conhece
 * colunas de nenhum módulo; quem monta as linhas é o módulo (`csvLine` da auditoria, diretório).
 */

/** BOM UTF-8: o Excel abre a planilha com acentos corretos. */
export const CSV_BOM = String.fromCharCode(0xfeff);
/** Fim de linha da exportação (a importação aceita CRLF e LF). */
export const CSV_EOL = "\r\n";
export const CSV_SEPARATOR = ";";

/** Campo de CSV com `;`: aspas quando preciso e proteção contra fórmulas (CSV injection). */
export function csvField(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[;"\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

/** Uma linha (sem o fim de linha): cada campo passa por `csvField`. */
export function csvRow(fields: readonly string[]): string {
  return fields.map(csvField).join(CSV_SEPARATOR);
}

export interface CsvRecord {
  /** Linha física em que o registro começa (1 = cabeçalho, como no Excel). */
  line: number;
  fields: string[];
  /** Algum campo entre aspas tinha quebra de linha (o diretório recusa a linha). */
  hasLineBreak: boolean;
  /** Texto depois da aspa de fechamento de um campo (fora da RFC 4180): mantido, mas sinalizado. */
  malformed: boolean;
}

export class CsvSyntaxError extends Error {
  /** Linha física em que o problema começa. */
  readonly line: number;
  constructor(message: string, line: number) {
    super(message);
    this.name = "CsvSyntaxError";
    this.line = line;
  }
}

/**
 * Leitor RFC 4180 com separador configurável (padrão `;`). Tira o BOM inicial, aceita CRLF e LF
 * (e CR sozinho) e ignora linhas em branco (também as só com separadores). Aspas sem fechamento até o fim do texto →
 * `CsvSyntaxError` com a linha em que o campo começou.
 */
export function parseCsv(text: string, separator: string = CSV_SEPARATOR): CsvRecord[] {
  if (separator.length !== 1 || separator === '"' || separator === "\r" || separator === "\n") {
    throw new Error("Separador de CSV inválido");
  }
  const src = text.startsWith(CSV_BOM) ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let line = 1;
  let i = 0;
  const n = src.length;

  while (i < n) {
    const start = line;
    const fields: string[] = [];
    let hasLineBreak = false;
    let malformed = false;
    let endOfRecord = false;
    while (!endOfRecord) {
      let field = "";
      if (src[i] === '"') {
        const openLine = line;
        i++;
        for (;;) {
          if (i >= n) throw new CsvSyntaxError("Aspas sem fechamento.", openLine);
          const ch = src[i] as string;
          if (ch === '"') {
            if (src[i + 1] === '"') {
              field += '"';
              i += 2;
              continue;
            }
            i++;
            break;
          }
          if (ch === "\r" || ch === "\n") {
            hasLineBreak = true;
            line++;
            if (ch === "\r" && src[i + 1] === "\n") {
              field += "\r\n";
              i += 2;
              continue;
            }
          }
          field += ch;
          i++;
        }
        // depois da aspa de fechamento: separador, fim de linha ou fim do texto
        while (i < n && src[i] !== separator && src[i] !== "\r" && src[i] !== "\n") {
          malformed = true;
          field += src[i];
          i++;
        }
      } else {
        while (i < n && src[i] !== separator && src[i] !== "\r" && src[i] !== "\n") {
          field += src[i];
          i++;
        }
      }
      fields.push(field);
      if (i >= n) {
        endOfRecord = true;
      } else if (src[i] === separator) {
        i++;
        if (i >= n) {
          fields.push("");
          endOfRecord = true;
        }
      } else {
        // \r\n, \n ou \r
        i += src[i] === "\r" && src[i + 1] === "\n" ? 2 : 1;
        line++;
        endOfRecord = true;
      }
    }
    // linha em branco, inclusive a que o Excel grava só com separadores (";;;")
    const blank = fields.every((f) => f === "");
    if (!blank) records.push({ line: start, fields, hasLineBreak, malformed });
  }
  return records;
}
