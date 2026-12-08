/**
 * `EditorScreen` (T090): abertura com migração e recusa de formato mais novo (FR-013), a tela
 * montada (paleta, Estrutura, canvas, propriedades), o "Salvar" manual com o corpo do
 * `PUT …/draft`, desfazer pelos botões e pelo teclado e a pré-visualização que salva antes.
 */
import type { MeResponse } from "@nexhub/shared";
import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import type { MigrationRegistry } from "@nexhub/shared/site/migrations";
import { THEME_SEED } from "@nexhub/shared/site/theme";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buttonByText,
  err,
  fakeFetch,
  flush,
  json,
  me,
  render,
  text,
  type,
  unmount,
  until,
} from "../../../test-utils.tsx";
import { EDITOR_TEXT } from "./i18n.ts";
import { historyKey, isPageContent, pageDraftBody } from "./index.tsx";
import { openDoc } from "./open.ts";

const textNode = (id: string, words: string): DocNode => ({
  id,
  type: "Text",
  props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: words }] }] } },
});

const pageDoc = (nodes: DocNode[], types: Doc["types"] = { Text: 1 }): Doc => ({
  format: 1,
  scope: "page",
  types,
  nodes,
});

afterEach(() => {
  localStorage.clear();
});

// ------------------------------------------------------------------ funções puras

describe("openDoc (FR-013)", () => {
  it("devolve o documento atual sem mudança", () => {
    const doc = pageDoc([textNode("txt00001", "Olá")]);
    const r = openDoc(doc);
    expect(r).toEqual({ ok: true, doc, migrated: false });
  });

  it("converte um formato antigo ao abrir, sem alterar o objeto recebido", () => {
    const migrations: MigrationRegistry = {
      Text: [
        {
          from: 1,
          to: 2,
          up: (n) => ({ ...n, props: { ...n.props, convertido: true } }),
        },
      ],
    };
    const doc = pageDoc([textNode("txt00001", "Olá")]);
    const before = JSON.stringify(doc);
    const r = openDoc(doc, "page", { migrations, versions: { Text: 2 } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.migrated).toBe(true);
    expect(r.doc.types.Text).toBe(2);
    expect(r.doc.nodes[0]?.props.convertido).toBe(true);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("recusa tipo numa versão mais nova que a conhecida, com mensagem em pt-BR", () => {
    const r = openDoc(pageDoc([textNode("txt00001", "Olá")], { Text: 99 }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.kind).toBe("newer");
    expect(r.title).toBe(EDITOR_TEXT.newerFormat);
    expect(r.lines.join(" ")).toContain("versão mais nova (99)");
    expect(r.newer).toEqual([{ type: "Text", version: 99, known: 1 }]);
  });

  it("recusa documento de outro escopo ou sem o formato esperado", () => {
    expect(openDoc({ ...pageDoc([]), scope: "header" })).toMatchObject({ ok: false, kind: "invalid" });
    expect(openDoc({ format: 2, scope: "page", types: {}, nodes: [] })).toMatchObject({ ok: false });
    expect(openDoc(null)).toMatchObject({ ok: false, kind: "invalid" });
  });
});

describe("apoio do EditorScreen", () => {
  const key = (k: string, over: Partial<KeyboardEvent> = {}, target: Element = document.body) =>
    historyKey({
      key: k,
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      target,
      ...over,
    } as never);

  it("Ctrl+Z desfaz; Ctrl+Shift+Z e Ctrl+Y refazem; campos de texto ficam com o próprio desfazer", () => {
    expect(key("z")).toBe("undo");
    expect(key("Z", { shiftKey: true })).toBe("redo");
    expect(key("y")).toBe("redo");
    expect(key("z", { ctrlKey: false, metaKey: true })).toBe("undo");
    expect(key("z", { ctrlKey: false })).toBeNull();
    expect(key("z", { altKey: true })).toBeNull();
    const input = document.createElement("input");
    expect(key("z", {}, input)).toBeNull();
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const inner = document.createElement("p");
    editable.append(inner);
    expect(key("z", {}, inner)).toBeNull();
  });

  it("monta o corpo do PUT …/draft com o tema em uso", () => {
    const doc = pageDoc([]);
    const content = { title: "Serviços", loginOnly: true, doc };
    expect(pageDraftBody({ content, version: 4, autosave: true, themeVersionId: 3 })).toEqual({
      title: "Serviços",
      loginOnly: true,
      doc,
      version: 4,
      autosave: true,
      themeVersionId: 3,
    });
    expect(
      pageDraftBody({ content, version: 4, autosave: false, themeVersionId: undefined }),
    ).not.toHaveProperty("themeVersionId");
    expect(isPageContent(content)).toBe(true);
    expect(isPageContent({ title: "x", doc })).toBe(false);
  });
});

// ------------------------------------------------------------------ tela

const EDITOR: MeResponse = me({
  isAdmin: false,
  user: { ...me().user, id: 7, displayName: "Edu", role: { id: 9, name: "Editor", isSystem: false } },
  permissions: ["view", "create", "edit", "publish"].map((action) => ({
    resource: "site.pages",
    action,
    scope: "all" as const,
    allAreas: true,
    areaIds: [],
  })),
});

function detail(doc: unknown) {
  return {
    id: 5,
    slug: "servicos",
    slugLocked: false,
    isHome: false,
    areaId: null,
    owner: { id: 7, displayName: "Edu" },
    draft: { title: "Serviços", loginOnly: false, doc, rev: 4, savedAt: "2026-12-04T12:00:00.000Z" },
    live: null,
    review: { state: "none" },
    warnings: [],
    theme: { versionId: 3, doc: THEME_SEED },
    version: 9,
  };
}

const saved = (version = 10) =>
  json(200, { version, rev: 5, savedAt: "2026-12-05T14:32:00.000Z", warnings: [] });

const click = (b: HTMLElement | null | undefined) => {
  if (!b) throw new Error("botão não encontrado");
  act(() => b.click());
};

async function open(routes: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch({
    "GET /auth/me": () => json(200, EDITOR),
    "GET /public/site": () => json(200, { name: "Prefeitura" }),
    ...routes,
  });
  const el = await render("/admin/site/paginas/5/editar");
  return { el, ...f };
}

describe("EditorScreen (T090)", () => {
  it("abre a página com paleta, Estrutura, canvas e propriedades, e o Salvar grava o rascunho", async () => {
    const puts: unknown[] = [];
    const { el } = await open({
      "GET /site/pages/5": () => json(200, detail(pageDoc([textNode("txt00001", "Bem-vindo")]))),
      "PUT /site/pages/5/draft": (init) => {
        puts.push(JSON.parse(String(init?.body)));
        return saved();
      },
    });
    await until(() => text(el).includes("Editar: Serviços"));
    expect(el.querySelector("h1")?.textContent).toBe("Editar: Serviços");
    expect(el.querySelector('section[aria-label="Blocos"]')).not.toBeNull();
    expect(el.querySelector('section[aria-label="Estrutura"]')).not.toBeNull();
    expect(el.querySelector("[data-canvas]")?.textContent).toContain("Bem-vindo");
    expect(text(el)).toContain("Selecione um bloco");
    expect(buttonByText(EDITOR_TEXT.undo, el)?.disabled).toBe(true);

    click(buttonByText(EDITOR_TEXT.save, el));
    await until(() => puts.length === 1 && text(el).includes("Salvo às"));
    expect(puts[0]).toMatchObject({
      title: "Serviços",
      loginOnly: false,
      version: 9,
      autosave: false,
      themeVersionId: 3,
      doc: { scope: "page", nodes: [{ id: "txt00001", type: "Text" }] },
    });
  });

  it("insere pela paleta e desfaz pelo botão e pelo teclado", async () => {
    const { el } = await open({
      "GET /site/pages/5": () => json(200, detail(pageDoc([]))),
      "PUT /site/pages/5/draft": () => saved(),
    });
    await until(() => el.querySelector('[data-palette-item="Section"] button') !== null);
    const nodes = () => el.querySelectorAll('[role="treeitem"]').length;
    expect(nodes()).toBe(0);

    click(el.querySelector<HTMLButtonElement>('[data-palette-item="Section"] button'));
    await until(() => nodes() > 0);
    expect(text(el)).toContain("Alterações não salvas");
    click(buttonByText(EDITOR_TEXT.undo, el));
    await until(() => nodes() === 0);

    click(buttonByText(EDITOR_TEXT.redo, el));
    await until(() => nodes() > 0);
    const bar = el.querySelector('[role="toolbar"]') as HTMLElement;
    act(() => {
      bar.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    });
    await until(() => nodes() === 0);
    expect(el.querySelector("[data-editor-announcer]")?.textContent?.trim()).toBe(EDITOR_TEXT.undone);
  });

  it("Pré-visualizar salva o que está pendente e abre a pré-visualização", async () => {
    const puts: unknown[] = [];
    const { el } = await open({
      "GET /site/pages/5": () => json(200, detail(pageDoc([]))),
      "PUT /site/pages/5/draft": (init) => {
        puts.push(JSON.parse(String(init?.body)));
        return saved();
      },
    });
    await until(() => el.querySelector('[data-palette-item="Section"] button') !== null);
    click(el.querySelector<HTMLButtonElement>('[data-palette-item="Section"] button'));
    click(buttonByText(EDITOR_TEXT.preview, el));
    await until(() => window.location.hash === "#/admin/site/paginas/5/previa");
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({ autosave: false });
  });

  it("link para página indisponível chega sem slug: abre, avisa e é mantido ao editar e salvar", async () => {
    const button: DocNode = {
      id: "botao001",
      type: "Button",
      props: { label: "Obras", link: { kind: "page", pageId: 13 }, variant: "primary" },
    };
    const puts: { doc: Doc }[] = [];
    const { el } = await open({
      "GET /site/pages/5": () =>
        json(200, {
          ...detail(pageDoc([button], { Button: 1 })),
          warnings: [{ path: "nodes[0]", kind: "broken_link" }],
        }),
      "GET /site/page-options": () => json(200, { items: [] }),
      "PUT /site/pages/5/draft": (init) => {
        puts.push(JSON.parse(String(init?.body)));
        return saved();
      },
    });
    await until(() => text(el).includes(EDITOR_TEXT.brokenLinks));
    click(buttonByText("Botão “Obras”", el));
    const label = [...el.querySelectorAll("label")].find(
      (l) => (l.control as HTMLInputElement)?.value === "Obras",
    )?.control as HTMLInputElement;
    type(label, "Obras públicas");
    click(buttonByText(EDITOR_TEXT.save, el));
    await until(() => puts.length === 1 && !text(el).includes(EDITOR_TEXT.brokenLinks));
    expect(puts[0]?.doc.nodes[0]?.props).toMatchObject({
      label: "Obras públicas",
      link: { kind: "page", pageId: 13 },
    });
    expect(text(el)).not.toContain(EDITOR_TEXT.brokenLinks);
  });

  const directoryPage = (categoryIds: number[]) =>
    detail(
      pageDoc(
        [
          textNode("txt00001", "Olá"),
          { id: "dir00001", type: "Directory", props: { kinds: ["department"], categoryIds } },
        ],
        { Text: 1, Directory: 1 },
      ),
    );
  const canSeeDirectory = () =>
    json(200, {
      ...EDITOR,
      permissions: [
        ...EDITOR.permissions,
        { resource: "directory.entries", action: "view", scope: "all", allAreas: true, areaIds: [] },
      ],
    });
  const category = { id: 1, kind: "department", name: "Secretarias", position: 0, itemCount: 2, version: 1 };
  const emptyDirectory = () =>
    json(200, {
      visibility: { department: {}, system: {} },
      categories: [],
      departments: [],
      systems: [],
    });

  it.each(["manual", "automático"])(
    "categoria do Diretório excluída: a recusa do salvamento %s leva ao bloco, e retirá-la salva sem perder o resto",
    async (mode) => {
      type Put = { title: string; autosave: boolean; doc: Doc };
      const puts: Put[] = [];
      // a categoria 9 é excluída enquanto o editor está aberto com o bloco já selecionado
      const deleted = { ...category, id: 9, name: "Antiga" };
      const { el } = await open({
        "GET /auth/me": canSeeDirectory,
        "GET /public/directory": emptyDirectory,
        "GET /directory/categories": [
          () => json(200, { items: [category, deleted] }),
          () => json(200, { items: [category] }),
        ],
        "GET /site/pages/5": () => json(200, directoryPage([1, 9])),
        "PUT /site/pages/5/draft": (init) => {
          const put = JSON.parse(String(init?.body)) as Put;
          puts.push(put);
          const ids = put.doc.nodes[1]?.props.categoryIds as number[];
          return ids.includes(9)
            ? json(
                400,
                err("validation", {
                  reason: "content_invalid",
                  message: "Conteúdo inválido.",
                  fields: [
                    {
                      path: "nodes[1]",
                      field: "props.categoryIds",
                      message: "Uma categoria escolhida não existe mais. Escolha de novo.",
                    },
                  ],
                }),
              )
            : saved();
        },
      });
      await until(() => el.querySelector('[data-frame-select="dir00001"]') !== null);
      click(el.querySelector<HTMLElement>('[data-frame-select="dir00001"]'));
      await until(() => text(el).includes("Antiga"));
      type(el.querySelector('input[maxlength="120"]') as HTMLInputElement, "Serviços e contatos");
      if (mode === "manual") click(buttonByText(EDITOR_TEXT.save, el));
      else {
        // aba oculta: salva automaticamente na hora
        const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        act(() => void document.dispatchEvent(new Event("visibilitychange")));
        state.mockRestore();
      }
      await until(() => text(el).includes("Uma categoria escolhida não existe mais."));
      expect(puts[0]?.autosave).toBe(mode !== "manual");

      click(buttonByText("Ir para o bloco", el));
      // a lista é lida de novo: o campo já sabe que a categoria saiu
      await until(() => text(el).includes("Categoria nº 9 (excluída)"));
      click(el.querySelector<HTMLElement>('button[aria-label="Retirar Categoria nº 9 (excluída)"]'));
      click(buttonByText(EDITOR_TEXT.save, el));
      await until(() => puts.length === 2 && text(el).includes("Salvo às"));
      expect(puts[1]?.title).toBe("Serviços e contatos");
      expect(puts[1]?.doc.nodes[1]?.props.categoryIds).toEqual([1]);
      expect(text(el)).not.toContain("Uma categoria escolhida não existe mais.");
    },
  );

  it("perfil sem o diretório: o campo explica e não busca as categorias", async () => {
    const { el, calls } = await open({
      "GET /public/directory": emptyDirectory,
      "GET /site/pages/5": () => json(200, directoryPage([1])),
    });
    await until(() => el.querySelector('[data-frame-select="dir00001"]') !== null);
    click(el.querySelector<HTMLElement>('[data-frame-select="dir00001"]'));
    await until(() => text(el).includes("Seu perfil não pode ver o diretório"));
    await flush();
    expect(calls.filter((c) => c.includes("/directory/categories"))).toEqual([]);
  });

  it("Diretório no canvas: pedido sem login, controles inertes e nenhum pedido novo ao editar", async () => {
    const { el, fetch } = await open({
      "GET /public/directory": () =>
        json(200, { visibility: {}, categories: [], departments: [{ id: 1, name: "Saúde" }], systems: [] }),
      "GET /site/pages/5": () => json(200, directoryPage([])),
    });
    const canvas = () => el.querySelector<HTMLElement>("[data-canvas]");
    await until(() => canvas()?.textContent?.includes("Saúde") === true);
    expect(canvas()?.querySelector('input[type="search"]')?.closest("[inert]")).not.toBeNull();
    const sent = () => fetch.mock.calls.filter(([u]) => String(u).includes("/public/directory"));
    const before = sent().length;
    expect(sent().map(([, init]) => init?.credentials)).toEqual(Array(before).fill("omit"));
    click(el.querySelector<HTMLElement>('[data-frame-select="dir00001"]'));
    const field = () =>
      [...el.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Título (opcional)"));
    await until(() => field() !== undefined);
    type(document.getElementById(field()?.htmlFor ?? "") as HTMLInputElement, "Contatos");
    await until(() => canvas()?.querySelector("h2")?.textContent === "Contatos");
    expect(canvas()?.querySelector("h2")?.textContent).toBe("Contatos");
    expect(sent()).toHaveLength(before);
    // a saída com alterações grava a cópia local, que não pode passar para o próximo teste
    unmount();
  });

  it("a recusa do Salvar some quando o salvamento automático seguinte é aceito", async () => {
    let refuse = true;
    const { el } = await open({
      "GET /site/pages/5": () => json(200, detail(pageDoc([textNode("txt00001", "Olá")]))),
      "PUT /site/pages/5/draft": () =>
        refuse
          ? json(
              400,
              err("validation", {
                reason: "content_invalid",
                fields: [{ path: "nodes[0]", field: "props", message: "Recusado." }],
              }),
            )
          : saved(),
    });
    await until(() => text(el).includes("Editar: Serviços"));
    type(el.querySelector('input[maxlength="120"]') as HTMLInputElement, "Outro título");
    click(buttonByText(EDITOR_TEXT.save, el));
    await until(() => buttonByText("Ir para o bloco", el) !== undefined);
    expect(buttonByText("Ir para o bloco", el)).toBeDefined();
    refuse = false;
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    state.mockRestore();
    await until(() => buttonByText("Ir para o bloco", el) === undefined);
    expect(buttonByText("Ir para o bloco", el)).toBeUndefined();
  });

  it("título vazio não é salvo e mostra o motivo", async () => {
    const { el, calls } = await open({ "GET /site/pages/5": () => json(200, detail(pageDoc([]))) });
    await until(() => text(el).includes("Editar: Serviços"));
    const input = [...el.querySelectorAll("label")].find((l) => l.textContent?.startsWith(EDITOR_TEXT.title))
      ?.control as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      setter?.call(input, "   ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click(buttonByText(EDITOR_TEXT.save, el));
    await until(() => input.getAttribute("aria-invalid") === "true");
    expect(calls.filter((c) => c.startsWith("PUT"))).toEqual([]);
    expect(el.querySelector("h1")?.textContent).toBe(EDITOR_TEXT.fallbackHeading);
  });

  it("formato mais novo vindo do servidor: recusa a edição com mensagem (FR-013)", async () => {
    const { el } = await open({
      "GET /site/pages/5": () =>
        json(
          400,
          err("validation", {
            reason: "content_invalid",
            fields: [
              {
                path: "",
                field: "types.Text",
                message: "O bloco Texto está numa versão mais nova (2) que a conhecida (1).",
              },
            ],
          }),
        ),
    });
    await until(() => text(el).includes(EDITOR_TEXT.newerFormat));
    expect(text(el)).toContain(EDITOR_TEXT.newerFormatBody);
    expect(text(el)).toContain("versão mais nova (2)");
    expect(el.querySelector("[data-canvas]")).toBeNull();
  });

  it("formato mais novo no documento recebido: o editor não abre", async () => {
    const { el } = await open({
      "GET /site/pages/5": () => json(200, detail(pageDoc([textNode("txt00001", "Olá")], { Text: 7 }))),
    });
    await until(() => text(el).includes(EDITOR_TEXT.newerFormat));
    expect(text(el)).toContain("versão mais nova (7)");
    expect(el.querySelector("[data-canvas]")).toBeNull();
  });

  it("oferece recuperar a cópia local mais nova que o rascunho do servidor", async () => {
    const copy = {
      version: 9,
      savedAt: Date.now() - 60_000,
      doc: { title: "Serviços (cópia)", loginOnly: true, doc: pageDoc([textNode("txt00009", "Da cópia")]) },
    };
    localStorage.setItem("nexhub.draft.7.page.5", JSON.stringify(copy));
    const server = detail(pageDoc([]));
    server.draft.savedAt = new Date(Date.now() - 3_600_000).toISOString();
    const { el } = await open({
      "GET /site/pages/5": () => json(200, server),
      "PUT /site/pages/5/draft": () => saved(),
    });
    await until(() => text(el).includes("Recuperar alterações não salvas"));
    click(buttonByText("Recuperar alterações não salvas", el));
    await until(() => el.querySelector("[data-canvas]")?.textContent?.includes("Da cópia") === true);
    expect(el.querySelector("h1")?.textContent).toBe("Editar: Serviços (cópia)");
    expect(text(el)).toContain("Alterações não salvas");
  });

  it("cópia recuperada sobre a versão de outra pessoa: Pré-visualizar pede o Salvar antes de gravar", async () => {
    const copy = {
      version: 8, // outra pessoa salvou a versão 9 depois
      savedAt: Date.now() - 60_000,
      doc: { title: "Serviços (cópia)", loginOnly: false, doc: pageDoc([textNode("txt00009", "Da cópia")]) },
    };
    localStorage.setItem("nexhub.draft.7.page.5", JSON.stringify(copy));
    const server = detail(pageDoc([textNode("txt00001", "De outra pessoa")]));
    server.draft.savedAt = new Date(Date.now() - 3_600_000).toISOString();
    const { el, calls } = await open({
      "GET /site/pages/5": () => json(200, server),
      "PUT /site/pages/5/draft": () => saved(),
    });
    const puts = () => calls.filter((c) => c.startsWith("PUT ")).length;
    await until(() => text(el).includes("Recuperar alterações não salvas"));
    click(buttonByText("Recuperar alterações não salvas", el));
    await until(() => text(el).includes("até você clicar em Salvar"));

    window.location.hash = "#/admin/site/paginas/5/editar";
    click(buttonByText(EDITOR_TEXT.preview, el));
    await flush();
    expect(puts()).toBe(0);
    expect(window.location.hash).toBe("#/admin/site/paginas/5/editar");
    expect(text(el)).toContain(EDITOR_TEXT.confirmBeforePreview);

    click(buttonByText(EDITOR_TEXT.save, el));
    await until(() => text(el).includes("Salvo às"));
    expect(puts()).toBe(1);
    expect(text(el)).not.toContain(EDITOR_TEXT.confirmBeforePreview);
    click(buttonByText(EDITOR_TEXT.preview, el));
    await until(() => window.location.hash === "#/admin/site/paginas/5/previa");
    expect(window.location.hash).toBe("#/admin/site/paginas/5/previa");
    expect(puts()).toBe(1);
  });

  it("com uma recuperação por decidir não edita nem salva; Descartar libera e leva o foco ao título", async () => {
    const key = "nexhub.draft.7.page.5";
    const content = { title: "Cópia", loginOnly: false, doc: pageDoc([textNode("txt00009", "Da cópia")]) };
    localStorage.setItem(key, JSON.stringify({ version: 8, savedAt: Date.now() - 60_000, doc: content }));
    const { el, calls } = await open({
      "GET /site/pages/5": () => json(200, detail(pageDoc([textNode("txt00001", "Do servidor")]))),
    });
    await until(() => text(el).includes(EDITOR_TEXT.decideRecovery));
    const title = () => el.querySelector<HTMLInputElement>(".nx-editor-settings input[required]");
    const palette = () => el.querySelector("[data-palette-item]");
    expect(palette()).toBeNull();
    expect(title()?.readOnly).toBe(true);
    expect(buttonByText(EDITOR_TEXT.save, el)?.disabled).toBe(true);
    click(buttonByText(EDITOR_TEXT.save, el));
    await flush();
    expect(localStorage.getItem(key)).not.toBeNull();

    click(buttonByText("Descartar", el));
    await flush();
    expect(localStorage.getItem(key)).toBeNull();
    expect(palette()).not.toBeNull();
    expect(title()?.readOnly).toBe(false);
    expect(buttonByText(EDITOR_TEXT.save, el)?.disabled).toBe(false);
    expect(document.activeElement).toBe(el.querySelector(".nx-editor h1"));
    expect(calls.filter((c) => c.startsWith("PUT "))).toEqual([]);
  });

  it("descarta a cópia local que não passa na validação do esquema atual", async () => {
    const bad = pageDoc([{ id: "txt00009", type: "Text", props: { content: "<b>html</b>" } }]);
    const copy = {
      version: 8, // sobre a versão de outra pessoa: nada recuperado, nada a confirmar
      savedAt: Date.now() - 60_000,
      doc: { title: "Serviços (cópia)", loginOnly: false, doc: bad },
    };
    localStorage.setItem("nexhub.draft.7.page.5", JSON.stringify(copy));
    const server = detail(pageDoc([textNode("txt00001", "Do servidor")]));
    server.draft.savedAt = new Date(Date.now() - 3_600_000).toISOString();
    const { el } = await open({
      "GET /site/pages/5": () => json(200, server),
      "PUT /site/pages/5/draft": () => saved(),
    });
    await until(() => text(el).includes("Recuperar alterações não salvas"));
    click(buttonByText("Recuperar alterações não salvas", el));
    await until(() => text(el).includes(EDITOR_TEXT.recoveredInvalid));
    expect(el.querySelector("[data-canvas]")?.textContent).toContain("Do servidor");
    expect(el.querySelector("h1")?.textContent).toBe("Editar: Serviços");
    expect(localStorage.getItem("nexhub.draft.7.page.5")).toBeNull();
    expect(text(el)).not.toContain("até você clicar em Salvar");
  });
});
