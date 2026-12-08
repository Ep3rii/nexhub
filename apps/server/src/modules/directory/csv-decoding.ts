import { csvInvalidError } from "./csv-import-errors.ts";

const SAVE_AS_CSV = "Salve a planilha como 'CSV UTF-8 (delimitado por vírgulas)'.";
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** Começo dos formatos binários que costumam chegar renomeados para `.csv`. */
const BINARY_SIGNATURES: readonly Buffer[] = [
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), // xlsx e zip
  Buffer.from("%PDF"),
  Buffer.from("MZ"), // executável do Windows
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), // xls antigo
  Buffer.from([0x89, 0x50, 0x4e, 0x47]), // PNG
  Buffer.from([0xff, 0xd8, 0xff]), // JPEG
];

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const FIRST_PRINTABLE = 0x20;
const DEL = 0x7f;

/** Controles C1 (U+0080 a U+009F): em UTF-8 têm dois bytes, então só aparecem no texto decodificado. */
const C1_CONTROL = /[\u0080-\u009f]/;

function isControlByte(byte: number): boolean {
  if (byte === TAB || byte === LF || byte === CR) return false;
  return byte < FIRST_PRINTABLE || byte === DEL;
}

const notTextError = () => csvInvalidError(`O arquivo não é um CSV de texto. ${SAVE_AS_CSV}`);

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw csvInvalidError(SAVE_AS_CSV);
  }
}

/** Confere que os bytes são texto e devolve o conteúdo sem o BOM (contracts/csv-diretorio.md, "Formato"). */
export function decodeCsvText(bytes: Uint8Array): string {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hasBom = file.subarray(0, UTF8_BOM.length).equals(UTF8_BOM);
  const content = hasBom ? file.subarray(UTF8_BOM.length) : file;
  const isBinary = BINARY_SIGNATURES.some((signature) =>
    content.subarray(0, signature.length).equals(signature),
  );
  if (isBinary || content.some(isControlByte)) throw notTextError();
  const text = decodeUtf8(content);
  if (C1_CONTROL.test(text)) throw notTextError();
  return text;
}
