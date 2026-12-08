import type { TextDoc } from "@nexhub/shared/site/richtext";
import { normalizeTextDoc } from "@nexhub/shared/site/richtext-convert";
import { DOMParser as PmDOMParser } from "prosemirror-model";
import { type Command, EditorState, TextSelection } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import {
  activeList,
  astFromDoc,
  canLink,
  currentBlockKind,
  docFromAst,
  insertHardBreak,
  isMarkActive,
  linkAt,
  removeLink,
  setBlockKind,
  setLink,
  toggleList,
  toggleStrong,
} from "./commands.ts";
import { marks, richTextSchema } from "./schema.ts";

const FULL: TextDoc = {
  v: 1,
  blocks: [
    { t: "h", level: 2, c: [{ t: "text", text: "Título" }] },
    {
      t: "p",
      c: [
        { t: "text", text: "Olá " },
        { t: "text", text: "mundo", b: true },
        { t: "br" },
        { t: "text", text: "itálico", i: true },
        { t: "text", text: " e " },
        {
          t: "link",
          link: { kind: "url", href: "https://exemplo.com" },
          c: [{ t: "text", text: "um link" }],
        },
      ],
    },
    { t: "h", level: 4, c: [{ t: "text", text: "Sub" }] },
    { t: "ul", items: [[{ t: "text", text: "um" }], [{ t: "text", text: "dois", b: true, i: true }]] },
    { t: "ol", items: [[{ t: "link", link: { kind: "page", pageId: 3 }, c: [{ t: "text", text: "pág" }] }]] },
  ],
};

function stateOf(doc: TextDoc): EditorState {
  return EditorState.create({ schema: richTextSchema, doc: docFromAst(doc) });
}

/** Posição logo depois da primeira ocorrência de `text` no documento. */
function posOf(state: EditorState, text: string, offset = 0): number {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isText && node.text?.includes(text)) found = pos + (node.text.indexOf(text) ?? 0) + offset;
    return true;
  });
  if (found < 0) throw new Error(`texto não encontrado: ${text}`);
  return found;
}

function select(state: EditorState, from: number, to = from): EditorState {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
}

function exec(state: EditorState, cmd: Command): EditorState {
  let next = state;
  const ok = cmd(state, (tr) => {
    next = state.apply(tr);
  });
  expect(ok).toBe(true);
  return next;
}

const p = (text: string): TextDoc => ({ v: 1, blocks: [{ t: "p", c: [{ t: "text", text }] }] });

describe("esquema ⇄ AST", () => {
  it("ida e volta sem perda com todos os elementos da AST", () => {
    const state = stateOf(FULL);
    expect(astFromDoc(state.doc)).toEqual(normalizeTextDoc(FULL));
  });

  it("documento vazio vira um parágrafo vazio e volta como blocks: []", () => {
    const doc = docFromAst({ v: 1, blocks: [] });
    expect(doc.childCount).toBe(1);
    expect(doc.firstChild?.type.name).toBe("paragraph");
    expect(astFromDoc(doc)).toEqual({ v: 1, blocks: [] });
  });

  it("colar passa pelo esquema: descarta o que não existe e não cria link a partir de <a>", () => {
    const html = document.createElement("div");
    html.innerHTML =
      '<h1>Grande</h1><p style="color:red">Oi <b>forte</b> <u>sub</u> <a href="javascript:alert(1)">x</a></p>' +
      "<table><tr><td>célula</td></tr></table><img src=x><h6>Pequeno</h6>";
    const doc = PmDOMParser.fromSchema(richTextSchema).parse(html);
    const ast = astFromDoc(doc);
    expect(ast.blocks[0]).toEqual({ t: "h", level: 2, c: [{ t: "text", text: "Grande" }] });
    expect(JSON.stringify(ast)).not.toContain("javascript");
    expect(JSON.stringify(ast)).not.toContain('"link"');
    expect(ast.blocks.at(-1)).toEqual({ t: "h", level: 4, c: [{ t: "text", text: "Pequeno" }] });
    expect(JSON.stringify(ast)).toContain("célula");
  });
});

describe("marcas e quebra", () => {
  it("negrito na seleção e estado ativo", () => {
    let s = stateOf(p("abc def"));
    s = select(s, 1, 4);
    expect(isMarkActive(s, marks.strong)).toBe(false);
    s = exec(s, toggleStrong);
    expect(isMarkActive(s, marks.strong)).toBe(true);
    expect(astFromDoc(s.doc).blocks[0]).toEqual({
      t: "p",
      c: [
        { t: "text", text: "abc", b: true },
        { t: "text", text: " def" },
      ],
    });
  });

  it("Shift+Enter insere quebra de linha no mesmo parágrafo", () => {
    let s = select(stateOf(p("ab")), 2);
    s = exec(s, insertHardBreak);
    expect(astFromDoc(s.doc).blocks).toEqual([
      {
        t: "p",
        c: [{ t: "text", text: "a" }, { t: "br" }, { t: "text", text: "b" }],
      },
    ]);
  });
});

describe("estilo do parágrafo", () => {
  it("parágrafo ⇄ títulos 2–4", () => {
    let s = select(stateOf(p("abc")), 2);
    expect(currentBlockKind(s)).toBe("paragraph");
    s = exec(s, setBlockKind("h3"));
    expect(currentBlockKind(s)).toBe("h3");
    expect(astFromDoc(s.doc).blocks[0]).toMatchObject({ t: "h", level: 3 });
    expect(setBlockKind("h3")(s)).toBe(false);
    s = exec(s, setBlockKind("paragraph"));
    expect(astFromDoc(s.doc).blocks[0]).toMatchObject({ t: "p" });
  });

  it("seleção com estilos mistos devolve null", () => {
    const s = stateOf(FULL);
    expect(currentBlockKind(select(s, 1, posOf(s, "mundo")))).toBeNull();
  });

  it("título dentro de lista: o item sai da lista e vira título num só passo", () => {
    let s = stateOf({
      v: 1,
      blocks: [{ t: "ul", items: [[{ t: "text", text: "a" }], [{ t: "text", text: "b" }]] }],
    });
    s = select(s, posOf(s, "b"));
    s = exec(s, setBlockKind("h2"));
    expect(astFromDoc(s.doc).blocks).toEqual([
      { t: "ul", items: [[{ t: "text", text: "a" }]] },
      { t: "h", level: 2, c: [{ t: "text", text: "b" }] },
    ]);
  });
});

describe("listas", () => {
  it("liga, troca o tipo e desliga", () => {
    let s = select(stateOf(p("item")), 2);
    expect(activeList(s)).toBeNull();
    s = exec(s, toggleList("bullet_list"));
    expect(activeList(s)).toBe("bullet_list");
    expect(astFromDoc(s.doc).blocks).toEqual([{ t: "ul", items: [[{ t: "text", text: "item" }]] }]);
    s = exec(s, toggleList("ordered_list"));
    expect(astFromDoc(s.doc).blocks).toEqual([{ t: "ol", items: [[{ t: "text", text: "item" }]] }]);
    s = exec(s, toggleList("ordered_list"));
    expect(activeList(s)).toBeNull();
    expect(astFromDoc(s.doc)).toEqual(p("item"));
  });

  it("título vira item de lista (parágrafo) ao ligar a lista", () => {
    let s = stateOf({ v: 1, blocks: [{ t: "h", level: 2, c: [{ t: "text", text: "T" }] }] });
    s = select(s, 1);
    s = exec(s, toggleList("bullet_list"));
    expect(astFromDoc(s.doc).blocks).toEqual([{ t: "ul", items: [[{ t: "text", text: "T" }]] }]);
  });
});

describe("links", () => {
  it("sem seleção e fora de link não há onde aplicar", () => {
    const s = select(stateOf(p("abc")), 2);
    expect(canLink(s)).toBe(false);
    expect(linkAt(s)).toBeNull();
  });

  it("aplica um Link tipado à seleção, encontra o trecho pelo cursor, troca e remove", () => {
    let s = select(stateOf(p("veja aqui hoje")), 6, 10);
    expect(canLink(s)).toBe(true);
    s = exec(s, setLink({ kind: "email", address: "a@b.com" }, 6, 10));
    expect(astFromDoc(s.doc).blocks[0]).toEqual({
      t: "p",
      c: [
        { t: "text", text: "veja " },
        { t: "link", link: { kind: "email", address: "a@b.com" }, c: [{ t: "text", text: "aqui" }] },
        { t: "text", text: " hoje" },
      ],
    });
    // cursor no meio e no fim do link
    for (const pos of [8, 10]) {
      const at = linkAt(select(s, pos));
      expect(at).toEqual({ link: { kind: "email", address: "a@b.com" }, from: 6, to: 10 });
    }
    // seleção que passa do link não edita o link existente
    expect(linkAt(select(s, 3, 12))).toBeNull();
    s = exec(s, setLink({ kind: "tel", number: "+55 11 5555-0000" }, 6, 10));
    expect(linkAt(select(s, 8))?.link).toEqual({ kind: "tel", number: "+55 11 5555-0000" });
    s = exec(s, removeLink(6, 10));
    expect(astFromDoc(s.doc)).toEqual(p("veja aqui hoje"));
  });

  it("link com negrito no meio continua um link só", () => {
    let s = select(stateOf(p("abcdef")), 1, 7);
    s = exec(s, setLink({ kind: "url", href: "https://x.org" }, 1, 7));
    s = select(s, 3, 5);
    s = exec(s, toggleStrong);
    const at = linkAt(select(s, 2));
    expect(at).toMatchObject({ from: 1, to: 7 });
    const first = astFromDoc(s.doc).blocks[0];
    expect(first?.t === "p" && first.c.length).toBe(1);
  });
});
