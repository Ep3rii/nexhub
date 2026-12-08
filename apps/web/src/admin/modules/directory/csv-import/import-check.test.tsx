import { act } from "react";
import { describe, expect, it } from "vitest";
import { buttonByText, err, flush, json, until } from "../../../test-utils.tsx";
import {
  button,
  checkFile,
  chooseFile,
  chooseKind,
  click,
  csvFile,
  type DirectoryAction,
  fileInput,
  headingText,
  mainText,
  openImportScreen,
  previewOf,
} from "./import-test-utils.ts";

/** Importação do diretório: acesso, planilha de exemplo, escolha do arquivo e conferência. */

const MAX_BYTES = 2 * 1024 * 1024;
const alertText = (): string => document.querySelector("main [role=alert]")?.textContent ?? "";

describe("importar planilha: acesso", () => {
  it.each<[DirectoryAction[], string[]]>([
    [["view"], ["Exportar"]],
    [
      ["view", "create"],
      ["Exportar", "Importar"],
    ],
    [
      ["view", "edit"],
      ["Exportar", "Importar"],
    ],
  ])("com %j, as seções são %j", async (actions, sections) => {
    const { el } = await openImportScreen({ actions });
    expect([...el.querySelectorAll("main h2")].map((h) => h.textContent)).toEqual(sections);
  });
});

describe("importar planilha: exemplo", () => {
  it.each([
    ["departments", "exemplo-departamentos.csv"],
    ["systems", "exemplo-sistemas.csv"],
  ] as const)("baixa o exemplo de %s", async (kind, fileName) => {
    const { saved, requests } = await openImportScreen();
    chooseKind(kind);
    click("Baixar planilha de exemplo");
    await until(() => saved.length > 0);
    expect(requests("sample.csv").map((r) => r.url)).toEqual([`/api/v1/directory/sample.csv?kind=${kind}`]);
    expect(saved[0]?.name).toBe(fileName);
  });

  it("falha no exemplo aparece com o código de referência", async () => {
    const { saved } = await openImportScreen({ sample: () => json(500, err("internal")) });
    click("Baixar planilha de exemplo");
    await until(() => alertText() !== "");
    expect(alertText()).toContain("ref-1");
    expect(saved).toEqual([]);
  });
});

describe("importar planilha: arquivo", () => {
  it("sem arquivo, pede um e leva o foco ao campo", async () => {
    const { requests } = await openImportScreen();
    click("Conferir planilha");
    expect(alertText()).toBe("Escolha um arquivo .csv para conferir.");
    expect(document.activeElement).toBe(fileInput());
    expect(fileInput().getAttribute("aria-invalid")).toBe("true");
    expect(requests("import/")).toEqual([]);
  });

  it("recusa mais de 2 MiB sem enviar e aceita exatamente 2 MiB", async () => {
    const { requests } = await openImportScreen();
    chooseFile(csvFile("a".repeat(MAX_BYTES + 1)));
    expect(alertText()).toContain("passa de 2 MB");
    click("Conferir planilha");
    expect(requests("import/")).toEqual([]);
    expect(alertText()).toContain("passa de 2 MB");
    await checkFile(csvFile("a".repeat(MAX_BYTES)));
    expect(requests("import/preview")).toHaveLength(1);
  });

  it("arquivo que mudou no disco: explica e não envia nada", async () => {
    const { requests } = await openImportScreen();
    const changed = csvFile();
    changed.arrayBuffer = () => Promise.reject(new DOMException("mudou", "NotReadableError"));
    chooseFile(changed);
    click("Conferir planilha");
    await until(() => alertText() !== "");
    expect(alertText()).toContain("Escolha o arquivo de novo");
    expect(requests("import/")).toEqual([]);
  });
});

describe("importar planilha: conferência", () => {
  it("envia os bytes do arquivo e mostra contagens, categorias, recusas e mudanças", async () => {
    const { requests } = await openImportScreen();
    await checkFile();
    const [request] = requests("import/preview");
    expect(request?.url).toBe("/api/v1/directory/import/preview?kind=departments");
    expect(await request?.sentText()).toBe("sigla;nome\r\nADM;Administração\r\n");
    for (const expected of [
      "Nada foi salvo ainda",
      "Novos: 1",
      "Alterados: 1",
      "Sem mudança: 1",
      "Recusados: 1",
      "Áreas-meio",
      "E-mail inválido",
      "Campo obrigatório vazio: nome",
      "ramal, local",
    ]) {
      expect(mainText()).toContain(expected);
    }
    const lines = [...document.querySelectorAll("main tbody tr")].map((row) => row.textContent);
    expect(lines.some((line) => line?.includes("JUR"))).toBe(false);
    expect(buttonByText("Importar 2 itens")).toBeDefined();
  });

  it("sem nada novo nem alterado, não oferece importar", async () => {
    const preview = previewOf({
      totals: { rows: 1, create: 0, update: 0, unchanged: 1, rejected: 0 },
      items: [{ line: 2, action: "unchanged", key: "ADM" }],
      rejected: [],
      categoriesToCreate: [],
    });
    await openImportScreen({ preview: () => json(200, preview) });
    await checkFile();
    expect(mainText()).toContain("Não há nada para importar");
    expect([...document.querySelectorAll("main button")].some((b) => /^Importar/.test(b.textContent))).toBe(
      false,
    );
  });

  it("2.000 linhas aparecem em páginas, sem perder o foco na última", async () => {
    const items = Array.from({ length: 2000 }, (_, i) => ({
      line: i + 2,
      action: "create" as const,
      key: `D${i}`,
    }));
    const totals = { rows: 2000, create: 2000, update: 0, unchanged: 0, rejected: 0 };
    await openImportScreen({
      preview: () => json(200, previewOf({ totals, items, rejected: [], categoriesToCreate: [] })),
    });
    await checkFile();
    expect(buttonByText("Importar 2.000 itens")).toBeDefined();
    expect(document.querySelectorAll("main tbody tr")).toHaveLength(25);
    const next = button("Próxima");
    next.focus();
    for (let page = 1; page < 80; page++) act(() => next.click());
    expect(mainText()).toContain("D1999");
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(next);
    act(() => next.click());
    expect(mainText()).toContain("Página 80 de 80");
  });

  it.each([
    [422, "unprocessable", "csv_invalid"],
    [413, "payload_too_large", "csv_too_large"],
  ])("%i %s/%s mostra a mensagem do servidor e os campos", async (status, code, reason) => {
    const body = err(code, { reason, message: "Texto exato.", fields: { sigla: "Coluna ausente." } });
    await openImportScreen({ preview: () => json(status, body) });
    chooseFile(csvFile());
    click("Conferir planilha");
    await until(() => alertText() !== "");
    expect(alertText()).toContain("Texto exato.");
    expect(alertText()).toContain("sigla: Coluna ausente.");
    expect(alertText()).toContain("ref-1");
    expect(document.activeElement?.textContent).toBe(alertText());
  });

  it("cabeçalho inválido: não repete os campos que já estão na mensagem", async () => {
    const detail = "Coluna desconhecida: Fone.";
    const body = err("unprocessable", {
      reason: "csv_invalid",
      message: `Cabeçalho inválido. ${detail}`,
      fields: { Fone: detail },
    });
    await openImportScreen({ preview: () => json(422, body) });
    chooseFile(csvFile());
    click("Conferir planilha");
    await until(() => alertText() !== "");
    expect(alertText().split(detail)).toHaveLength(2);
  });

  it("403 explica que falta permissão de criar ou editar", async () => {
    await openImportScreen({ preview: () => json(403, err("forbidden")) });
    chooseFile(csvFile());
    click("Conferir planilha");
    await until(() => alertText() !== "");
    expect(alertText()).toContain("Seu perfil não tem permissão para criar ou editar");
    expect(buttonByText("Conferir de novo")).toBeUndefined();
  });
});

describe("importar planilha: descarte da conferência", () => {
  it.each([
    ["outro tipo", () => chooseKind("systems")],
    ["outro arquivo", () => chooseFile(csvFile("x", "outro.csv"))],
    ["um arquivo grande demais", () => chooseFile(csvFile("a".repeat(MAX_BYTES + 1)))],
  ])("escolher %s tira a conferência da tela", async (_, change) => {
    await openImportScreen();
    await checkFile();
    change();
    expect(mainText()).not.toContain("Resultado da conferência");
  });

  it("conferência que termina com a janela de arquivos aberta: escolher outro não perde o foco", async () => {
    await openImportScreen();
    await checkFile();
    chooseFile(csvFile("x", "outro.csv"));
    expect(document.activeElement).toBe(fileInput());
  });

  it("a resposta atrasada de uma conferência descartada é ignorada", async () => {
    const late = Promise.withResolvers<Response>();
    const { requests } = await openImportScreen({
      preview: [() => late.promise, () => json(200, previewOf({ categoriesToCreate: ["Atual"] }))],
    });
    chooseFile(csvFile());
    click("Conferir planilha");
    await until(() => requests("import/preview").length === 1);
    chooseKind("systems");
    expect(requests("import/preview")[0]?.init?.signal?.aborted).toBe(true);
    click("Conferir planilha");
    await until(() => headingText() === "Resultado da conferência");
    await act(async () => late.resolve(json(200, previewOf({ categoriesToCreate: ["Atrasada"] }))));
    await flush();
    expect(mainText()).toContain("Atual");
    expect(mainText()).not.toContain("Atrasada");
  });

  it("Cancelar volta ao formulário, com o arquivo escolhido e o foco em Conferir", async () => {
    await openImportScreen();
    await checkFile();
    click("Cancelar");
    expect(mainText()).not.toContain("Resultado da conferência");
    expect(mainText()).toContain("areas.csv");
    expect(document.activeElement).toBe(button("Conferir planilha"));
  });
});
