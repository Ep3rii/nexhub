/**
 * Editor de menu (T116; FR-023, FR-024; quickstart 19 e 20): árvore, teclado, limites, aviso de
 * página indisponível, itens incompletos, somente leitura, salvar, conflito, prévia e publicação.
 */
import type { MeResponse } from "@nexhub/shared";
import type { NavDoc, NavItem } from "@nexhub/shared/site/nav";
import { THEME_SEED } from "@nexhub/shared/site/theme";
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
  unmount,
  until,
} from "../../../test-utils.tsx";
import { clearPreviewedRevs, previewedRev, rememberPreviewedRev } from "../preview/previewed-rev.ts";
import { addItem, incompleteItems, moveItem, openNav } from "./nav-model.ts";

const url = (id: string, label: string) => ({
  id,
  label,
  link: { kind: "url" as const, href: `https://${id}.example` },
});
const page = (id: string, label: string, pageId: number) => ({
  id,
  label,
  link: { kind: "page" as const, pageId },
});
const group = (id: string, label: string, children: ReturnType<typeof url | typeof page>[]) => ({
  id,
  label,
  children,
});
const nav = (...items: NavItem[]): NavDoc => ({ v: 1, items });
const many = (n: number, prefix: string) =>
  Array.from({ length: n }, (_, i) => url(`${prefix}${String(i).padStart(6, "0")}`, `Item ${i + 1}`));

const BASE = nav(
  group("grupo001", "Serviços", [page("pagina01", "Saúde", 11), url("link0001", "Protocolo")]),
  page("pagina02", "Contato", 12),
  url("link0002", "Portal"),
);

beforeEach(() => {
  localStorage.clear();
  clearPreviewedRevs();
});
afterEach(() => {
  vi.useRealTimers();
});

// ------------------------------------------------------------------ funções puras

describe("nav-model", () => {
  it("recusa o 51º item, o 21º do grupo e um 3º nível, com o motivo", () => {
    expect(addItem(nav(...many(50, "aa")), url("novo0001", "Novo"), null)).toMatchObject({
      ok: false,
      message: expect.stringContaining("50 itens"),
    });
    const full = nav(group("grupo001", "Cheio", many(20, "bb")), url("link0002", "Portal"));
    const refusal = { ok: false, message: expect.stringContaining("já tem 20 itens") };
    expect(addItem(full, url("novo0001", "Novo"), "grupo001")).toMatchObject(refusal);
    expect(moveItem(full, "link0002", "indent")).toMatchObject(refusal);
    const twoGroups = nav(group("grupo001", "A", []), group("grupo002", "B", []));
    expect(moveItem(twoGroups, "grupo002", "indent")).toMatchObject({
      ok: false,
      message: expect.stringContaining("2 níveis"),
    });
  });

  it("abre só estruturas válidas, aceita itens incompletos e tira os campos resolvidos", () => {
    const resolved = { ...page("pagina01", "Saúde", 11), link: { kind: "page", pageId: 11, slug: "saude" } };
    expect(openNav({ v: 1, items: [resolved] })).toEqual(nav(page("pagina01", "Saúde", 11)));
    const draft = nav(group("grupo001", "Vazio", []), { ...url("link0001", ""), label: " " });
    expect(openNav(draft)).toEqual(draft);
    expect(incompleteItems(draft).map((i) => i.item.id)).toEqual(["grupo001", "link0001"]);
    expect(openNav({ v: 2, items: [] })).toBeNull();
    expect(openNav(nav(url("link0001", "A"), url("link0001", "B")))).toBeNull();
    expect(
      openNav({ v: 1, items: [{ id: "grupo001", label: "A", children: [group("g2", "B", [])] }] }),
    ).toBeNull();
    expect(
      openNav({ v: 1, items: [{ id: "link0001", label: "A", link: { kind: "unavailable" } }] }),
    ).toBeNull();
  });
});

// ------------------------------------------------------------------ tela

const grants = (resource: string, actions: string[]): MeResponse["permissions"] =>
  actions.map((action) => ({ resource, action, scope: "all", allAreas: true, areaIds: [] }));

const person = (actions: string[], pages = ["view"]) =>
  me({
    isAdmin: false,
    user: { ...me().user, id: 7, role: { id: 9, name: "Editor", isSystem: false } },
    permissions: [...grants("site.navigation", actions), ...grants("site.pages", pages)],
  });
const EDITOR = person(["view", "edit", "publish"]);

const detail = (doc: NavDoc, over: Record<string, unknown> = {}) => ({
  key: "nav",
  draft: { doc, rev: 4 },
  live: { number: 2, rev: 3, doc: nav(), publishedAt: "2026-12-04T12:00:00.000Z", publishedBy: null },
  warnings: [],
  version: 9,
  ...over,
});

const OPTIONS = [
  { id: 11, title: "Saúde", slug: "saude", status: "published", loginOnly: false },
  { id: 13, title: "Obras", slug: "obras", status: "draft", loginOnly: false },
];

type Put = { doc: NavDoc; version: number; autosave: boolean };

async function open(
  doc: NavDoc,
  {
    who = EDITOR,
    over = {},
    routes = {},
  }: {
    who?: MeResponse;
    over?: Record<string, unknown>;
    routes?: Record<string, Handler | Handler[]>;
  } = {},
) {
  const puts: Put[] = [];
  const f = fakeFetch({
    "GET /auth/me": () => json(200, who),
    "GET /site/globals/nav": () => json(200, detail(doc, over)),
    "GET /site/page-options": () => json(200, { items: OPTIONS }),
    "PUT /site/globals/nav/draft": (init) => {
      puts.push(JSON.parse(String(init?.body)));
      const n = puts.length;
      return json(200, { version: 9 + n, rev: 4 + n, savedAt: "2026-12-05T14:32:00.000Z", warnings: [] });
    },
    ...routes,
  });
  const el = await render("/admin/site/menu");
  await until(() => text(el).includes("de 50 itens"));
  return { el, puts, ...f };
}

const click = (b: HTMLElement | null | undefined) => {
  if (!b) throw new Error("botão não encontrado");
  act(() => b.click());
};
const button = (label: string, scope: ParentNode = document.body) => buttonByText(label, scope);
const item = (id: string) => document.querySelector<HTMLElement>(`[data-tree-id="${id}"]`) as HTMLElement;
const order = () =>
  [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].map(
    (i) => `${i.getAttribute("aria-level")}:${i.dataset.treeId}`,
  );
const message = () => document.querySelector("[data-nav-message]")?.textContent?.trim();
const dialog = () =>
  document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]') as HTMLElement;
const field = <T extends HTMLElement = HTMLInputElement>(label: string, scope: ParentNode = document.body) =>
  [...scope.querySelectorAll("label")].find((l) => l.textContent?.replace(" *", "") === label)
    ?.control as unknown as T;

function choose(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
function alt(id: string, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true });
  act(() => item(id).focus());
  act(() => void item(id).dispatchEvent(event));
  return event;
}

describe("editor de menu: montar", () => {
  it("menu vazio orienta o primeiro passo; grupo vazio não é salvo até ganhar um item", async () => {
    const { el, puts } = await open(nav());
    expect(menuLabels(el)).toContain("Menu");
    expect(text(el)).toContain("O menu está vazio");
    expect(text(el)).toContain("Comece por “Adicionar página”");

    click(button("Adicionar grupo"));
    click(button("Adicionar", dialog()));
    expect(text(dialog())).toContain("Informe o texto.");
    expect(document.activeElement).toBe(field("Nome do grupo", dialog()));
    type(field("Nome do grupo", dialog()), "Serviços");
    click(button("Adicionar", dialog()));
    await until(() => !dialog());
    expect(message()).toBe("“Serviços” adicionado ao nível principal.");
    expect(text(el)).toContain("O grupo está vazio");
    click(button("Salvar"));
    await flush();
    expect(puts).toEqual([]);
    expect(message()).toBe("O menu não foi salvo: complete os itens indicados.");

    // página: o título vira o texto; o grupo selecionado é o destino sugerido; rascunho já avisa
    click(button("Adicionar página"));
    await until(() => field<HTMLSelectElement>("Página", dialog())?.options.length > 2);
    click(button("Adicionar", dialog()));
    expect(text(dialog())).toContain("Escolha uma página.");
    expect(document.activeElement).toBe(field("Página", dialog()));
    choose(field<HTMLSelectElement>("Página", dialog()), "13");
    expect(field("Texto do item", dialog()).value).toBe("Obras");
    click(button("Adicionar", dialog()));
    await until(() => !dialog());
    expect(message()).toBe("“Obras” adicionado ao grupo “Serviços”.");
    expect(text(el)).toContain("aponta para uma página indisponível");

    click(button("Adicionar link externo"));
    type(field("Texto do item", dialog()), "Protocolo");
    type(field("Endereço do link", dialog()), "javascript:alert(1)");
    click(button("Adicionar", dialog()));
    expect(text(dialog())).toContain("começando por http:// ou https://");
    type(field("Endereço do link", dialog()), "https://protocolo.example/");
    click(button("Adicionar", dialog()));
    await until(() => !dialog());

    click(button("Salvar"));
    await until(() => text(el).includes("Salvo às"));
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({
      version: 9,
      autosave: false,
      doc: {
        v: 1,
        items: [
          {
            label: "Serviços",
            children: [
              { label: "Obras", link: { kind: "page", pageId: 13 } },
              { label: "Protocolo", link: { kind: "url", href: "https://protocolo.example/" } },
            ],
          },
        ],
      },
    });
  });

  it("com 50 itens, adicionar mostra o limite em vez do diálogo", async () => {
    await open(nav(...many(50, "aa")));
    click(button("Adicionar página"));
    expect(dialog()).toBeNull();
    expect(message()).toContain("O menu já tem 50 itens");
  });

  it("edita o texto, troca o destino e remove com confirmação; o foco vai ao item vizinho", async () => {
    const { puts } = await open(BASE);
    act(() => item("pagina02").click());
    type(field("Texto do item"), "Fale conosco");
    choose(field<HTMLSelectElement>("Tipo de destino"), "url");
    type(field("Endereço do link"), "https://fale.example/");

    act(() => item("grupo001").click());
    act(() => button("Remover do menu")?.focus());
    click(button("Remover do menu"));
    expect(text(dialog())).toContain("Remover “Serviços” do menu?");
    expect(text(dialog())).toContain("também saem do menu (2)");
    click(button("Remover", dialog()));
    await until(() => document.activeElement === item("pagina02"));
    expect(document.activeElement).toBe(item("pagina02"));
    expect(order()).toEqual(["1:pagina02", "1:link0002"]);

    click(button("Salvar"));
    await until(() => puts.length === 1);
    expect(puts[0]?.doc.items[0]).toEqual({
      id: "pagina02",
      label: "Fale conosco",
      link: { kind: "url", href: "https://fale.example/" },
    });
  });
});

describe("editor de menu: mover", () => {
  it("Alt+setas mudam ordem e nível, anunciam o resultado e mantêm o foco no item", async () => {
    await open(BASE);
    const event = alt("pagina02", "ArrowRight");
    expect(event.defaultPrevented).toBe(true);
    await flush();
    expect(order()).toEqual(["1:grupo001", "2:pagina01", "2:link0001", "2:pagina02", "1:link0002"]);
    expect(message()).toBe("“Contato” movido para o grupo “Serviços”, posição 3 de 3.");
    expect(document.activeElement).toBe(item("pagina02"));

    alt("pagina02", "ArrowUp");
    await flush();
    expect(order().slice(1, 4)).toEqual(["2:pagina01", "2:pagina02", "2:link0001"]);
    expect(document.activeElement).toBe(item("pagina02"));

    alt("pagina02", "ArrowRight");
    expect(message()).toContain("no máximo 2 níveis");

    alt("pagina02", "ArrowLeft");
    await flush();
    expect(order()).toEqual(["1:grupo001", "2:pagina01", "2:link0001", "1:pagina02", "1:link0002"]);
    expect(document.activeElement).toBe(item("pagina02"));

    alt("pagina02", "ArrowDown");
    await flush();
    expect(order().slice(3)).toEqual(["1:link0002", "1:pagina02"]);
    alt("pagina02", "ArrowDown");
    expect(message()).toBe("“Contato” já é o último do nível principal.");
  });

  it("os botões fazem o mesmo e levam o foco ao item movido", async () => {
    await open(BASE);
    act(() => item("link0002").click());
    click(button("Mover para cima"));
    await flush();
    expect(document.activeElement).toBe(item("link0002"));
    click(button("Mover para dentro"));
    await flush();
    expect(order().at(3)).toBe("2:link0002");
    click(button("Mover para fora"));
    click(button("Mover para baixo"));
    await flush();
    expect(order()).toEqual(["1:grupo001", "2:pagina01", "2:link0001", "1:pagina02", "1:link0002"]);
  });

  it("o aviso de página indisponível acompanha o item movido (FR-024)", async () => {
    await open(BASE, { over: { warnings: [{ path: "items[0].children[0]", kind: "broken_link" }] } });
    const warned = () =>
      [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')]
        .filter((i) => text(i).includes("aponta para uma página indisponível"))
        .map((i) => i.dataset.treeId);
    expect(warned()).toEqual(["pagina01"]);
    alt("pagina01", "ArrowDown");
    await flush();
    expect(warned()).toEqual(["pagina01"]);
    alt("pagina01", "ArrowLeft");
    await flush();
    expect(warned()).toEqual(["pagina01"]);
    expect(text(document.body)).toContain("Publique a página, escolha outra ou remova o item.");
  });
});

describe("editor de menu: aviso de página indisponível", () => {
  const warning = { path: "items[0]", kind: "broken_link" };

  it("digitar o texto não traz de volta um aviso que o servidor já retirou", async () => {
    const { el, puts } = await open(nav(page("pagina03", "Obras", 13)), { over: { warnings: [warning] } });
    act(() => item("pagina03").click());
    // a lista do seletor ainda diz "rascunho"; a página é publicada em outra aba depois disso
    await until(() => field<HTMLSelectElement>("Página")?.options.length > 2);
    expect(text(item("pagina03"))).toContain("indisponível");
    type(field("Texto do item"), "Obras públicas");
    click(button("Salvar"));
    await until(() => puts.length === 1 && text(el).includes("Salvo às"));
    expect(text(item("pagina03"))).not.toContain("indisponível");
    type(field("Texto do item"), "Obras da cidade");
    expect(text(item("pagina03"))).not.toContain("indisponível");
  });

  it("resposta que chega depois de mover marca o item certo e não desfaz a edição", async () => {
    let answer: (r: Response) => void = () => {};
    const sent: Put[] = [];
    const reply = (n: number) =>
      json(200, { version: 9 + n, rev: 4 + n, savedAt: "2026-12-05T14:32:00.000Z", warnings: [warning] });
    const { el } = await open(nav(page("pagina01", "Saúde", 11), page("pagina02", "Contato", 12)), {
      routes: {
        "PUT /site/globals/nav/draft": ((init) => {
          sent.push(JSON.parse(String(init?.body)));
          return sent.length === 1
            ? new Promise<Response>((resolve) => {
                answer = resolve;
              })
            : reply(2);
        }) as Handler,
      },
    });
    act(() => item("pagina01").click());
    type(field("Texto do item"), "Saúde 1");
    click(button("Salvar"));
    await until(() => sent.length === 1);
    // enquanto o primeiro envio não volta: move e digita
    alt("pagina01", "ArrowDown");
    type(field("Texto do item"), "Saúde 2");
    await act(async () => answer(reply(1)));
    await flush();
    expect(order()).toEqual(["1:pagina02", "1:pagina01"]);
    expect(text(item("pagina01"))).toContain("Saúde 2");
    expect(text(item("pagina01"))).toContain("indisponível");
    expect(text(item("pagina02"))).not.toContain("indisponível");
    expect(text(el)).toContain("Alterações não salvas");
    expect(button("Publicar")?.disabled).toBe(true);
    click(button("Salvar"));
    await until(() => sent.length === 2);
    expect(sent[1]).toMatchObject({
      version: 10,
      doc: { items: [{ id: "pagina02" }, { label: "Saúde 2" }] },
    });
  });
});

describe("editor de menu: salvar", () => {
  it("sair com um item incompleto guarda a cópia; ao voltar, decide-se antes de editar", async () => {
    const first = await open(BASE);
    act(() => item("pagina02").click());
    type(field("Texto do item"), "");
    const leaving = new Event("beforeunload", { cancelable: true });
    act(() => void window.dispatchEvent(leaving));
    expect(leaving.defaultPrevented).toBe(true);
    localStorage.clear();
    unmount(); // troca de tela no painel
    expect(localStorage.getItem("nexhub.draft.7.nav.nav")).not.toBeNull();
    expect(first.puts).toEqual([]);

    const { el } = await open(BASE);
    expect(text(el)).toContain("Alterações não salvas encontradas");
    expect(button("Adicionar grupo")?.disabled).toBe(true);
    const before = order();
    alt("link0002", "ArrowUp");
    expect(order()).toEqual(before);
    click(button("Recuperar alterações não salvas"));
    expect(text(el)).toContain("Item sem texto: Informe o texto.");
    expect(button("Adicionar grupo")?.disabled).toBe(false);
  });

  it("a falha do Salvar some quando o salvamento automático consegue gravar", async () => {
    const { el } = await open(BASE, {
      routes: {
        "PUT /site/globals/nav/draft": [
          () => json(500, err("internal")),
          () => json(200, { version: 10, rev: 5, savedAt: "2026-12-05T14:32:00.000Z", warnings: [] }),
        ],
      },
    });
    vi.useFakeTimers();
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    alt("link0002", "ArrowUp");
    click(button("Salvar"));
    await wait(10);
    expect(text(el)).toContain("O menu não foi salvo");
    await wait(31_000);
    expect(text(el)).toContain("Salvo às");
    expect(text(el)).not.toContain("O menu não foi salvo");
  });

  it("salva sozinho em 30 s, mas espera enquanto um item está incompleto, sem perder a edição", async () => {
    const { el, puts } = await open(BASE);
    vi.useFakeTimers();
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    act(() => item("pagina02").click());
    type(field("Texto do item"), "");
    await wait(61_000);
    expect(puts).toEqual([]);
    const alertText = [...el.querySelectorAll<HTMLElement>('[role="alert"]')].map(text).join(" ");
    expect(alertText).toContain("O menu não é salvo enquanto houver itens incompletos");
    expect(alertText).toContain("Item sem texto: Informe o texto.");
    expect(JSON.parse(localStorage.getItem("nexhub.draft.7.nav.nav") ?? "{}").doc.items[1].label).toBe("");

    // outro item e de volta pelo aviso: a edição continua lá
    act(() => item("link0002").click());
    click(button("Item sem texto", el.querySelector('[role="alert"]') as HTMLElement));
    expect(field("Texto do item").value).toBe("");
    type(field("Texto do item"), "Fale conosco");
    await wait(31_000);
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({ autosave: true, version: 9 });
    expect(puts[0]?.doc.items[1]?.label).toBe("Fale conosco");
    expect(localStorage.getItem("nexhub.draft.7.nav.nav")).toBeNull();
  });

  it("conflito: avisa, guarda a cópia e, ao recarregar, oferece a recuperação", async () => {
    const { el, calls } = await open(BASE, {
      routes: {
        "GET /site/globals/nav": [
          () => json(200, detail(BASE)),
          () => json(200, detail(nav(url("link0009", "De outra pessoa")), { version: 10 })),
        ],
        "PUT /site/globals/nav/draft": () => json(409, err("conflict", { reason: "version_mismatch" })),
      },
    });
    alt("link0002", "ArrowUp");
    click(button("Salvar"));
    await until(() => text(el).includes("salvou o menu"));
    click(button("Recarregar"));
    await until(() => text(el).includes("De outra pessoa"));
    expect(text(el)).toContain("Recuperar vai substituir o que ela salvou");
    click(button("Recuperar alterações não salvas"));
    await flush();
    expect(order().slice(3)).toEqual(["1:link0002", "1:pagina02"]);
    expect(text(el)).toContain("até você clicar em Salvar");

    // Pré-visualizar não substitui o que a outra pessoa salvou: só o Salvar confirma
    const saves = () => calls.filter((c) => c.startsWith("PUT ")).length;
    expect(saves()).toBe(1);
    click(button("Pré-visualizar"));
    await flush();
    expect(saves()).toBe(1);
    expect(message()).toContain("Clique em Salvar para confirmar");
  });
});

describe("editor de menu: permissões, prévia e publicação", () => {
  it("sem edit é somente leitura; sem publish não há Publicar", async () => {
    const { el } = await open(BASE, { who: person(["view"]) });
    expect(text(el)).toContain("Você pode ver o menu, mas não editá-lo.");
    for (const label of ["Salvar", "Publicar", "Adicionar página", "Adicionar grupo"])
      expect(button(label)).toBeUndefined();
    act(() => item("pagina02").click());
    expect(field("Texto do item").disabled).toBe(true);
    expect(button("Mover para cima")).toBeUndefined();
    expect(button("Remover do menu")).toBeUndefined();
    const before = order();
    expect(alt("pagina02", "ArrowDown").defaultPrevented).toBe(false);
    expect(order()).toEqual(before);
  });

  it("quem edita sem publicar vê Salvar, mas não Publicar", async () => {
    await open(BASE, { who: person(["view", "edit"]) });
    expect(button("Salvar")).toBeDefined();
    expect(button("Publicar")).toBeUndefined();
  });

  it("Publicar espera a prévia; Pré-visualizar salva antes de abri-la", async () => {
    const { puts } = await open(BASE);
    expect(button("Publicar")?.disabled).toBe(true);
    alt("link0002", "ArrowUp");
    click(button("Pré-visualizar"));
    await until(() => window.location.hash === "#/admin/site/menu/previa");
    expect(puts).toHaveLength(1);
  });

  it("a prévia mostra a página inicial com os rascunhos e guarda o draftRev para publicar", async () => {
    const empty = (scope: string) => ({ format: 1, scope, types: {}, nodes: [] });
    const previews: unknown[] = [];
    fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /public/site": () => json(200, { name: "Prefeitura" }),
      "GET /public/pages/home": () => json(200, { page: { title: "Início do site", doc: empty("page") } }),
      "GET /site/globals/nav": () => json(200, detail(BASE)),
      "POST /site/preview": (init) => {
        previews.push(JSON.parse(String(init?.body)));
        return json(200, {
          doc: empty("page"),
          nav: [url("link0002", "Portal novo")],
          header: empty("header"),
          footer: empty("footer"),
          theme: THEME_SEED,
          warnings: [],
        });
      },
    });
    const el = await render("/admin/site/menu/previa");
    await until(() => text(el).includes("Portal novo"));
    expect(previews[0]).toMatchObject({ target: "page", globals: "draft", as: "anonymous" });
    expect(text(el)).toContain("Início do site");
    expect(previewedRev("nav", 7)).toBe(4);
  });

  it("ver só os globais publicados não conta como prévia do menu", async () => {
    const empty = (scope: string) => ({ format: 1, scope, types: {}, nodes: [] });
    fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /public/site": () => json(200, { name: "Prefeitura" }),
      "GET /public/pages/home": () => json(404, err("not_found")),
      "GET /site/globals/nav": () => json(200, detail(BASE)),
      "POST /site/preview": (init) =>
        JSON.parse(String(init?.body)).globals === "draft"
          ? json(500, err("internal"))
          : json(200, {
              doc: empty("page"),
              nav: [url("link0002", "Portal antigo")],
              header: empty("header"),
              footer: empty("footer"),
              theme: THEME_SEED,
              warnings: [],
            }),
    });
    const el = await render("/admin/site/menu/previa");
    await until(() => text(el).includes("Tentar de novo"));
    const live = [...el.querySelectorAll("label")].find((l) => l.textContent === "Publicados");
    act(() => live?.querySelector("input")?.click());
    await until(() => text(el).includes("Portal antigo"));
    expect(text(el)).toContain("Portal antigo");
    expect(previewedRev("nav", 7)).toBeUndefined();
  });

  it("publica com a versão e o draftRev pré-visualizado e recarrega a tela", async () => {
    rememberPreviewedRev("nav", 4, 7);
    const bodies: unknown[] = [];
    const live = { number: 3, rev: 4, doc: BASE, publishedAt: "2026-12-05T12:00:00.000Z" };
    const { el } = await open(BASE, {
      routes: {
        "GET /site/globals/nav": [
          () => json(200, detail(BASE)),
          () => json(200, detail(BASE, { version: 10, live })),
        ],
        "POST /site/globals/nav/publish": (init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return json(200, { version: 10, liveVersion: 3 });
        },
      },
    });
    click(button("Publicar"));
    await until(() => text(el).includes("Versão publicada: 3"));
    expect(bodies).toEqual([{ version: 9, draftRev: 4 }]);
    expect(text(document.body)).toContain("Menu publicado (versão 3)");
    expect(text(el)).toContain("O menu publicado já é igual a este rascunho.");
    expect(button("Publicar")?.disabled).toBe(true);
    expect(document.activeElement?.tagName).toBe("H1");
  });

  it("rascunho mudado por outra pessoa: avisa e oferece recarregar", async () => {
    rememberPreviewedRev("nav", 4, 7);
    const { el } = await open(BASE, {
      routes: {
        "POST /site/globals/nav/publish": () => json(409, err("conflict", { reason: "rev_mismatch" })),
      },
    });
    click(button("Publicar"));
    await until(() => text(el).includes("O rascunho mudou desde que você o abriu"));
    expect(button("Recarregar")).toBeDefined();
  });

  it("sem ver páginas não há prévia: publica o rascunho que está na tela", async () => {
    await open(BASE, { who: person(["view", "publish"], []) });
    expect(button("Pré-visualizar")).toBeUndefined();
    expect(button("Publicar")?.disabled).toBe(false);
  });

  it("editar sem ver páginas: não pede a lista de páginas (recusa auditada) nem oferece escolher", async () => {
    const { el, calls } = await open(BASE, { who: person(["view", "edit"], []) });
    expect(button("Adicionar página")).toBeUndefined();
    expect(button("Adicionar link externo")).toBeDefined();
    expect(text(el)).toContain("Seu perfil não pode ver as páginas do site");
    act(() => item("pagina02").click());
    expect(text(el)).toContain("Página nº 12");
    expect(field("Texto do item").disabled).toBe(false);
    // dá para trocar por um link e voltar atrás sem perder a página
    choose(field<HTMLSelectElement>("Tipo de destino"), "url");
    choose(field<HTMLSelectElement>("Tipo de destino"), "page");
    expect(text(el)).toContain("Página nº 12");
    act(() => item("link0002").click());
    expect(field<HTMLSelectElement>("Tipo de destino").options[0]?.disabled).toBe(true);
    await act(async () => void (await new Promise((r) => setTimeout(r, 250))));
    expect(calls).not.toContain("GET /site/page-options");
  });
});
