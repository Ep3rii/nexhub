import { type Doc, type DocNode, emptyDoc, validateDoc } from "@nexhub/shared/site/doc";
import { textPropsSchema } from "@nexhub/shared/site/nodes/text";
import { THEME_SEED, themePalette } from "@nexhub/shared/site/theme";
import { describe, expect, it } from "vitest";
import {
  applyCommand,
  buildIndex,
  type CommandResult,
  createEditorState,
  createNode,
  type EditorCommand,
  type EditorEnv,
  type EditorState,
  editorReducer,
  GROUP_WINDOW_MS,
  HISTORY_LIMIT,
  layoutChangeMoves,
} from "./index.ts";

// T058: modelo do editor (research R22). Comandos puros sobre tree.ts, histórico com agrupamento,
// contraste na interface (R24) e troca de layout da seção (contracts/blocks.md, "Section").

function ids() {
  let n = 0;
  return () => `n${String(++n).padStart(7, "0")}`;
}

function env(): EditorEnv {
  return { palette: themePalette(THEME_SEED), newId: ids(), now: () => 0 };
}

function text(id: string, words = "Olá"): DocNode {
  return {
    id,
    type: "Text",
    props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: words }] }] } },
  };
}

function column(id: string, children: DocNode[] = []): DocNode {
  return { id, type: "Column", props: {}, children };
}

function section(id: string, layout: string, columns: DocNode[]): DocNode {
  return {
    id,
    type: "Section",
    props: { layout, width: "contained", gap: "4", stackOn: "mobile" },
    children: columns,
  };
}

/** Página: seção de 2 colunas (texto na primeira) e um texto solto na raiz. */
function page(): Doc {
  return {
    format: 1,
    scope: "page",
    types: { Section: 1, Column: 1, Text: 1 },
    nodes: [
      section("secao0001", "1-1", [column("coluna001", [text("texto0001")]), column("coluna002")]),
      text("texto0002", "Rodapé"),
    ],
  };
}

function ok(r: CommandResult): EditorState {
  if (!r.ok) throw new Error(`comando recusado: ${r.reason} — ${r.message}`);
  return r.state;
}

/** Aplica os comandos em sequência, exigindo sucesso em todos. */
function runAll(state: EditorState, e: EditorEnv, cmds: EditorCommand[]): EditorState {
  return cmds.reduce((s, c) => ok(applyCommand(s, c, e)), state);
}

function expectValid(doc: Doc) {
  const r = validateDoc(doc, { scope: doc.scope });
  if (!r.ok) throw new Error(JSON.stringify(r.fields));
}

describe("comandos", () => {
  it("insert: tipo da paleta com valores iniciais, seleção no nó novo, documento válido", () => {
    const e = env();
    const s0 = createEditorState(page());
    const s1 = ok(
      applyCommand(s0, { type: "insert", node: "Text", target: { parentId: "coluna002", index: 0 } }, e),
    );
    const col = s1.doc.nodes[0]?.children?.[1];
    expect(col?.children).toHaveLength(1);
    const inserted = col?.children?.[0] as DocNode;
    expect(inserted.type).toBe("Text");
    expect(s1.selection).toBe(inserted.id);
    expect(s1.dirty).toBe(true);
    expect(s1.history.past).toHaveLength(1);
    // compartilhamento estrutural: o texto da raiz não foi copiado
    expect(s1.doc.nodes[1]).toBe(s0.doc.nodes[1]);
    expect(s0.doc).toEqual(page());
    expectValid(s1.doc);
  });

  it("insert: seção nasce com uma coluna por parte do layout", () => {
    const node = createNode("Section", ids());
    expect(node.children?.map((c) => c.type)).toEqual(["Column"]);
    const s = ok(
      applyCommand(
        createEditorState(emptyDoc("page")),
        { type: "insert", node, target: { parentId: null, index: 0 } },
        env(),
      ),
    );
    expect(s.doc.types).toMatchObject({ Section: 1, Column: 1 });
    expectValid(s.doc);
  });

  it("move: para outra coluna, seleção acompanha o nó", () => {
    const s = ok(
      applyCommand(
        createEditorState(page()),
        { type: "move", id: "texto0001", target: { parentId: "coluna002", index: 0 } },
        env(),
      ),
    );
    expect(s.doc.nodes[0]?.children?.[0]?.children).toEqual([]);
    expect(s.doc.nodes[0]?.children?.[1]?.children?.[0]?.id).toBe("texto0001");
    expect(s.selection).toBe("texto0001");
    expectValid(s.doc);
  });

  it("move para a mesma posição não cria passo no histórico", () => {
    const s0 = createEditorState(page());
    const s1 = ok(
      applyCommand(s0, { type: "move", id: "texto0002", target: { parentId: null, index: 1 } }, env()),
    );
    expect(s1.doc).toBe(s0.doc);
    expect(s1.history.past).toHaveLength(0);
    expect(s1.dirty).toBe(false);
  });

  it("remove: tira o nó e a seleção que estava nele vai para o pai", () => {
    const e = env();
    const s0 = ok(applyCommand(createEditorState(page()), { type: "select", id: "texto0001" }, e));
    const s1 = ok(applyCommand(s0, { type: "remove", id: "texto0001" }, e));
    expect(s1.doc.nodes[0]?.children?.[0]?.children).toEqual([]);
    expect(s1.selection).toBe("coluna001");
  });

  it("duplicate: cópia com ids novos logo depois, selecionada", () => {
    const s = ok(applyCommand(createEditorState(page()), { type: "duplicate", id: "secao0001" }, env()));
    expect(s.doc.nodes).toHaveLength(3);
    const copy = s.doc.nodes[1] as DocNode;
    expect(copy.type).toBe("Section");
    expect(copy.id).not.toBe("secao0001");
    expect(copy.children?.[0]?.children?.[0]?.id).not.toBe("texto0001");
    expect(s.selection).toBe(copy.id);
    expectValid(s.doc);
  });

  it("updateProps: mescla, valida pelo esquema do tipo e apaga campo com undefined", () => {
    const e = env();
    const s1 = ok(
      applyCommand(
        createEditorState(page()),
        { type: "updateProps", id: "secao0001", props: { label: "Destaques" } },
        e,
      ),
    );
    expect(s1.doc.nodes[0]?.props).toMatchObject({ layout: "1-1", label: "Destaques" });
    const s2 = ok(
      applyCommand(s1, { type: "updateProps", id: "secao0001", props: { label: undefined }, at: 5000 }, e),
    );
    expect(s2.doc.nodes[0]?.props).not.toHaveProperty("label");
    expectValid(s2.doc);
  });

  it("updateStyle: grava o estilo normalizado (hex em minúsculas); vazio remove o campo", () => {
    const e = env();
    const s1 = ok(
      applyCommand(
        createEditorState(page()),
        {
          type: "updateStyle",
          id: "texto0002",
          style: { text: { color: { hex: "#595959" }, align: "center" } },
        },
        e,
      ),
    );
    expect(s1.doc.nodes[1]?.style).toEqual({ text: { color: { hex: "#595959" }, align: "center" } });
    const s2 = ok(
      applyCommand(
        s1,
        { type: "updateStyle", id: "texto0002", style: { bg: { color: { hex: "#EEEEEE" } } }, at: 5000 },
        e,
      ),
    );
    expect(s2.doc.nodes[1]?.style).toEqual({ bg: { color: { hex: "#eeeeee" } } });
    const s3 = ok(applyCommand(s2, { type: "updateStyle", id: "texto0002", style: {}, at: 9000 }, e));
    expect(s3.doc.nodes[1]).not.toHaveProperty("style");
    expectValid(s3.doc);
  });

  it("updateResponsive: oculta no celular; ocultar nas três telas é recusado", () => {
    const e = env();
    const s1 = ok(
      applyCommand(
        createEditorState(page()),
        { type: "updateResponsive", id: "texto0002", responsive: { hide: { mobile: true } } },
        e,
      ),
    );
    expect(s1.doc.nodes[1]?.responsive).toEqual({ hide: { mobile: true } });
    const r = applyCommand(
      s1,
      {
        type: "updateResponsive",
        id: "texto0002",
        responsive: { hide: { mobile: true, tablet: true, desktop: true } },
      },
      e,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toBe("O bloco ficaria oculto em todas as telas.");
  });
});

describe("comando inválido não muda nada e devolve o motivo", () => {
  const cases: Array<[string, EditorCommand, string]> = [
    ["nó inexistente", { type: "remove", id: "naoexiste" }, "not_found"],
    ["coluna sozinha", { type: "remove", id: "coluna001" }, "not_allowed"],
    [
      "texto direto na seção",
      { type: "move", id: "texto0002", target: { parentId: "secao0001", index: 0 } },
      "not_allowed",
    ],
    [
      "seção dentro dela mesma",
      { type: "move", id: "secao0001", target: { parentId: "coluna001", index: 0 } },
      "not_allowed",
    ],
    [
      "posição fora da lista",
      { type: "insert", node: "Text", target: { parentId: null, index: 9 } },
      "not_allowed",
    ],
    [
      "props fora do esquema",
      { type: "updateProps", id: "secao0001", props: { width: "gigante" } },
      "content_invalid",
    ],
    [
      "estilo fora do esquema",
      { type: "updateStyle", id: "texto0002", style: { radius: "enorme" } as never },
      "content_invalid",
    ],
    ["seleção inexistente", { type: "select", id: "naoexiste" }, "not_found"],
    ["desfazer sem histórico", { type: "undo" }, "nothing_to_undo"],
    ["refazer sem histórico", { type: "redo" }, "nothing_to_redo"],
  ];
  for (const [name, cmd, reason] of cases) {
    it(name, () => {
      const s0 = createEditorState(page());
      const r = applyCommand(s0, cmd, env());
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.reason).toBe(reason);
      expect(r.message.length).toBeGreaterThan(0);
      expect(editorReducer(s0, { type: "command", command: cmd, env: env() })).toBe(s0);
      expect(s0.doc).toEqual(page());
    });
  }

  it("limite de profundidade (FR-012) é recusado", () => {
    const e = env();
    // seção > coluna > seção > coluna > seção > coluna > seção > coluna > texto = nível 5
    let s = createEditorState(page());
    let parent = "coluna001";
    for (let i = 0; i < 3; i++) {
      const node = createNode("Section", e.newId);
      s = ok(applyCommand(s, { type: "insert", node, target: { parentId: parent, index: 0 } }, e));
      parent = node.children?.[0]?.id as string;
    }
    const r = applyCommand(s, { type: "insert", node: "Text", target: { parentId: parent, index: 0 } }, e);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("content_limits");
  });
});

describe("histórico", () => {
  it("desfazer e refazer restauram documento e seleção", () => {
    const e = env();
    const s0 = createEditorState(page());
    const s1 = ok(
      applyCommand(s0, { type: "move", id: "texto0001", target: { parentId: "coluna002", index: 0 } }, e),
    );
    const s2 = ok(applyCommand(s1, { type: "undo" }, e));
    expect(s2.doc).toBe(s0.doc);
    expect(s2.selection).toBe(null);
    expect(s2.dirty).toBe(false);
    const s3 = ok(applyCommand(s2, { type: "redo" }, e));
    expect(s3.doc).toBe(s1.doc);
    expect(s3.selection).toBe("texto0001");
    expect(s3.dirty).toBe(true);
  });

  it("guarda no máximo 100 passos", () => {
    const e = env();
    let s = createEditorState(page());
    for (let i = 0; i < HISTORY_LIMIT + 20; i++)
      s = ok(
        applyCommand(
          s,
          { type: "updateProps", id: "secao0001", props: { label: `Rótulo ${i}` }, at: i * 2000 },
          e,
        ),
      );
    expect(s.history.past).toHaveLength(HISTORY_LIMIT);
    for (let i = 0; i < HISTORY_LIMIT; i++) s = ok(applyCommand(s, { type: "undo" }, e));
    expect(s.doc.nodes[0]?.props.label).toBe("Rótulo 19");
    expect(applyCommand(s, { type: "undo" }, e).ok).toBe(false);
  });

  it("edições seguidas do mesmo campo do mesmo nó em menos de 1 s viram um passo", () => {
    const e = env();
    const s0 = createEditorState(page());
    const typed = ["D", "De", "Des", "Dest"].map((label, i) => ({
      type: "updateProps" as const,
      id: "secao0001",
      props: { label },
      at: 1000 + i * (GROUP_WINDOW_MS - 1),
    }));
    const s1 = runAll(s0, e, typed);
    expect(s1.history.past).toHaveLength(1);
    expect(s1.doc.nodes[0]?.props.label).toBe("Dest");
    expect(ok(applyCommand(s1, { type: "undo" }, e)).doc).toBe(s0.doc);
  });

  it("pausa de 1 s, outro campo ou outro nó abrem passo novo", () => {
    const e = env();
    const s = runAll(createEditorState(page()), e, [
      { type: "updateProps", id: "secao0001", props: { label: "A" }, at: 0 },
      { type: "updateProps", id: "secao0001", props: { label: "AB" }, at: GROUP_WINDOW_MS },
      { type: "updateProps", id: "secao0001", props: { gap: "6" }, at: GROUP_WINDOW_MS + 10 },
      {
        type: "updateStyle",
        id: "texto0002",
        style: { text: { align: "center" } },
        at: GROUP_WINDOW_MS + 20,
      },
      {
        type: "updateStyle",
        id: "texto0001",
        style: { text: { align: "center" } },
        at: GROUP_WINDOW_MS + 30,
      },
    ]);
    expect(s.history.past).toHaveLength(5);
  });

  it("comando estrutural no meio interrompe o agrupamento", () => {
    const e = env();
    const s = runAll(createEditorState(page()), e, [
      { type: "updateProps", id: "secao0001", props: { label: "A" }, at: 0 },
      { type: "duplicate", id: "texto0002" },
      { type: "updateProps", id: "secao0001", props: { label: "AB" }, at: 10 },
    ]);
    expect(s.history.past).toHaveLength(3);
  });

  it("novo comando depois de desfazer descarta o refazer", () => {
    const e = env();
    const s1 = runAll(createEditorState(page()), e, [
      { type: "duplicate", id: "texto0002" },
      { type: "undo" },
      { type: "remove", id: "texto0002" },
    ]);
    expect(s1.history.future).toHaveLength(0);
    expect(applyCommand(s1, { type: "redo" }, e).ok).toBe(false);
  });

  it("salvar não limpa o histórico e marca o documento como salvo", () => {
    const e = env();
    const s0 = createEditorState(page());
    const s1 = runAll(s0, e, [
      { type: "duplicate", id: "texto0002" },
      { type: "updateProps", id: "secao0001", props: { label: "X" }, at: 0 },
    ]);
    const s2 = ok(applyCommand(s1, { type: "markSaved", doc: s1.doc, at: 123 }, e));
    expect(s2.dirty).toBe(false);
    expect(s2.saved).toEqual({ doc: s1.doc, at: 123 });
    expect(s2.history.past).toHaveLength(2);
    // depois de salvar, a próxima edição do mesmo campo é um passo novo
    const s3 = ok(
      applyCommand(s2, { type: "updateProps", id: "secao0001", props: { label: "XY" }, at: 10 }, e),
    );
    expect(s3.history.past).toHaveLength(3);
    expect(s3.dirty).toBe(true);
    // desfazer até o salvo volta a "sem alterações"; desfazer além dele, "alterado"
    const s4 = ok(applyCommand(s3, { type: "undo" }, e));
    expect(s4.dirty).toBe(false);
    const s5 = ok(applyCommand(s4, { type: "undo" }, e));
    expect(s5.dirty).toBe(true);
  });

  it("salvamento de uma versão anterior (assíncrono) mantém o documento atual como alterado", () => {
    const e = env();
    const s1 = ok(applyCommand(createEditorState(page()), { type: "duplicate", id: "texto0002" }, e));
    const sent = s1.doc;
    const s2 = ok(applyCommand(s1, { type: "remove", id: "texto0001" }, e));
    const s3 = ok(applyCommand(s2, { type: "markSaved", doc: sent }, e));
    expect(s3.dirty).toBe(true);
  });
});

describe("contraste (research R24)", () => {
  it("cor de texto ilegível no próprio nó não é aplicada; legível é", () => {
    const e = env();
    const s0 = createEditorState(page());
    const r = applyCommand(
      s0,
      { type: "updateStyle", id: "texto0002", style: { text: { color: { hex: "#999999" } } } },
      e,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("contrast_insufficient");
    expect(r.message).toBe("Contraste 2,84:1; o mínimo é 4,5:1.");
    expect(r.contrast).toMatchObject({ id: "texto0002", minimum: 4.5 });
    expect(
      ok(
        applyCommand(
          s0,
          { type: "updateStyle", id: "texto0002", style: { text: { color: { hex: "#595959" } } } },
          e,
        ),
      ).doc.nodes[1]?.style,
    ).toEqual({
      text: { color: { hex: "#595959" } },
    });
  });

  it("fundo de contêiner que quebra o contraste de um descendente não é aplicado", () => {
    const e = env();
    const s0 = createEditorState(page());
    const r = applyCommand(
      s0,
      { type: "updateStyle", id: "secao0001", style: { bg: { color: { hex: "#141634" } } } },
      e,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("contrast_insufficient");
      expect(r.contrast?.id).toBe("texto0001");
    }
    // com o token do tema, o texto automático acompanha (on-secondary) e passa
    expect(
      applyCommand(
        s0,
        { type: "updateStyle", id: "secao0001", style: { bg: { color: { token: "secondary" } } } },
        e,
      ).ok,
    ).toBe(true);
  });

  it("imagem de fundo sem véu sob texto é recusada; com véu passa", () => {
    const e = env();
    const s0 = createEditorState(page());
    const image = { imageId: 1, fit: "cover" as const, position: "center" as const };
    const r = applyCommand(s0, { type: "updateStyle", id: "secao0001", style: { bg: { image } } }, e);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("contrast_image_overlay");
    const withVeil = { ...image, overlay: { color: { token: "black" as const }, opacity: 75 as const } };
    expect(
      applyCommand(s0, { type: "updateStyle", id: "secao0001", style: { bg: { image: withVeil } } }, e).ok,
    ).toBe(true);
  });

  it("rascunho resolvido (como o servidor entrega ao editor): edita o fundo e as props sem perder a imagem", () => {
    const e = env();
    const doc = page();
    const resolved = { id: 7, src: `/media/site/${"a".repeat(64)}.png`, width: 160, height: 90 };
    const veil = { color: { token: "black" as const }, opacity: 75 as const };
    (doc.nodes[0] as DocNode).style = {
      bg: { image: { imageId: 7, fit: "cover", position: "center", overlay: veil, image: resolved } },
    } as DocNode["style"];
    const s0 = createEditorState(doc);
    const bg = (s: EditorState) => (s.doc.nodes[0] as DocNode).style?.bg?.image as Record<string, unknown>;

    // sem véu: recusado pelo contraste (e não por "Campos não reconhecidos")
    const { overlay: _veil, ...noVeil } = bg(s0);
    const refused = applyCommand(
      s0,
      { type: "updateStyle", id: "secao0001", style: { bg: { image: noVeil as never } } },
      e,
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toBe("contrast_image_overlay");

    // véu do tema: aceito, e a imagem resolvida continua para o canvas
    const s1 = ok(
      applyCommand(
        s0,
        {
          type: "updateStyle",
          id: "secao0001",
          style: {
            bg: { image: { ...bg(s0), overlay: { color: { token: "secondary" }, opacity: 75 } } as never },
          },
        },
        e,
      ),
    );
    expect(bg(s1)).toMatchObject({ imageId: 7, overlay: { color: { token: "secondary" } }, image: resolved });

    // outra imagem: a resolvida antiga não acompanha
    const s2 = ok(
      applyCommand(
        s1,
        {
          type: "updateStyle",
          id: "secao0001",
          style: { bg: { image: { ...bg(s1), imageId: 8 } as never } },
        },
        e,
      ),
    );
    expect(bg(s2).image).toBeUndefined();

    // props de Image com `image` resolvido: a legenda muda e a imagem fica
    const img: DocNode = {
      id: "imagem001",
      type: "Image",
      props: { imageId: 7, alt: "Fachada", decorative: false, size: "lg", image: resolved },
    };
    const withImage: Doc = { ...page(), types: { ...page().types, Image: 1 } };
    withImage.nodes = [...withImage.nodes, img];
    const s3 = ok(
      applyCommand(
        createEditorState(withImage),
        { type: "updateProps", id: "imagem001", props: { caption: "Sede" } },
        e,
      ),
    );
    expect(s3.doc.nodes[2]?.props).toMatchObject({ caption: "Sede", imageId: 7, image: resolved });
  });

  it("problema que já existia não bloqueia outras edições", () => {
    const e = env();
    const doc = page();
    (doc.nodes[1] as DocNode).style = { text: { color: { hex: "#999999" } } };
    const s = ok(
      applyCommand(
        createEditorState(doc),
        { type: "updateProps", id: "secao0001", props: { label: "Ok" } },
        e,
      ),
    );
    expect(s.doc.nodes[0]?.props.label).toBe("Ok");
  });
});

describe("Section: troca de layout", () => {
  it("menos colunas com conteúdo: move para a última mantida num único passo de desfazer", () => {
    const e = env();
    const doc: Doc = {
      ...page(),
      nodes: [
        section("secao0001", "1-1-1", [
          column("coluna001", [text("texto0001")]),
          column("coluna002", [text("texto0003")]),
          column("coluna003", [text("texto0004"), text("texto0005")]),
        ]),
      ],
    };
    const s0 = createEditorState(doc);
    expect(layoutChangeMoves(s0.doc, "secao0001", "1")).toBe(3);
    expect(layoutChangeMoves(s0.doc, "secao0001", "1-1")).toBe(2);
    const s1 = ok(applyCommand(s0, { type: "updateProps", id: "secao0001", props: { layout: "1-1" } }, e));
    const sec = s1.doc.nodes[0] as DocNode;
    expect(sec.children?.map((c) => c.id)).toEqual(["coluna001", "coluna002"]);
    expect(sec.children?.[1]?.children?.map((c) => c.id)).toEqual(["texto0003", "texto0004", "texto0005"]);
    expect(s1.history.past).toHaveLength(1);
    expectValid(s1.doc);
    const s2 = ok(applyCommand(s1, { type: "undo" }, e));
    expect(s2.doc).toBe(s0.doc);
  });

  it("menos colunas vazias: só tira as colunas; mais colunas: acrescenta vazias", () => {
    const e = env();
    const s0 = createEditorState(page());
    expect(layoutChangeMoves(s0.doc, "secao0001", "1")).toBe(0);
    const s1 = ok(applyCommand(s0, { type: "updateProps", id: "secao0001", props: { layout: "1" } }, e));
    expect(s1.doc.nodes[0]?.children?.map((c) => c.id)).toEqual(["coluna001"]);
    const s2 = ok(
      applyCommand(s1, { type: "updateProps", id: "secao0001", props: { layout: "1-2-1" }, at: 5000 }, e),
    );
    expect(s2.doc.nodes[0]?.children).toHaveLength(3);
    expect(s2.doc.nodes[0]?.children?.[0]?.id).toBe("coluna001");
    expectValid(s2.doc);
  });

  it("coluna selecionada que sai na troca de layout passa a seleção para a seção", () => {
    const e = env();
    const s0 = ok(applyCommand(createEditorState(page()), { type: "select", id: "coluna002" }, e));
    const s1 = ok(applyCommand(s0, { type: "updateProps", id: "secao0001", props: { layout: "1" } }, e));
    expect(s1.selection).toBe("secao0001");
    expect(ok(applyCommand(s1, { type: "undo" }, e)).selection).toBe("coluna002");
  });

  it("mesma quantidade de colunas mantém a ordem no celular; outra quantidade a descarta", () => {
    const e = env();
    const s1 = ok(
      applyCommand(
        createEditorState(page()),
        { type: "updateProps", id: "secao0001", props: { mobileOrder: [1, 0] } },
        e,
      ),
    );
    const s2 = ok(
      applyCommand(s1, { type: "updateProps", id: "secao0001", props: { layout: "1-2" }, at: 5000 }, e),
    );
    expect(s2.doc.nodes[0]?.props.mobileOrder).toEqual([1, 0]);
    const s3 = ok(
      applyCommand(s2, { type: "updateProps", id: "secao0001", props: { layout: "1-1-1" }, at: 9000 }, e),
    );
    expect(s3.doc.nodes[0]?.props).not.toHaveProperty("mobileOrder");
    expectValid(s3.doc);
  });

  it("3 colunas com 'nunca empilhar' é recusado sem mudar nada", () => {
    const e = env();
    const s1 = ok(
      applyCommand(
        createEditorState(page()),
        { type: "updateProps", id: "secao0001", props: { stackOn: "never" } },
        e,
      ),
    );
    const r = applyCommand(
      s1,
      { type: "updateProps", id: "secao0001", props: { layout: "1-1-1" }, at: 5000 },
      e,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("content_invalid");
  });
});

describe("índice id → { pai, posição, profundidade }", () => {
  it("deriva pai, posição, irmãos e nível da FR-012", () => {
    const index = buildIndex(page());
    expect(index.get("secao0001")).toEqual({
      type: "Section",
      parentId: null,
      index: 0,
      siblings: 2,
      depth: 1,
    });
    expect(index.get("coluna002")).toEqual({
      type: "Column",
      parentId: "secao0001",
      index: 1,
      siblings: 2,
      depth: 2,
    });
    expect(index.get("texto0001")).toEqual({
      type: "Text",
      parentId: "coluna001",
      index: 0,
      siblings: 1,
      depth: 2,
    });
    expect(index.get("texto0002")).toMatchObject({ parentId: null, index: 1, depth: 1 });
  });
});

describe("nós novos", () => {
  it("cada tipo nasce com props válidas no esquema", () => {
    const node = createNode("Text", ids());
    expect(textPropsSchema.safeParse(node.props).success).toBe(true);
    expect(createNode("Grid", ids()).children).toEqual([]);
  });
});
