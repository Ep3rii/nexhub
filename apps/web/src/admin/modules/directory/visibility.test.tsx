import type { MeResponse } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import {
  buttonByText,
  err,
  fakeFetch,
  json,
  me,
  menuLabels,
  render,
  text,
  until,
} from "../../test-utils.tsx";
import { actionLabel } from "../audit/labels.ts";
import {
  alerts,
  choose,
  click,
  open,
  PATH,
  ROUTE,
  select,
  setting,
  stored,
} from "./visibility-test-utils.ts";

/** Tela "Visibilidade dos campos" (T135, FR-030) contra a API simulada. */

describe("visibilidade dos campos: acesso e leitura", () => {
  it("fica no fim do grupo Diretório e mostra os campos de cada tipo com a escolha gravada", async () => {
    const { el } = await open({ get: () => json(200, stored()) });
    const menu = menuLabels(el);
    expect(menu[menu.indexOf("Planilhas (CSV)") + 1]).toBe("Visibilidade dos campos");
    expect(document.title).toBe("Visibilidade dos campos · Painel");
    expect([...el.querySelectorAll("main legend")].map((l) => l.textContent)).toEqual([
      "Departamentos",
      "Sistemas",
    ]);
    expect([...select("department-extension").options].map((o) => o.text)).toEqual([
      "Todos",
      "Só com login",
      "Ninguém",
    ]);
    expect(select("department-manager").value).toBe("hidden");
    expect(text(el)).toContain("O nome é sempre público.");
    expect(text(el)).toContain('o site mostra o botão "Entrar"');
  });

  it("quem não é administrador não vê o item nem abre a tela, mesmo com tudo no diretório", async () => {
    const permissions: MeResponse["permissions"] = ["view", "create", "edit", "delete"].map((action) => ({
      resource: "directory.entries",
      action,
      scope: "all",
      allAreas: true,
      areaIds: [],
    }));
    const { calls } = fakeFetch({ "GET /auth/me": () => json(200, me({ isAdmin: false, permissions })) });
    const el = await render(PATH);
    expect(menuLabels(el)).toEqual(["Início", "Departamentos", "Sistemas", "Categorias", "Planilhas (CSV)"]);
    expect(text(el)).toContain("Você não tem permissão para acessar esta tela.");
    expect(calls).not.toContain(`GET ${ROUTE}`);
  });

  it("falha na carga mostra o erro com o código, sem formulário", async () => {
    const { el } = await open({ get: () => json(500, err("internal")) });
    expect(alerts(el).join()).toContain("ref-1");
    expect(buttonByText("Salvar", el)).toBeUndefined();
  });

  it.each([
    ["directory.get", "Sem permissão: Visibilidade do diretório (ver)"],
    ["directory.put", "Sem permissão: Visibilidade do diretório (editar)"],
  ])("a recusa %s tem nome na auditoria", (action, label) => expect(actionLabel(action)).toBe(label));
});

describe("visibilidade dos campos: escolher e salvar", () => {
  it("salva só as linhas alteradas, avisa e zera as pendências", async () => {
    const saved = stored(setting("extension", "Ramal", "login", 2), setting("email", "E-mail", "hidden", 2));
    const { el, sent } = await open({ get: () => json(200, stored()), put: [() => json(200, saved)] });
    choose("department-extension", "login");
    choose("department-email", "hidden");
    expect(text(el)).toContain("2 alterações não salvas");
    expect(text(el)).toContain("Não salvo. Gravado agora: Todos.");

    click("Salvar");
    await until(() => text(document.body).includes("Visibilidade salva"));
    expect(text(document.body)).toContain("Visibilidade salva");
    expect(sent).toEqual([
      {
        items: [
          { entity: "department", field: "extension", visibility: "login", version: 1 },
          { entity: "department", field: "email", visibility: "hidden", version: 1 },
        ],
      },
    ]);
    expect(select("department-extension").value).toBe("login");
    expect(text(el)).not.toMatch(/não salva|Não salvo/);
  });

  it("voltar à escolha gravada não conta como alteração, e salvar sem alterações não chama o servidor", async () => {
    const { el, sent } = await open({ get: () => json(200, stored()) });
    choose("system-url", "login");
    expect(text(el)).toContain("1 alteração não salva");
    choose("system-url", "public");
    expect(text(el)).not.toContain("não salva");
    click("Salvar");
    await until(() => text(document.body).includes("Nenhuma alteração para salvar"));
    expect(text(document.body)).toContain("Nenhuma alteração para salvar");
    expect(sent).toEqual([]);
  });

  it("descartar volta às escolhas gravadas e leva o foco ao botão Salvar", async () => {
    const { el } = await open({ get: () => json(200, stored()) });
    expect(buttonByText("Descartar alterações", el)).toBeUndefined();
    choose("department-extension", "hidden");
    click("Descartar alterações");
    expect(select("department-extension").value).toBe("public");
    expect(buttonByText("Descartar alterações", el)).toBeUndefined();
    expect(document.activeElement).toBe(buttonByText("Salvar", el));
  });

  it("avisa que o responsável é dado pessoal só quando ele passa a Todos", async () => {
    const { el } = await open({ get: () => json(200, stored()) });
    choose("department-manager", "login");
    expect(alerts(el)).toEqual([]);
    choose("department-manager", "public");
    expect(alerts(el).join()).toContain("qualquer pessoa que abrir o site");
  });

  it("a explicação da categoria está ligada ao campo de cada tipo", async () => {
    await open({ get: () => json(200, stored()) });
    const hintOf = (id: string) =>
      document.getElementById(select(id).getAttribute("aria-describedby") ?? "")?.textContent;
    expect(hintOf("department-category")).toContain("mostram todos os departamentos a quem não pode ver");
    expect(hintOf("system-category")).toContain("mostram todos os sistemas a quem não pode ver");
  });

  it("recusa do servidor mantém as escolhas e mostra o código", async () => {
    const { el } = await open({
      get: () => json(200, stored()),
      put: [() => json(400, err("validation", { fields: { items: "Campo desconhecido." } }))],
    });
    choose("department-extension", "login");
    click("Salvar");
    await until(() => alerts(el).length > 0);
    expect(alerts(el).join()).toContain("Campo desconhecido.");
    expect(alerts(el).join()).toContain("ref-1");
    expect(select("department-extension").value).toBe("login");
  });
});
