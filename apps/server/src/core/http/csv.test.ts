import { describe, expect, it } from "vitest";
import { CSV_BOM, CSV_EOL, CsvSyntaxError, csvField, csvRow, parseCsv } from "./csv.ts";

// T016: CSV genérico do núcleo (contracts/csv-diretorio.md, "Formato" e "Exportação").

describe("csvField", () => {
  it.each([
    ["simples", "simples"],
    ["", ""],
    ["a;b", '"a;b"'],
    ['diz "oi"', '"diz ""oi"""'],
    ["linha\nnova", '"linha\nnova"'],
    ["=SOMA(A1)", "'=SOMA(A1)"],
    ["+55 11", "'+55 11"],
    ["-1", "'-1"],
    ["@cmd", "'@cmd"],
    ["\tx", "'\tx"],
    ["\rx", '"\'\rx"'],
    ['=1;"x"', '"\'=1;""x"""'],
    ["meio=ok", "meio=ok"],
  ])("%j → %j", (input, out) => expect(csvField(input)).toBe(out));
});

describe("csvRow", () => {
  it("junta com ; e protege cada campo, sem fim de linha", () => {
    expect(csvRow(["RH", "=1+1", "a;b", ""])).toBe('RH;\'=1+1;"a;b";');
    expect(csvRow([])).toBe("");
  });

  it("constantes de BOM e CRLF", () => {
    expect(CSV_BOM.charCodeAt(0)).toBe(0xfeff);
    expect(CSV_BOM).toHaveLength(1);
    expect(CSV_EOL).toBe("\r\n");
  });
});

describe("parseCsv", () => {
  it("tira o BOM, aceita CRLF e LF e numera as linhas como o Excel", () => {
    const recs = parseCsv(`${CSV_BOM}sigla;nome\r\nRH;Recursos\nTI;Tecnologia\r\n`);
    expect(recs).toEqual([
      { line: 1, fields: ["sigla", "nome"], hasLineBreak: false, malformed: false },
      { line: 2, fields: ["RH", "Recursos"], hasLineBreak: false, malformed: false },
      { line: 3, fields: ["TI", "Tecnologia"], hasLineBreak: false, malformed: false },
    ]);
  });

  it("aspas RFC 4180: separador, aspas duplicadas e campos vazios", () => {
    const [r] = parseCsv('"a;b";"diz ""oi""";;""');
    expect(r?.fields).toEqual(["a;b", 'diz "oi"', "", ""]);
    expect(parseCsv("a;b;")[0]?.fields).toEqual(["a", "b", ""]);
  });

  it("ignora linhas em branco (inclusive só com separadores) sem perder a numeração", () => {
    const recs = parseCsv("h1;h2\n\n;;\r\nx;y\n\n");
    expect(recs.map((r) => [r.line, r.fields])).toEqual([
      [1, ["h1", "h2"]],
      [4, ["x", "y"]],
    ]);
  });

  it("quebra de linha dentro de aspas é lida e sinalizada; a numeração segue as linhas físicas", () => {
    const recs = parseCsv('h\n"um\r\ndois";x\nfim');
    expect(recs[1]).toEqual({ line: 2, fields: ["um\r\ndois", "x"], hasLineBreak: true, malformed: false });
    expect(recs[2]).toMatchObject({ line: 4, fields: ["fim"], hasLineBreak: false });
  });

  it("aspas sem fechamento → CsvSyntaxError com a linha", () => {
    let err: unknown;
    try {
      parseCsv('h\nok\n"aberto;x\ny');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CsvSyntaxError);
    expect((err as CsvSyntaxError).line).toBe(3);
  });

  it("texto depois da aspa de fechamento é mantido e sinalizado", () => {
    const [r] = parseCsv('"a"b;c');
    expect(r).toMatchObject({ fields: ["ab", "c"], malformed: true });
  });

  it("aspas no meio de campo sem aspas são literais", () => {
    expect(parseCsv('a"b;c')[0]?.fields).toEqual(['a"b', "c"]);
  });

  it("ida e volta: o que csvRow escreve o leitor lê (com o ' de proteção)", () => {
    const fields = ["RH", "a;b", 'x "y"', "=1", "linha\nnova", ""];
    const text = CSV_BOM + csvRow(fields) + CSV_EOL;
    expect(parseCsv(text)[0]?.fields).toEqual(["RH", "a;b", 'x "y"', "'=1", "linha\nnova", ""]);
  });

  it("separador configurável e inválido recusado", () => {
    expect(parseCsv("a,b")[0]?.fields).toEqual(["a,b"]);
    expect(parseCsv("a,b", ",")[0]?.fields).toEqual(["a", "b"]);
    expect(() => parseCsv("a", '"')).toThrow();
    expect(() => parseCsv("a", ";;")).toThrow();
  });

  it("CR sozinho também termina a linha (fora e dentro de aspas)", () => {
    const recs = parseCsv('a;b\rc;"d\re"\rf');
    expect(recs.map((r) => [r.line, r.fields, r.hasLineBreak])).toEqual([
      [1, ["a", "b"], false],
      [2, ["c", "d\re"], true],
      [4, ["f"], false],
    ]);
  });

  it("texto vazio ou só BOM → nenhum registro", () => {
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv(CSV_BOM)).toEqual([]);
  });
});
