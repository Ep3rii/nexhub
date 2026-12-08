import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { errorOf, setupDirectoryImport } from "../../../test/helpers/directory-import.ts";

/** Arquivo da importação (contracts/csv-diretorio.md, "Formato"). */

const XLSX_RENAMED = join(import.meta.dirname, "../../../test/fixtures/csv/planilha.xlsx.csv");
const PREVIEW_URL = "http://127.0.0.1:8020/api/v1/directory/import/preview?kind=departments";
const NOT_TEXT =
  "O arquivo não é um CSV de texto. Salve a planilha como 'CSV UTF-8 (delimitado por vírgulas)'.";
const VALID_FILE = "sigla;nome\nADM;Administração\n";
const TWO_MIB = 2 * 1024 * 1024;

const bytesOf = (...parts: Array<string | number[]>): Uint8Array =>
  Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part) : Buffer.from(part))));

/** Envio sem `Content-Type` nem tamanho declarado. */
async function previewStream(chunks: () => Uint8Array | null): Promise<Response> {
  const { t, admin } = await setupDirectoryImport();
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks();
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
  });
  const headers = {
    cookie: `nexhub_session=${admin.token}`,
    origin: t.config.publicOrigin,
    "x-csrf-token": admin.csrfToken,
  };
  return t.app.request(new Request(PREVIEW_URL, { method: "POST", headers, body, duplex: "half" }));
}

describe("importação: bytes do arquivo", () => {
  it.each([
    ["xlsx renomeado", readFileSync(XLSX_RENAMED)],
    ["assinatura zip sem NUL", bytesOf([0x50, 0x4b, 3, 4], VALID_FILE)],
    ["PDF", bytesOf("%PDF-1.7\n", VALID_FILE)],
    ["executável", bytesOf("MZ", VALID_FILE)],
    ["xls antigo", bytesOf([0xd0, 0xcf, 0x11, 0xe0], VALID_FILE)],
    ["PNG", bytesOf([0x89], "PNG", VALID_FILE)],
    ["JPEG", bytesOf([0xff, 0xd8, 0xff], VALID_FILE)],
    ["assinatura depois do BOM", bytesOf([0xef, 0xbb, 0xbf], "%PDF-1.7\n")],
    ["NUL depois dos primeiros 8 KiB", bytesOf(VALID_FILE, "\n".repeat(9000), [0])],
    ["caractere de controle", bytesOf(VALID_FILE, "DIR;Dire", [7])],
    ["DEL", bytesOf(VALID_FILE, "DIR;Dire", [0x7f])],
    ["controle C1", bytesOf(VALID_FILE, "DIR;Dire", [0xc2, 0x85])],
    ["UTF-16", new Uint8Array(Buffer.from(`﻿${VALID_FILE}`, "utf16le"))],
  ])("recusa o arquivo inteiro: %s", async (_name, content) => {
    const { requestPreview } = await setupDirectoryImport();
    expect(await errorOf(await requestPreview("departments", content))).toMatchObject({
      status: 422,
      code: "unprocessable",
      reason: "csv_invalid",
      message: NOT_TEXT,
    });
  });

  it("recusa bytes que não são UTF-8 com a instrução para salvar de novo", async () => {
    const { requestPreview } = await setupDirectoryImport();
    const latin1 = new Uint8Array(Buffer.from(VALID_FILE, "latin1"));
    expect(await errorOf(await requestPreview("departments", latin1))).toMatchObject({
      status: 422,
      reason: "csv_invalid",
      message: "Salve a planilha como 'CSV UTF-8 (delimitado por vírgulas)'.",
    });
  });

  it.each(["\n", "\r\n"])("aceita com e sem BOM, com a quebra de linha %j", async (eol) => {
    const { preview } = await setupDirectoryImport();
    const text = VALID_FILE.replaceAll("\n", eol);
    const plain = await preview("departments", text);
    expect(plain.items).toEqual([{ line: 2, action: "create", key: "ADM" }]);
    expect(await preview("departments", `﻿${text}`)).toEqual(plain);
  });

  it("não depende do Content-Type, e um caractere partido entre pedaços é lido certo", async () => {
    const pending = [...Buffer.from(VALID_FILE)].map((byte) => new Uint8Array([byte]));
    const res = await previewStream(() => pending.shift() ?? null);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ totals: { create: 1 } });
  });
});

describe("importação: limites", () => {
  const TOO_LARGE = { status: 413, code: "payload_too_large", reason: "csv_too_large" };
  const TOO_MANY_BYTES = {
    ...TOO_LARGE,
    message: "A planilha passa do limite de 2 MB. Divida em arquivos menores.",
  };

  it("aceita exatamente 2 MiB e recusa um byte a mais", async () => {
    const { requestPreview } = await setupDirectoryImport();
    const fullFile = VALID_FILE + "\n".repeat(TWO_MIB - Buffer.byteLength(VALID_FILE));
    expect((await requestPreview("departments", fullFile)).status).toBe(200);
    expect(await errorOf(await requestPreview("departments", `${fullFile}\n`))).toMatchObject(TOO_MANY_BYTES);
  });

  it("acentos combinantes em sequência não travam o servidor, na célula nem no cabeçalho", async () => {
    const { rejectedReasons, requestPreview } = await setupDirectoryImport();
    // ordenar estes acentos leva tempo quadrático: sem o corte, mais de 10 segundos
    const marks = `a${"\u0301".repeat(40_000)}${"\u0316".repeat(40_000)}`;
    const startedAt = performance.now();
    expect(await rejectedReasons("departments", `sigla;nome;ordem\n${marks};${marks};1${marks}`)).toEqual({
      2: [
        "Texto acima de 20 caracteres em sigla",
        "Texto acima de 120 caracteres em nome",
        "Valor não reconhecido em ordem: use um número inteiro de 0 a 9999",
      ],
    });
    const error = await errorOf(await requestPreview("departments", `${marks};nome`));
    expect(error).toMatchObject({ status: 422, reason: "csv_invalid" });
    expect(performance.now() - startedAt).toBeLessThan(3000);
  });

  it("para de ler quando o limite passa, sem tamanho declarado", async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    let chunksRead = 0;
    const res = await previewStream(() => {
      chunksRead++;
      return chunksRead > 1000 ? null : chunk;
    });
    expect(await errorOf(res)).toMatchObject(TOO_MANY_BYTES);
    expect(chunksRead).toBeLessThan(60);
  });

  it("aceita 2.000 linhas de dados, sem contar as em branco, e recusa 2.001", async () => {
    const { preview, requestPreview } = await setupDirectoryImport();
    const rows = Array.from({ length: 2000 }, (_, index) => `D${index};Setor ${index}`);
    const content = ["sigla;nome", ...rows.flatMap((row) => [row, "", " ; "])].join("\n");
    expect((await preview("departments", content)).totals).toMatchObject({ rows: 2000, create: 2000 });

    expect(await errorOf(await requestPreview("departments", `${content}\nD2000;Setor`))).toMatchObject({
      ...TOO_LARGE,
      message: "A planilha tem 2.001 linhas de dados e o limite é 2.000. Divida em arquivos menores.",
    });
  });
});

describe("importação: cabeçalho", () => {
  it("compara sem maiúsculas, acentos e espaços nas pontas, em qualquer ordem", async () => {
    const { importCsv, system } = await setupDirectoryImport();
    await importCsv("systems", "Descrição; ENDEREÇO ;Nome\nConsulta;https://a.exemplo.org;Protocolo");
    expect(system("Protocolo")).toMatchObject({ description: "Consulta", url: "https://a.exemplo.org" });
  });

  it.each([
    ["departments", "nome\nADM", { sigla: "Falta a coluna obrigatória sigla." }],
    ["departments", "sigla;nome;fone\nADM;A;1", { fone: "Coluna desconhecida: fone." }],
    ["departments", "sigla;nome;Sigla\nADM;A;B", { sigla: "Coluna repetida: sigla." }],
    ["departments", "sigla;nome;\nADM;A;", { "coluna 3": "A coluna 3 está sem nome." }],
    ["systems", "nome;endereco;sigla\nA;B;C", { sigla: "Coluna desconhecida: sigla." }],
    [
      "systems",
      "Fone;nome\nA;B",
      { Fone: "Coluna desconhecida: Fone.", endereco: "Falta a coluna obrigatória endereco." },
    ],
  ] as const)("%s: recusa %j com os campos", async (kind, content, fields) => {
    const { requestPreview } = await setupDirectoryImport();
    const error = await errorOf(await requestPreview(kind, content));
    expect(error).toMatchObject({ status: 422, code: "unprocessable", reason: "csv_invalid" });
    expect(error.fields).toEqual(fields);
    expect(error.message).toBe(`Cabeçalho inválido. ${Object.values(fields).join(" ")}`);
  });

  it.each([
    ["sigla,nome\nADM,Administração", /separador/],
    ['"sigla","nome"\n"ADM","Adm; geral"', /separador/],
    ["", /vazio/],
    ["\n \n", /vazio/],
    ["\nsigla;nome\nADM;A", /primeira linha/],
    ['sigla;nome\nADM;"A\nDIR;B', /Aspas sem fechamento.*linha 2/],
  ])("recusa %j com a explicação", async (content, message) => {
    const { requestPreview } = await setupDirectoryImport();
    const error = await errorOf(await requestPreview("departments", content));
    expect(error).toMatchObject({ status: 422, reason: "csv_invalid" });
    expect(error.message).toMatch(message);
  });

  it("a recusa não cresce com a quantidade de colunas", async () => {
    const { requestPreview } = await setupDirectoryImport();
    const columns = Array.from({ length: 50_000 }, (_, index) => `coluna${index}`).join(";");
    const error = await errorOf(await requestPreview("departments", columns));
    expect(error.status).toBe(422);
    expect(JSON.stringify(error).length).toBeLessThan(5000);
  });

  it("só com o cabeçalho, o plano é vazio", async () => {
    const { preview } = await setupDirectoryImport();
    const totals = { rows: 0, create: 0, update: 0, unchanged: 0, rejected: 0 };
    expect(await preview("departments", "sigla;nome\n")).toMatchObject({ totals, items: [], rejected: [] });
  });
});
