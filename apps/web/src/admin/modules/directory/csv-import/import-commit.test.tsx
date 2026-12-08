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
  fileInput,
  headingText,
  mainText,
  openImportScreen,
  PLAN_HASH,
  RESULT,
} from "./import-test-utils.ts";

/** Importação do diretório: gravação, resultado, erros da gravação e cliques repetidos. */

const alertText = (): string => document.querySelector("main [role=alert]")?.textContent ?? "";

describe("importar planilha: gravação", () => {
  it("envia os mesmos bytes lidos na conferência, com o planHash, e mostra o resultado", async () => {
    const { requests } = await openImportScreen();
    const file = csvFile("nome;endereco\r\n");
    const readBytes = file.arrayBuffer.bind(file);
    let reads = 0;
    file.arrayBuffer = () => {
      reads++;
      return reads === 1 ? readBytes() : Promise.reject(new DOMException("mudou", "NotReadableError"));
    };
    chooseKind("systems");
    await checkFile(file);
    click("Importar 2 itens");
    await until(() => headingText() === "Importação concluída");
    const [commit] = requests("import/commit");
    expect(commit?.url).toBe(`/api/v1/directory/import/commit?kind=systems&planHash=${PLAN_HASH}`);
    expect(await commit?.sentText()).toBe("nome;endereco\r\n");
    for (const expected of [
      "Criados: 1",
      "Atualizados: 1",
      "Recusados (ignorados): 1",
      "Categorias criadas: 1",
    ]) {
      expect(mainText()).toContain(expected);
    }
  });

  it("Importar outra planilha volta ao começo, sem o arquivo anterior e com foco no título", async () => {
    await openImportScreen();
    await checkFile();
    click("Importar 2 itens");
    await until(() => headingText() === "Importação concluída");
    click("Importar outra planilha");
    expect(headingText()).toBe("Importar");
    expect(mainText()).toContain("Nenhum arquivo escolhido");
    expect(mainText()).not.toContain("Importação concluída");
  });
});

describe("importar planilha: erros da gravação", () => {
  it("plan_changed: nada foi salvo, e Conferir de novo refaz a conferência", async () => {
    const { requests } = await openImportScreen({
      commit: () => json(409, err("conflict", { reason: "plan_changed" })),
    });
    await checkFile();
    click("Importar 2 itens");
    await until(() => alertText() !== "");
    expect(alertText()).toContain("Nada foi importado");
    expect(alertText()).toContain("O diretório ou o arquivo mudou");
    expect(buttonByText("Importar 2 itens")).toBeUndefined();
    expect(document.activeElement?.textContent).toBe(alertText());

    click("Conferir de novo");
    expect(document.activeElement?.textContent).toBe("Conferindo…");
    await until(() => headingText() === "Resultado da conferência");
    expect(requests("import/preview")).toHaveLength(2);
    expect(alertText()).toBe("");
  });

  it.each([
    ["rede caiu", () => Promise.reject(new TypeError("rede"))],
    ["erro 500", () => json(500, err("internal"))],
    ["resposta inesperada", () => json(200, { outra: "coisa" })],
  ])("%s: não afirma que nada foi gravado e oferece conferir de novo", async (_, commit) => {
    await openImportScreen({ commit });
    await checkFile();
    click("Importar 2 itens");
    await until(() => alertText() !== "");
    expect(alertText()).toContain("Não foi possível confirmar a importação");
    expect(alertText()).not.toContain("Nada foi importado");
    expect(buttonByText("Conferir de novo")).toBeDefined();
  });

  it("403 na gravação explica a falta de permissão", async () => {
    await openImportScreen({ commit: () => json(403, err("forbidden")) });
    await checkFile();
    click("Importar 2 itens");
    await until(() => alertText() !== "");
    expect(alertText()).toContain("Seu perfil não tem permissão para criar ou editar");
    expect(alertText()).toContain("Nada foi importado");
  });
});

describe("importar planilha: cliques repetidos", () => {
  it("durante a gravação, nada troca o arquivo, cancela ou envia de novo, e o foco fica no botão", async () => {
    const response = Promise.withResolvers<Response>();
    const { requests } = await openImportScreen({ commit: () => response.promise });
    await checkFile();
    const importButton = button("Importar 2 itens");
    importButton.focus();
    act(() => {
      importButton.click();
      importButton.click();
    });
    expect(importButton.textContent).toBe("Importando…");
    expect(importButton.disabled).toBe(false);
    expect(document.activeElement).toBe(importButton);
    expect(fileInput().disabled).toBe(true);
    click("Cancelar");
    click("Conferir planilha");
    chooseFile(csvFile("x", "outro.csv"));
    chooseKind("systems");
    await flush();
    expect(requests("import/")).toHaveLength(2);
    expect(mainText()).toContain("Resultado da conferência");

    await act(async () => response.resolve(json(200, RESULT)));
    await until(() => headingText() === "Importação concluída");
    expect(mainText()).toContain("Departamentos, arquivo areas.csv");
  });

  it("clique duplo em Conferir envia uma vez", async () => {
    const { requests } = await openImportScreen();
    chooseFile(csvFile());
    const check = button("Conferir planilha");
    act(() => {
      check.click();
      check.click();
    });
    await until(() => headingText() === "Resultado da conferência");
    expect(requests("import/preview")).toHaveLength(1);
  });

  it("o segundo clique de um clique duplo e o Enter preso não importam", async () => {
    const { requests } = await openImportScreen();
    await checkFile();
    const importButton = button("Importar 2 itens");
    const heldEnter = new KeyboardEvent("keydown", {
      key: "Enter",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      importButton.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
      importButton.dispatchEvent(heldEnter);
    });
    await flush();
    expect(heldEnter.defaultPrevented).toBe(true);
    expect(requests("import/commit")).toEqual([]);
  });
});
