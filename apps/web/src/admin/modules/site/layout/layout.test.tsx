/**
 * Layout do site (T117; FR-025; quickstart 19): tela "Layout", cabeçalho e rodapé no construtor
 * (blocos permitidos, salvar, conflito, cópia local, contraste, leitura), prévia e publicação.
 */
import type { MeResponse } from "@nexhub/shared";
import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import { THEME_SEED, themePalette } from "@nexhub/shared/site/theme";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buttonByText,
  err,
  fakeFetch,
  flush,
  type Handler,
  json,
  me,
  menuLabels,
  render,
  text,
  type,
  until,
} from "../../../test-utils.tsx";
import { createNode } from "../editor/model/nodes.ts";
import { applyCommand, createEditorState } from "../editor/model/state.ts";
import { clearPreviewedRevs, previewedRev, rememberPreviewedRev } from "../preview/previewed-rev.ts";

type Target = "header" | "footer";
const PATH = { header: "/admin/site/layout/cabecalho", footer: "/admin/site/layout/rodape" };
const NAME = { header: "cabeçalho", footer: "rodapé" };
const TARGETS: Target[] = ["header", "footer"];

const textNode = (id: string, words: string, style?: DocNode["style"]): DocNode => ({
  id,
  type: "Text",
  props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: words }] }] } },
  ...(style ? { style } : {}),
});
const docOf = (scope: Doc["scope"], nodes: DocNode[] = []): Doc => ({
  format: 1,
  scope,
  types: nodes.length > 0 ? { Text: 1 } : {},
  nodes,
});

const grants = (resource: string, actions: string[]): MeResponse["permissions"] =>
  actions.map((action) => ({ resource, action, scope: "all", allAreas: true, areaIds: [] }));
const person = (actions: string[], pages = ["view", "edit"]) =>
  me({
    isAdmin: false,
    user: { ...me().user, id: 7, role: { id: 9, name: "Editor", isSystem: false } },
    permissions: [...grants("site.layout", actions), ...grants("site.pages", pages)],
  });
const EDITOR = person(["view", "edit", "publish"]);

const LIVE = { number: 2, rev: 3, publishedAt: "2026-12-04T12:00:00.000Z", publishedBy: null };
const detail = (target: Target, doc: Doc = docOf(target), over: Record<string, unknown> = {}) => ({
  key: target,
  draft: { doc, rev: 4 },
  live: { ...LIVE, doc: docOf(target) },
  warnings: [],
  theme: { versionId: 3, doc: THEME_SEED },
  version: 9,
  ...over,
});
const saved = () => json(200, { version: 10, rev: 5, savedAt: "2026-12-05T14:32:00.000Z", warnings: [] });

type Put = { doc: Doc; version: number; autosave: boolean; themeVersionId?: number };
type Routes = Record<string, Handler | Handler[]>;

beforeEach(() => {
  localStorage.clear();
  clearPreviewedRevs();
  window.location.hash = "";
});
afterEach(() => {
  vi.useRealTimers();
});

const click = (b: HTMLElement | null | undefined) => {
  if (!b) throw new Error("controle não encontrado");
  act(() => b.click());
};
const button = (label: string) => buttonByText(label);
const link = (label: string) =>
  [...document.querySelectorAll("a")].find((a) => a.textContent?.trim() === label);
const paletteTypes = () =>
  [...document.querySelectorAll<HTMLElement>("[data-palette-item]")].map((i) => i.dataset.paletteItem);
const insert = (type: string) =>
  click(document.querySelector<HTMLElement>(`[data-palette-item="${type}"] button`));
const canvas = () => document.querySelector("[data-canvas]")?.textContent ?? "";

async function openEditor(
  target: Target,
  { doc = docOf(target), who = EDITOR, routes = {} }: { doc?: Doc; who?: MeResponse; routes?: Routes } = {},
) {
  const puts: Put[] = [];
  const f = fakeFetch({
    "GET /auth/me": () => json(200, who),
    "GET /public/site": () => json(200, { name: "Prefeitura" }),
    [`GET /site/globals/${target}`]: () => json(200, detail(target, doc)),
    [`PUT /site/globals/${target}/draft`]: (init) => {
      puts.push(JSON.parse(String(init?.body)));
      return saved();
    },
    ...routes,
  });
  const el = await render(`${PATH[target]}/editar`);
  await until(() => document.querySelector("[data-canvas]") !== null);
  return { el, puts, ...f };
}

// ------------------------------------------------------------------ tela "Layout"

async function openLayout(who: MeResponse, routes: Routes = {}) {
  const f = fakeFetch({
    "GET /auth/me": () => json(200, who),
    "GET /site/pages/review-count": () => json(200, { pending: 0 }),
    "GET /site/globals/header": () => json(200, detail("header")),
    "GET /site/globals/footer": () =>
      json(200, detail("footer", docOf("footer"), { live: { ...LIVE, rev: 4, doc: docOf("footer") } })),
    ...routes,
  });
  const el = await render("/admin/site/layout");
  await until(() => el.querySelectorAll("dl").length === 2);
  return { el, ...f };
}
const part = (title: string) =>
  [...document.querySelectorAll("h2")]
    .find((h) => h.textContent === title)
    ?.closest("section") as HTMLElement;

describe("tela Layout", () => {
  it("mostra a situação de cada parte e leva ao editor e à prévia", async () => {
    const { el } = await openLayout(EDITOR);
    expect(menuLabels(el)).toContain("Layout");
    expect(el.querySelector("h1")?.textContent).toBe("Layout do site");
    expect(text(part("Cabeçalho"))).toContain("Com alterações não publicadas");
    expect(text(part("Cabeçalho"))).toContain("Versão 2, em");
    expect(text(part("Rodapé"))).toContain("SituaçãoPublicadoVersão publicada");
    expect(link("Editar cabeçalho")?.getAttribute("href")).toBe("#/admin/site/layout/cabecalho/editar");
    expect(link("Editar rodapé")?.getAttribute("href")).toBe("#/admin/site/layout/rodape/editar");
    expect(link("Pré-visualizar rodapé")?.getAttribute("href")).toBe("#/admin/site/layout/rodape/previa");
  });

  it("sem site.layout não há item no menu; só com view não há Editar nem Publicar", async () => {
    fakeFetch({ "GET /auth/me": () => json(200, person([], [])) });
    expect(menuLabels(await render("/admin"))).not.toContain("Layout");

    await openLayout(person(["view"]));
    expect(link("Ver cabeçalho")).toBeDefined();
    expect(link("Pré-visualizar cabeçalho")).toBeDefined();
    expect(link("Editar cabeçalho")).toBeUndefined();
    expect(button("Publicar cabeçalho")).toBeUndefined();
  });

  it("quem edita sem publicar vê Editar, mas não Publicar", async () => {
    await openLayout(person(["view", "edit"]));
    expect(link("Editar cabeçalho")).toBeDefined();
    expect(button("Publicar cabeçalho")).toBeUndefined();
  });

  it("Publicar exige ter pré-visualizado o rascunho atual, e não um anterior", async () => {
    rememberPreviewedRev("header", 3, 7);
    await openLayout(EDITOR);
    expect(button("Publicar cabeçalho")?.disabled).toBe(true);
    expect(text(part("Cabeçalho"))).toContain("Pré-visualize o rascunho antes de publicar");
    expect(text(part("Rodapé"))).toContain("O rodapé publicado já é igual ao rascunho.");
    act(() => rememberPreviewedRev("footer", 4, 7));
    expect(button("Publicar cabeçalho")?.disabled).toBe(true);
    expect(button("Publicar rodapé")?.disabled).toBe(true);
    act(() => rememberPreviewedRev("header", 4, 7));
    expect(button("Publicar cabeçalho")?.disabled).toBe(false);
  });

  it("publica com a versão e o draftRev pré-visualizado e atualiza a situação", async () => {
    rememberPreviewedRev("header", 4, 7);
    const bodies: unknown[] = [];
    const live = { ...LIVE, number: 3, rev: 4, doc: docOf("header") };
    await openLayout(EDITOR, {
      "GET /site/globals/header": [
        () => json(200, detail("header")),
        () => json(200, detail("header", docOf("header"), { live, version: 10 })),
      ],
      "POST /site/globals/header/publish": (init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return json(200, { version: 10, liveVersion: 3 });
      },
    });
    click(button("Publicar cabeçalho"));
    await until(() => text(part("Cabeçalho")).includes("Versão 3, em"));
    await flush();
    expect(bodies).toEqual([{ version: 9, draftRev: 4 }]);
    expect(text(document.body)).toContain("Cabeçalho publicado (versão 3)");
    expect(button("Publicar cabeçalho")?.disabled).toBe(true);
    expect(document.activeElement?.textContent).toBe("Cabeçalho");
    expect(previewedRev("header", 7)).toBeUndefined();
  });

  it("rascunho mudado por outra pessoa: avisa, atualiza e exige nova prévia", async () => {
    rememberPreviewedRev("header", 4, 7);
    await openLayout(EDITOR, {
      "GET /site/globals/header": [
        () => json(200, detail("header")),
        () => json(200, detail("header", docOf("header"), { draft: { doc: docOf("header"), rev: 5 } })),
      ],
      "POST /site/globals/header/publish": () => json(409, err("conflict", { reason: "rev_mismatch" })),
    });
    click(button("Publicar cabeçalho"));
    await until(() => text(part("Cabeçalho")).includes("O rascunho mudou"));
    expect(text(part("Cabeçalho"))).toContain("O rascunho mudou desde que você abriu esta tela");
    expect(button("Publicar cabeçalho")?.disabled).toBe(true);
  });

  it("mostra os avisos e o motivo da recusa ao publicar", async () => {
    rememberPreviewedRev("header", 4, 7);
    await openLayout(EDITOR, {
      "GET /site/globals/header": () =>
        json(
          200,
          detail("header", docOf("header"), {
            warnings: [
              { path: "nodes[0]", kind: "incomplete", message: "Informe ao menos um link." },
              { path: "nodes[1]", kind: "restricted_link" },
            ],
          }),
        ),
      "POST /site/globals/header/publish": () =>
        json(
          400,
          err("validation", {
            reason: "content_invalid",
            fields: [{ path: "nodes[0]", message: "Informe ao menos um link." }],
          }),
        ),
    });
    expect(text(part("Cabeçalho"))).toContain("Avisos no cabeçalho");
    expect(text(part("Cabeçalho"))).toContain("não aparece para quem não entrou no site (nodes[1])");
    click(button("Publicar cabeçalho"));
    await until(() => text(part("Cabeçalho")).includes("O cabeçalho não foi publicado"));
    expect(text(part("Cabeçalho"))).toContain("nodes[0]: Informe ao menos um link.");
  });

  it("falha numa parte não esconde a outra e deixa tentar de novo", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /site/globals/header": [() => json(500, err("internal")), () => json(200, detail("header"))],
      "GET /site/globals/footer": () => json(200, detail("footer")),
    });
    await render("/admin/site/layout");
    await until(() => button("Tentar de novo") !== undefined && link("Editar rodapé") !== undefined);
    expect(link("Editar rodapé")).toBeDefined();
    click(button("Tentar de novo"));
    await until(() => link("Editar cabeçalho") !== undefined);
    expect(link("Editar cabeçalho")).toBeDefined();
  });
});

// ------------------------------------------------------------------ editor

describe("cabeçalho e rodapé no construtor", () => {
  it.each(TARGETS)(
    "%s: só os blocos permitidos na paleta, e os textos não falam em página",
    async (target) => {
      const { el } = await openEditor(target);
      expect(el.querySelector("h1")?.textContent).toBe(`Editar ${NAME[target]}`);
      expect(paletteTypes()).toEqual([
        "Section",
        "Text",
        "LinkBar",
        "SiteLogo",
        ...(target === "footer" ? ["FooterContacts"] : []),
      ]);
      const main = el.querySelector(".nx-editor") as HTMLElement;
      expect(text(main)).toContain(`O ${NAME[target]} aceita só os blocos abaixo.`);
      expect(text(main)).toContain(`O ${NAME[target]} ainda não tem blocos.`);
      expect(text(main)).not.toContain("Dados da página");
      // a única "página" é a inicial, para onde o logo leva
      expect(text(main).replace("link para a página inicial", "")).not.toMatch(/página/i);
      expect(link("Voltar para o layout")?.getAttribute("href")).toBe("#/admin/site/layout");
    },
  );

  it.each(TARGETS)("%s: o modelo recusa inserir ou colar blocos não permitidos, com o motivo", (target) => {
    const env = { palette: themePalette(THEME_SEED) };
    const state = createEditorState(docOf(target));
    const at = { parentId: null, index: 0 };
    expect(applyCommand(state, { type: "insert", node: "Image", target: at }, env)).toMatchObject({
      ok: false,
      message: `O bloco Imagem não é permitido no ${NAME[target]}.`,
    });
    // uma cópia com o bloco proibido dentro de uma coluna
    const section = createNode("Section");
    const column = section.children?.[0] as DocNode;
    column.children = [createNode("Button")];
    expect(applyCommand(state, { type: "insert", node: [section], target: at }, env)).toMatchObject({
      ok: false,
      message: `O bloco Botão não é permitido no ${NAME[target]}.`,
    });
    column.children = [createNode("LinkBar")];
    expect(applyCommand(state, { type: "insert", node: [section], target: at }, env).ok).toBe(true);
  });

  it.each(TARGETS)(
    "%s: Pré-visualizar salva o rascunho com o tema em uso e abre a prévia",
    async (target) => {
      const { puts } = await openEditor(target);
      insert("SiteLogo");
      expect(document.querySelector("[data-editor-announcer]")?.textContent?.trim()).toBe(
        `Logo e nome do site inserido no ${NAME[target]}, posição 1 de 1.`,
      );
      click(button("Pré-visualizar"));
      await until(() => window.location.hash === `#${PATH[target]}/previa`);
      expect(window.location.hash).toBe(`#${PATH[target]}/previa`);
      expect(puts).toHaveLength(1);
      expect(Object.keys(puts[0] ?? {}).sort()).toEqual(["autosave", "doc", "themeVersionId", "version"]);
      expect(puts[0]).toMatchObject({
        version: 9,
        autosave: false,
        themeVersionId: 3,
        doc: { scope: target, nodes: [{ type: "SiteLogo" }] },
      });
    },
  );

  it("salva sozinho em 30 s e guarda a cópia local até o servidor confirmar", async () => {
    const { el, puts } = await openEditor("footer");
    vi.useFakeTimers();
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    insert("FooterContacts");
    await wait(1_500);
    expect(localStorage.getItem("nexhub.draft.7.footer.footer")).not.toBeNull();
    await wait(30_000);
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({ autosave: true, version: 9 });
    expect(localStorage.getItem("nexhub.draft.7.footer.footer")).toBeNull();
    expect(text(el)).toContain("Salvo às");
  });

  it("conflito: avisa, recarrega, recupera a cópia e só o Salvar substitui a versão da outra pessoa", async () => {
    const puts: Put[] = [];
    const { el } = await openEditor("header", {
      routes: {
        "GET /site/globals/header": [
          () => json(200, detail("header")),
          () =>
            json(
              200,
              detail("header", docOf("header", [textNode("txt00001", "De outra pessoa")]), { version: 10 }),
            ),
        ],
        "PUT /site/globals/header/draft": (init) => {
          puts.push(JSON.parse(String(init?.body)));
          return puts.length === 1 ? json(409, err("conflict", { reason: "version_mismatch" })) : saved();
        },
      },
    });
    insert("LinkBar");
    click(button("Salvar"));
    await until(() => text(el).includes("salvou o cabeçalho"));
    expect(text(el)).not.toContain("salvou esta página");
    click(button("Recarregar"));
    await until(() => canvas().includes("De outra pessoa"));
    expect(document.activeElement).toBe(el.querySelector(".nx-editor h1"));
    click(button("Recuperar alterações não salvas"));
    await until(() => text(el).includes("até você clicar em Salvar"));
    expect(canvas()).not.toContain("De outra pessoa");

    click(button("Pré-visualizar"));
    await flush();
    expect(puts).toHaveLength(1);
    expect(window.location.hash).toBe("");
    expect(text(el)).toContain("Clique em Salvar para confirmar");
    click(button("Salvar"));
    await until(() => puts.length === 2);
    expect(puts[1]).toMatchObject({ version: 10, doc: { nodes: [{ type: "LinkBar" }] } });
  });

  it("a cópia que já chegou ao servidor (aba fechada) não é oferecida, mesmo com outra ordem de chaves", async () => {
    const node = textNode("txt00001", "Rodapé");
    const same = { props: node.props, type: node.type, id: node.id };
    localStorage.setItem(
      "nexhub.draft.7.footer.footer",
      JSON.stringify({ version: 8, savedAt: Date.now() - 1000, doc: { doc: docOf("footer", [same]) } }),
    );
    const { el } = await openEditor("footer", { doc: docOf("footer", [node]) });
    expect(text(el)).not.toContain("Recuperar alterações não salvas");
    expect(localStorage.getItem("nexhub.draft.7.footer.footer")).toBeNull();
  });

  it("link para página excluída: abre, avisa, é mantido ao editar e pode ser trocado", async () => {
    const bar: DocNode = {
      id: "barra001",
      type: "LinkBar",
      props: {
        title: "Atalhos",
        items: [
          { label: "Excluída", link: { kind: "page", pageId: 12 } },
          { label: "Saúde", link: { kind: "page", pageId: 11, slug: "saude" } },
        ],
      },
    };
    const doc = {
      ...docOf("footer", [textNode("txt00001", "Contato"), bar]),
      types: { Text: 1, LinkBar: 1 },
    };
    const warnings = [{ path: "nodes[1]", kind: "broken_link" }];
    const puts: Put[] = [];
    const { el } = await openEditor("footer", {
      routes: {
        "GET /site/page-options": () =>
          json(200, {
            items: [{ id: 11, title: "Saúde", slug: "saude", status: "published", loginOnly: false }],
          }),
        "GET /site/globals/footer": () => json(200, detail("footer", doc, { warnings })),
        "PUT /site/globals/footer/draft": (init) => {
          puts.push(JSON.parse(String(init?.body)));
          const body = {
            version: 9 + puts.length,
            rev: 4 + puts.length,
            savedAt: "2026-12-05T14:32:00.000Z",
          };
          return json(200, { ...body, warnings: puts.length === 1 ? warnings : [] });
        },
      },
    });
    const links = (put: Put | undefined) =>
      ((put?.doc.nodes[1]?.props.items ?? []) as { link: unknown }[]).map((i) => i.link);
    expect(text(el)).toContain("Há links para páginas indisponíveis");
    click(button("Barra de links “Atalhos”"));
    const field = (label: string) =>
      [...el.querySelectorAll("label")].find((l) => l.textContent === label)?.control as HTMLInputElement;
    type(field("Título (opcional)"), "Links");
    click(button("Salvar"));
    await until(() => puts.length === 1 && text(el).includes("Salvo às"));
    expect(links(puts[0])).toEqual([
      { kind: "page", pageId: 12 },
      { kind: "page", pageId: 11 },
    ]);
    expect(text(el)).toContain("Há links para páginas indisponíveis");

    const select = [...el.querySelectorAll("select")].find((s) => s.value === "12") as HTMLSelectElement;
    await until(() => select.querySelector('option[value="11"]') !== null);
    act(() => {
      select.value = "11";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    click(button("Salvar"));
    await until(() => puts.length === 2 && !text(el).includes("Há links para páginas indisponíveis"));
    expect(links(puts[1])[0]).toEqual({ kind: "page", pageId: 11 });
    expect(text(el)).not.toContain("Há links para páginas indisponíveis");
  });

  it("cópia local com bloco não permitido é recusada", async () => {
    const image = createNode("Image");
    localStorage.setItem(
      "nexhub.draft.7.header.header",
      JSON.stringify({
        version: 9,
        savedAt: Date.now() - 1000,
        doc: { doc: { ...docOf("header", [image]), types: { Image: 1 } } },
      }),
    );
    const { el } = await openEditor("header", {
      doc: docOf("header", [textNode("txt00001", "Do servidor")]),
    });
    click(button("Recuperar alterações não salvas"));
    await until(() => text(el).includes("não pôde ser lida"));
    expect(text(el)).toContain("não pôde ser lida e foi descartada");
    expect(canvas()).toContain("Do servidor");
  });

  it("tema trocado durante a edição: mostra o contraste e leva ao bloco", async () => {
    const theme = {
      versionId: 4,
      doc: { ...THEME_SEED, colors: { ...THEME_SEED.colors, primary: "#141634" } },
    };
    const node = textNode("txt00001", "Contato", {
      bg: { color: { token: "primary" } },
      text: { color: { hex: "#8c8ca0" } },
    });
    // com o tema aberto o texto passa; com o novo, não
    const open = { ...THEME_SEED, colors: { ...THEME_SEED.colors, primary: "#000000" } };
    const themeNow = { ...theme, doc: { ...theme.doc, colors: { ...theme.doc.colors, primary: "#8080a0" } } };
    const { el } = await openEditor("footer", {
      routes: {
        "GET /site/globals/footer": () =>
          json(200, detail("footer", docOf("footer", [node]), { theme: { versionId: 3, doc: open } })),
        "PUT /site/globals/footer/draft": () =>
          json(
            400,
            err("validation", {
              reason: "contrast_insufficient",
              fields: [{ path: "nodes[0]" }],
              theme: themeNow,
            }),
          ),
      },
    });
    insert("LinkBar");
    click(button("Salvar"));
    await until(() => text(el).includes("contraste insuficiente"));
    expect(text(el)).toContain("O tema do site mudou e 1 bloco ficou com contraste insuficiente.");
    click(button("Ir para o primeiro"));
    await flush();
    expect(document.querySelector('[data-node-frame="txt00001"]')?.hasAttribute("data-selected")).toBe(true);
  });

  it("só com view: abre em leitura, sem controles de edição, sem cópia local e sem gravar", async () => {
    const doc = docOf("header", [textNode("txt00001", "Bem-vindo"), textNode("txt00002", "Prefeitura")]);
    localStorage.setItem(
      "nexhub.draft.7.header.header",
      JSON.stringify({ version: 9, savedAt: Date.now(), doc: { doc: docOf("header") } }),
    );
    const { el, puts } = await openEditor("header", { doc, who: person(["view"]) });
    expect(text(el)).toContain("Você pode ver o cabeçalho, mas não editá-lo.");
    expect(text(el)).not.toContain("Recuperar alterações não salvas");
    for (const label of ["Salvar", "Desfazer", "Refazer"]) expect(button(label)).toBeUndefined();
    expect(paletteTypes()).toEqual([]);
    expect(el.querySelector('[aria-label^="Arrastar"], [aria-label^="Ações de"]')).toBeNull();

    const first = el.querySelector<HTMLElement>('[data-tree-id="txt00001"]') as HTMLElement;
    const press = (init: KeyboardEventInit) =>
      act(
        () =>
          void first.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
          ),
      );
    const announced = () => document.querySelector("[data-editor-announcer]")?.textContent?.trim();
    act(() => first.focus());
    press({ key: "ArrowDown", altKey: true });
    expect(canvas().indexOf("Bem-vindo")).toBeLessThan(canvas().indexOf("Prefeitura"));
    expect(announced()).toBe("");
    // o modelo também recusa, não só os controles escondidos
    press({ key: "z", ctrlKey: true });
    expect(announced()).toBe("O documento está aberto só para leitura.");
    click(button("Pré-visualizar"));
    await until(() => window.location.hash === "#/admin/site/layout/cabecalho/previa");
    expect(window.location.hash).toBe("#/admin/site/layout/cabecalho/previa");
    expect(puts).toEqual([]);
  });

  it("editar sem ver páginas: avisa e não pede imagens ao servidor (recusa auditada)", async () => {
    const { el, calls } = await openEditor("header", { who: person(["view", "edit"], []) });
    expect(text(el)).toContain("Seu perfil não pode ver as páginas do site");
    insert("SiteLogo");
    expect(text(el)).toContain("não dá para escolher imagens aqui");
    expect(button("Escolher da biblioteca")).toBeUndefined();
    insert("LinkBar");
    click(button("Adicionar link"));
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    expect(text(el)).toContain("não dá para escolher páginas aqui");
    expect(calls.filter((c) => c.includes("/site/images") || c.includes("/site/page-options"))).toEqual([]);
  });

  it("formato mais novo: recusa com o texto do rodapé", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /site/globals/footer": () =>
        json(200, detail("footer", { ...docOf("footer", [textNode("txt00001", "x")]), types: { Text: 99 } })),
    });
    const el = await render(`${PATH.footer}/editar`);
    await until(() => text(el).includes("não pode ser editado"));
    expect(text(el)).toContain("O rodapé não pode ser editado nesta versão do Nexhub");
    expect(el.querySelector("h1")?.textContent).toBe("Editar rodapé");
  });
});

// ------------------------------------------------------------------ prévia

describe("pré-visualização do cabeçalho e do rodapé", () => {
  it.each(TARGETS)("%s: mostra o rascunho em volta da página inicial, nas três larguras", async (target) => {
    const draft = docOf(target, [textNode("parte001", "Rascunho da parte")]);
    const bodies: unknown[] = [];
    fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /public/site": () => json(200, { name: "Prefeitura" }),
      "GET /public/pages/home": () =>
        json(200, {
          page: { title: "Início do site", doc: docOf("page", [textNode("corpo001", "Corpo da inicial")]) },
        }),
      [`GET /site/globals/${target}`]: () => json(200, detail(target, draft)),
      "POST /site/preview": (init) => {
        bodies.push(JSON.parse(String(init?.body)));
        // como o servidor: o documento enviado em `doc` e no lugar dele no casco
        return json(200, {
          doc: draft,
          nav: [],
          header: docOf("header"),
          footer: docOf("footer"),
          [target]: draft,
          theme: THEME_SEED,
          warnings: [],
        });
      },
    });
    const el = await render(`${PATH[target]}/previa`);
    const frame = () => el.querySelector<HTMLElement>('[data-testid="preview-site"]');
    await until(() => frame() !== null);
    expect(el.querySelector("h1")?.textContent).toBe(`Pré-visualizar ${NAME[target]}`);
    expect(bodies).toEqual([{ target, doc: draft, globals: "live", as: "anonymous" }]);
    expect(frame()?.querySelector(`.nx-${target}`)?.textContent).toContain("Rascunho da parte");
    expect(frame()?.querySelector("article")?.textContent).toContain("Corpo da inicial");
    expect(frame()?.querySelector("article")?.textContent).not.toContain("Rascunho da parte");
    expect([...el.querySelectorAll("legend")].map((l) => l.textContent)).toContain(
      target === "header" ? "Menu e rodapé" : "Menu e cabeçalho",
    );
    for (const [label, width] of [
      ["Celular (390 px)", "mobile"],
      ["Tablet (768 px)", "tablet"],
      ["Computador (1280 px)", "desktop"],
    ]) {
      click([...el.querySelectorAll("label")].find((l) => l.textContent === label)?.querySelector("input"));
      expect(frame()?.dataset.width).toBe(width);
    }
    expect(previewedRev(target, 7)).toBe(4);
    expect(previewedRev(target === "header" ? "footer" : "header", 7)).toBeUndefined();
  });

  it("prévia que falhou não libera a publicação", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /public/site": () => json(200, { name: "Prefeitura" }),
      "GET /public/pages/home": () => json(404, err("not_found")),
      "GET /site/globals/header": () => json(200, detail("header")),
      "POST /site/preview": () => json(500, err("internal")),
    });
    const el = await render(`${PATH.header}/previa`);
    await until(() => text(el).includes("Tentar de novo"));
    expect(text(el)).toContain("Tentar de novo");
    expect(previewedRev("header", 7)).toBeUndefined();
  });
});
