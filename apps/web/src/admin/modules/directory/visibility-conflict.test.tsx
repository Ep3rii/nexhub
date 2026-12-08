import { act } from "react";
import { describe, expect, it } from "vitest";
import { buttonByText, err, flush, type Handler, json, text, until } from "../../test-utils.tsx";
import {
  alerts,
  choose,
  click,
  open,
  select,
  setting,
  stored,
  versionMismatch,
} from "./visibility-test-utils.ts";

/** Tela "Visibilidade dos campos" (T135): conflito de versão e envio repetido. */

describe("visibilidade dos campos: outra pessoa alterou (409)", () => {
  it("mantém as escolhas, atualiza o resto, lista o que mudou e salva com a versão nova", async () => {
    const latest = stored(setting("extension", "Ramal", "hidden", 2), setting("email", "E-mail", "login", 5));
    const { el, sent } = await open({
      get: [() => json(200, stored()), () => json(200, latest)],
      put: [versionMismatch, () => json(200, stored(setting("extension", "Ramal", "login", 3)))],
    });
    choose("department-extension", "login");
    click("Salvar");
    await until(() => alerts(el).length > 0);

    expect(alerts(el).join()).toContain("Nada foi salvo");
    expect([...el.querySelectorAll("main [role=alert] li")].map((li) => li.textContent)).toEqual([
      "Departamentos, Ramal: de Todos para Ninguém. Você escolheu Só com login; salvar troca a escolha da outra pessoa.",
      "Departamentos, E-mail: de Todos para Só com login.",
    ]);
    expect(select("department-extension").value).toBe("login");
    expect(select("department-email").value).toBe("login");
    expect(text(el)).toContain("1 alteração não salva");
    expect(sent).toHaveLength(1);

    click("Salvar");
    await until(() => text(document.body).includes("Visibilidade salva"));
    expect(sent[1]).toEqual({
      items: [{ entity: "department", field: "extension", visibility: "login", version: 2 }],
    });
    expect(alerts(el)).toEqual([]);
  });

  it("se a outra pessoa fez a mesma escolha, ela deixa de ser pendência", async () => {
    const { el } = await open({
      get: [() => json(200, stored()), () => json(200, stored(setting("extension", "Ramal", "login", 2)))],
      put: [versionMismatch],
    });
    choose("department-extension", "login");
    click("Salvar");
    await until(() => alerts(el).length > 0);
    expect(alerts(el).join()).toContain("Departamentos, Ramal: de Todos para Só com login.");
    expect(text(el)).not.toContain("não salva");
  });

  it("se a leitura da versão atual falha, nada se perde e a próxima tentativa usa a versão antiga", async () => {
    const { el, sent } = await open({
      get: [() => json(200, stored()), () => json(500, err("internal"))],
      put: [versionMismatch, versionMismatch],
    });
    choose("department-extension", "login");
    click("Salvar");
    await until(() => alerts(el).length > 0);
    expect(alerts(el).join()).toContain("não foi possível atualizar a tela");
    expect(select("department-extension").value).toBe("login");
    click("Salvar");
    await until(() => sent.length === 2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("descartar depois do conflito fica com o que está gravado agora e tira o aviso", async () => {
    const { el } = await open({
      get: [() => json(200, stored()), () => json(200, stored(setting("extension", "Ramal", "hidden", 2)))],
      put: [versionMismatch],
    });
    choose("department-extension", "login");
    click("Salvar");
    await until(() => alerts(el).length > 0);
    click("Descartar alterações");
    expect(select("department-extension").value).toBe("hidden");
    expect(alerts(el)).toEqual([]);
  });

  it("um segundo conflito mostra só a mudança nova e ainda não grava por cima", async () => {
    const { el, sent } = await open({
      get: [
        () => json(200, stored()),
        () => json(200, stored(setting("extension", "Ramal", "hidden", 2))),
        () => json(200, stored(setting("extension", "Ramal", "public", 3))),
      ],
      put: [
        versionMismatch,
        versionMismatch,
        () => json(200, stored(setting("extension", "Ramal", "login", 4))),
      ],
    });
    choose("department-extension", "login");
    click("Salvar");
    await until(() => text(el).includes("de Todos para Ninguém"));
    click("Salvar");
    await until(() => text(el).includes("de Ninguém para Todos"));
    expect([...el.querySelectorAll("main [role=alert] li")].map((li) => li.textContent)).toEqual([
      "Departamentos, Ramal: de Ninguém para Todos. Você escolheu Só com login; salvar troca a escolha da outra pessoa.",
    ]);
    expect(sent).toHaveLength(2);
    click("Salvar");
    await until(() => sent.length === 3);
    expect(sent[2]).toEqual({
      items: [{ entity: "department", field: "extension", visibility: "login", version: 3 }],
    });
  });
});

/** Resposta que só chega quando o teste chama `release`. */
function heldResponse(response: Response): { respond: Handler; release: () => void } {
  const { promise, resolve } = Promise.withResolvers<Response>();
  return { respond: () => promise, release: () => resolve(response) };
}

describe("visibilidade dos campos: envio repetido", () => {
  it("enquanto grava e enquanto relê, não aceita outro envio nem outra escolha", async () => {
    const put = heldResponse(json(409, err("conflict", { reason: "version_mismatch" })));
    const reread = heldResponse(json(200, stored(setting("extension", "Ramal", "hidden", 2))));
    const { el, sent, calls } = await open({
      get: [() => json(200, stored()), reread.respond],
      put: [put.respond],
    });
    const expectLocked = async () => {
      expect(select("department-email").disabled).toBe(true);
      expect(buttonByText("Descartar alterações", el)).toBeUndefined();
      click("Salvando…");
      await flush();
      expect(sent).toHaveLength(1);
    };
    choose("department-extension", "login");
    click("Salvar");
    await expectLocked();
    put.release();
    await until(() => calls.filter((call) => call.startsWith("GET /directory")).length === 2);
    await expectLocked();
    reread.release();
    await until(() => alerts(el).length > 0);
    expect(select("department-email").disabled).toBe(false);
    expect(select("department-extension").value).toBe("login");
  });

  it("clique duplo ou Enter preso não grava por cima de um conflito que acabou de aparecer", async () => {
    const { el, sent } = await open({
      get: [() => json(200, stored()), () => json(200, stored(setting("extension", "Ramal", "hidden", 2)))],
      put: [versionMismatch],
    });
    choose("department-extension", "login");
    click("Salvar");
    await until(() => alerts(el).length > 0);

    const saveButton = buttonByText("Salvar", el) as HTMLButtonElement;
    act(() => {
      saveButton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
    });
    await flush();
    expect(sent).toHaveLength(1);

    const pressEnter = (repeat: boolean) =>
      new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
    // o jsdom não gera o clique do Enter: cancelar a tecla é o que o impede no navegador
    expect(saveButton.dispatchEvent(pressEnter(true))).toBe(false);
    expect(saveButton.dispatchEvent(pressEnter(false))).toBe(true);
  });
});
