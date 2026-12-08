import type { MeResponse } from "@nexhub/shared";
import { act } from "react";
import { describe, expect, it } from "vitest";
import {
  buttonByText,
  captureDownloads,
  err,
  fakeFetch,
  type Handler,
  json,
  me,
  menuLabels,
  render,
  text,
  until,
} from "../../test-utils.tsx";

/** Tela "Planilhas (CSV)" (FR-027a), parte da exportação, contra a API simulada. */

const PATH = "/admin/diretorio/planilhas";
const VIEW_ONLY: MeResponse["permissions"] = [
  { resource: "directory.entries", action: "view", scope: "all", allAreas: true, areaIds: [] },
];

const csvFile = (headers: Record<string, string> = {}): Response =>
  new Response("nome\r\n", { headers: { "content-type": "text/csv; charset=utf-8", ...headers } });

async function openCsvScreen(exportRoute: Handler | Handler[]) {
  const saved = captureDownloads();
  const { fetch } = fakeFetch({
    "GET /auth/me": () => json(200, me({ isAdmin: false, permissions: VIEW_ONLY })),
    "GET /directory/export.csv": exportRoute,
  });
  const el = await render(PATH);
  await until(() => buttonByText("Exportar departamentos", el) !== undefined);
  const exportRequests = (): string[] =>
    fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("export.csv"));
  return { el, saved, exportRequests };
}

function exportButton(label: string): HTMLButtonElement {
  const button = buttonByText(label);
  if (!button) throw new Error(`botão não encontrado: ${label}`);
  return button;
}

const clickExport = (label: string): void => act(() => exportButton(label).click());
const alertText = (el: ParentNode): string => el.querySelector("main [role=alert]")?.textContent ?? "";

describe("planilhas do diretório: acesso", () => {
  it("só com ver, o item fica depois de Categorias e a tela abre com os dois botões", async () => {
    const { el, exportRequests } = await openCsvScreen(() => csvFile());
    expect(menuLabels(el)).toEqual(["Início", "Departamentos", "Sistemas", "Categorias", "Planilhas (CSV)"]);
    expect(document.title).toBe("Planilhas (CSV) · Painel");
    expect(el.querySelector("main h1")?.textContent).toBe("Planilhas (CSV)");
    expect(el.querySelector("main h2")?.textContent).toBe("Exportar");
    expect(buttonByText("Exportar sistemas", el)).toBeDefined();
    expect(text(el)).toContain("inclusive os ocultos no site");
    expect(exportRequests()).toEqual([]);
  });
});

describe("planilhas do diretório: exportar", () => {
  it.each([
    ["Exportar departamentos", "departments", "diretorio-departamentos-2026-12-08.csv"],
    ["Exportar sistemas", "systems", "diretorio-sistemas-2026-12-08.csv"],
  ])("%s pede kind=%s e salva com o nome do servidor", async (label, kind, fileName) => {
    const { saved, exportRequests } = await openCsvScreen(() =>
      csvFile({ "content-disposition": `attachment; filename="${fileName}"` }),
    );
    clickExport(label);
    await until(() => saved.length > 0);
    expect(exportRequests()).toEqual([`/api/v1/directory/export.csv?kind=${kind}`]);
    expect(saved.map((file) => file.name)).toEqual([fileName]);
    expect(await saved[0]?.blob?.text()).toBe("nome\r\n");
  });

  it.each([
    ["Exportar departamentos", "diretorio-departamentos.csv"],
    ["Exportar sistemas", "diretorio-sistemas.csv"],
  ])("%s sem nome na resposta salva como %s", async (label, fileName) => {
    const { saved } = await openCsvScreen(() => csvFile());
    clickExport(label);
    await until(() => saved.length > 0);
    expect(saved.map((file) => file.name)).toEqual([fileName]);
  });

  it.each([
    ["Exportar departamentos", "0", "Nenhum departamento cadastrado: o arquivo tem só o cabeçalho."],
    ["Exportar departamentos", "1", "1 departamento no arquivo."],
    ["Exportar departamentos", "1234", "1.234 departamentos no arquivo."],
    ["Exportar sistemas", "0", "Nenhum sistema cadastrado: o arquivo tem só o cabeçalho."],
    ["Exportar sistemas", "1", "1 sistema no arquivo."],
    ["Exportar sistemas", "2", "2 sistemas no arquivo."],
  ])("%s com %s linhas avisa: %s", async (label, totalRows, message) => {
    await openCsvScreen(() => csvFile({ "x-total-rows": totalRows }));
    clickExport(label);
    await until(() => text(document.body).includes("Exportação concluída"));
    expect(text(document.body)).toContain(`Exportação concluída${message}`);
  });

  it("sem a quantidade na resposta, avisa a conclusão sem dizer que o arquivo está vazio", async () => {
    await openCsvScreen(() => csvFile());
    clickExport("Exportar sistemas");
    await until(() => text(document.body).includes("Exportação concluída"));
    expect(text(document.body)).toContain("Exportação concluída");
    expect(text(document.body)).not.toContain("só o cabeçalho");
  });

  it.each([
    ["geral", {}, "Mensagem do servidor."],
    ["por campo", { message: "Tipo inválido.", fields: { kind: "Inválido." } }, "Tipo inválido."],
  ])("erro %s: mostra o código, não salva nada e some na nova tentativa", async (_, extra, message) => {
    const { el, saved } = await openCsvScreen([
      () => json(400, err("validation", extra)),
      () => csvFile({ "x-total-rows": "2" }),
    ]);
    clickExport("Exportar departamentos");
    await until(() => alertText(el) !== "");
    expect(alertText(el)).toContain(message);
    expect(alertText(el)).toContain("ref-1");
    expect(saved).toEqual([]);

    clickExport("Exportar departamentos");
    await until(() => saved.length > 0);
    expect(saved).toHaveLength(1);
    expect(alertText(el)).toBe("");
  });
});

describe("planilhas do diretório: cliques repetidos e foco", () => {
  it("durante um download, nenhum dos botões começa outro, e o foco continua no botão", async () => {
    const response = Promise.withResolvers<Response>();
    const { saved, exportRequests } = await openCsvScreen([() => response.promise, () => csvFile()]);
    const departments = exportButton("Exportar departamentos");
    const systems = exportButton("Exportar sistemas");
    departments.focus();
    // os dois cliques no mesmo `act`: o segundo chega antes de a tela ser redesenhada
    act(() => {
      departments.click();
      departments.click();
    });
    act(() => systems.click());
    expect(exportRequests()).toHaveLength(1);
    expect(departments.textContent).toBe("Exportando…");
    for (const button of [departments, systems]) {
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(button.disabled).toBe(false);
    }
    expect(document.activeElement).toBe(departments);

    await act(async () => response.resolve(csvFile()));
    await until(() => departments.textContent === "Exportar departamentos");
    expect(saved).toHaveLength(1);
    expect(departments.hasAttribute("aria-disabled")).toBe(false);
    expect(document.activeElement).toBe(departments);

    clickExport("Exportar sistemas");
    await until(() => saved.length > 1);
    expect(exportRequests()).toHaveLength(2);
  });

  it("o segundo clique de um clique duplo não baixa de novo, mesmo com o primeiro já concluído", async () => {
    const { saved, exportRequests } = await openCsvScreen(() => csvFile());
    const departments = exportButton("Exportar departamentos");
    clickExport("Exportar departamentos");
    await until(() => saved.length > 0 && !departments.hasAttribute("aria-disabled"));
    act(() => {
      departments.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
    });
    expect(exportRequests()).toHaveLength(1);
  });

  it("Enter preso não repete o download", async () => {
    await openCsvScreen(() => csvFile());
    const pressEnter = (repeat: boolean): KeyboardEvent => {
      const event = new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
      act(() => {
        exportButton("Exportar departamentos").dispatchEvent(event);
      });
      return event;
    };
    expect(pressEnter(false).defaultPrevented).toBe(false);
    expect(pressEnter(true).defaultPrevented).toBe(true);
  });
});
