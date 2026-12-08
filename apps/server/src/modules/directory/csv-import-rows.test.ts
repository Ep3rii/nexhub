import { describe, expect, it } from "vitest";
import { setupDirectoryImport } from "../../../test/helpers/directory-import.ts";

/** Linhas da importação: limpeza, validação, casamento e valores padrão (regras 1 a 4). */

const INVALID_POSITION = "Valor não reconhecido em ordem: use um número inteiro de 0 a 9999";
const INVALID_ACTIVE = "Valor não reconhecido em ativo: use sim ou não";

describe("importação: motivos de recusa", () => {
  it.each([
    ["sigla;nome\n;Administração", ["Campo obrigatório vazio: sigla"]],
    ["sigla;nome\nADM; ", ["Campo obrigatório vazio: nome"]],
    ["sigla;nome\nA D;x", ["Sigla com caracteres não permitidos"]],
    ["sigla;nome;email\nADM;A;adm.exemplo.org", ["E-mail inválido"]],
    ["sigla;nome;telefone\nADM;A;ramal 12", ["Telefone com caracteres não permitidos"]],
    ["sigla;nome;ramal\nADM;A;12x", ["Ramal com caracteres não permitidos"]],
    ["sigla;nome;ativo\nADM;A;talvez", [INVALID_ACTIVE]],
    ["sigla;nome;ordem\nADM;A;-1", [INVALID_POSITION]],
    ["sigla;nome;ordem\nADM;A;1,5", [INVALID_POSITION]],
    ["sigla;nome;ordem\nADM;A;10000", [INVALID_POSITION]],
    [`sigla;nome\nADM;${"a".repeat(121)}`, ["Texto acima de 120 caracteres em nome"]],
    [`sigla;nome;email\nADM;A;${"a".repeat(255)}`, ["Texto acima de 254 caracteres em email"]],
    [`sigla;nome;categoria\nADM;A;${"c".repeat(81)}`, ["Texto acima de 80 caracteres em categoria"]],
    ["sigla;nome;local\nADM;A;Bloco\tA", ["Caracteres não permitidos em local"]],
    ['sigla;nome;local\nADM;A;"Bloco\nA"', ["Quebra de linha não permitida em local"]],
    ['sigla;nome;local\nADM;A;"Bloco A\r\n"', ["Quebra de linha não permitida em local"]],
    ["sigla;nome\nADM;A;sobra", ["A linha tem mais células que o cabeçalho"]],
    ['sigla;nome\nADM;"A"b', ["Texto depois das aspas de fechamento"]],
    [
      "sigla;nome;email;ativo\nADM;;x;y",
      ["Campo obrigatório vazio: nome", "E-mail inválido", INVALID_ACTIVE],
    ],
  ])("departamentos: %j", async (content, reasons) => {
    const { rejectedReasons } = await setupDirectoryImport();
    expect(await rejectedReasons("departments", content)).toEqual({ 2: reasons });
  });

  it.each([
    ["A;;", "Campo obrigatório vazio: endereco"],
    ["A;ftp://exemplo.org;", "Endereço precisa começar com http:// ou https://"],
    [
      "A;https://ana:senha@exemplo.org;",
      "Endereço inválido: use um endereço completo, sem espaços, usuário ou senha",
    ],
    [`A;https://exemplo.org/${"a".repeat(2048)};`, "Texto acima de 2048 caracteres em endereco"],
    ["A;https://exemplo.org;nuvem", "Valor não reconhecido em tipo: use interno ou externo"],
  ])("sistemas: %j", async (row, reason) => {
    const { rejectedReasons } = await setupDirectoryImport();
    expect(await rejectedReasons("systems", `nome;endereco;tipo\n${row}`)).toEqual({ 2: [reason] });
  });

  it("chave repetida recusa todas as ocorrências, sem diferenciar maiúsculas acentuadas", async () => {
    const { preview } = await setupDirectoryImport();
    const twice = await preview("departments", "sigla;nome;email\nAÇÃO;A;\nDIR;B;\nação;C;inválido");
    expect(twice.items).toEqual([{ line: 3, action: "create", key: "DIR" }]);
    expect(twice.rejected).toEqual([
      { line: 2, key: "AÇÃO", reasons: ["Sigla repetida nas linhas 2 e 4"] },
      { line: 4, key: "ação", reasons: ["E-mail inválido", "Sigla repetida nas linhas 2 e 4"] },
    ]);
    const url = "https://exemplo.org";
    const systems = await preview("systems", `nome;endereco\nA;${url}\na;${url}\nA ;${url}`);
    expect(systems.rejected.map(({ reasons }) => reasons)).toEqual(
      Array(3).fill(["Nome repetido nas linhas 2, 3 e 4"]),
    );
  });

  it("o motivo da chave repetida não cresce com o arquivo", async () => {
    const { rejectedReasons } = await setupDirectoryImport();
    const reasons = await rejectedReasons("departments", `sigla;nome\n${"ADM;A\n".repeat(2000)}`);
    expect(reasons[2]).toEqual(["Sigla repetida nas linhas 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 e mais 1990"]);
  });

  it("números de linha como no Excel, com linhas em branco e quebras dentro de células", async () => {
    const { preview } = await setupDirectoryImport();
    const plan = await preview("departments", 'sigla;nome\n\nADM;"A\n\nB"\n;;\nDIR;Direção\n');
    expect(plan.rejected.map(({ line }) => line)).toEqual([3]);
    expect(plan.items.map(({ line }) => line)).toEqual([5]);
    expect(plan.totals.rows).toBe(2);
  });
});

describe("importação: criar e atualizar", () => {
  it.each(["sigla;nome\nADM;Administração", "sigla;nome;ordem;ativo\nADM;Administração;;"])(
    "departamento novo com os valores padrão: %j",
    async (content) => {
      const { importCsv, department } = await setupDirectoryImport();
      await importCsv("departments", content);
      expect(department("ADM")).toMatchObject({ position: 0, active: true, version: 1, phone: null });
    },
  );

  it("sistema novo: tipo vazio = interno; os valores informados são gravados", async () => {
    const { importCsv, system } = await setupDirectoryImport();
    const rows = "A;https://a.exemplo.org;;;\nB;https://b.exemplo.org;EXTERNO;7;NAO";
    await importCsv("systems", `nome;endereco;tipo;ordem;ativo\n${rows}`);
    expect(system("A")).toMatchObject({ internal: true, position: 0, active: true });
    expect(system("B")).toMatchObject({ internal: false, position: 7, active: false });
  });

  it("limpa espaços e NFC, mas não normaliza o endereço", async () => {
    const { importCsv, system } = await setupDirectoryImport();
    const url = "https://exemplo.org/á";
    await importCsv("systems", `nome;endereco\n  Água ; ${url} `);
    expect(system("Água")?.url).toBe(url);
  });

  it("coluna ausente não é tocada; célula vazia limpa, menos ordem, ativo e tipo", async () => {
    const { directory, actor, preview, importCsv, department, system } = await setupDirectoryImport();
    const kept = { position: 7, active: false };
    directory.createDepartment(actor, { ...kept, acronym: "ADM", name: "A", phone: "1", email: "a@b.org" });
    const url = "https://s.org";
    directory.createSystem(actor, { ...kept, name: "S", url, internal: false, description: "Texto" });

    const departments = "sigla;nome;telefone;ordem;ativo\nADM;A;;;";
    expect((await preview("departments", departments)).items).toEqual([
      { line: 2, action: "update", key: "ADM", changes: ["telefone"] },
    ]);
    await importCsv("departments", departments);
    expect(department("ADM")).toMatchObject({ ...kept, phone: null, email: "a@b.org", version: 2 });

    await importCsv("systems", `nome;endereco;descricao;tipo;ordem;ativo\nS;${url};;;;`);
    expect(system("S")).toMatchObject({ ...kept, description: null, internal: false, version: 2 });
  });

  it("casa pela chave sem diferenciar maiúsculas; `changes` segue a ordem do contrato", async () => {
    const { directory, actor, preview, importCsv, department } = await setupDirectoryImport();
    directory.createDepartment(actor, { acronym: "AÇÃO", name: "A" });
    directory.createDepartment(actor, { acronym: "DIR", name: "B" });
    const content = "ativo;ramal;nome;sigla\nnão;12;A nova;ação\nsim;;B;DIR";
    const plan = await preview("departments", content);
    expect(plan.totals).toEqual({ rows: 2, create: 0, update: 1, unchanged: 1, rejected: 0 });
    expect(plan.items).toEqual([
      { line: 2, action: "update", key: "ação", changes: ["sigla", "nome", "ramal", "ativo"] },
      { line: 3, action: "unchanged", key: "DIR" },
    ]);
    expect(await importCsv("departments", content)).toMatchObject({ created: 0, updated: 1 });
    expect(department("ação")).toMatchObject({ name: "A nova", extension: "12", active: false });
  });
});
