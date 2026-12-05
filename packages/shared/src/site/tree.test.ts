import { describe, expect, it } from "vitest";
import {
  checkStructure,
  countNodes,
  DOC_LIMITS,
  type Doc,
  type DocNode,
  type DocScope,
  validateDoc,
} from "./doc.ts";
import { allowedIn, NODE_TYPES, type NodeType, nodeRegistry } from "./nodes/index.ts";
import { layoutColumns } from "./style/tokens.ts";
import {
  canPlace,
  cloneWithNewIds,
  duplicate,
  find,
  insert,
  move,
  newNodeId,
  remove,
  type TreeResult,
} from "./tree.ts";

// T024: operações de árvore puras, com compartilhamento estrutural, regra de lugar e limites
// (research R21, R22). Teste de propriedade com semente fixa: a árvore continua válida e o número
// de nós se conserva.

/** PRNG determinístico (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T,
  };
}

let seq = 0;
const nid = () => `t${String(++seq).padStart(9, "0")}`;

/** Nó novo do tipo, com as props iniciais da paleta (seção com as colunas do layout). */
function make(type: NodeType, layout?: string): DocNode {
  const def = nodeRegistry[type];
  const props = def.defaultProps();
  if (type === "Section") {
    if (layout) props.layout = layout;
    const n = layoutColumns(props.layout as never);
    return { id: nid(), type, props, children: Array.from({ length: n }, () => make("Column")) };
  }
  return def.container ? { id: nid(), type, props, children: [] } : { id: nid(), type, props };
}

const docOf = (nodes: DocNode[], scope: DocScope = "page"): Doc => {
  const types: Doc["types"] = {};
  const visit = (n: DocNode) => {
    types[n.type] = nodeRegistry[n.type].version;
    for (const c of n.children ?? []) visit(c);
  };
  for (const n of nodes) visit(n);
  return { format: 1, scope, types, nodes };
};

/** Congela tudo (a entrada nunca pode ser alterada). */
function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

const allIds = (doc: Pick<Doc, "nodes">) => {
  const out: string[] = [];
  const visit = (n: DocNode) => {
    out.push(n.id);
    for (const c of n.children ?? []) visit(c);
  };
  for (const n of doc.nodes) visit(n);
  return out;
};

const ok = (r: TreeResult): Doc => {
  if (!r.ok) throw new Error(`${r.reason}: ${r.message}`);
  return r.doc;
};

describe("find", () => {
  it("localiza nó, pai, posição, índices e nível", () => {
    const t = make("Text");
    const g = { ...make("Grid"), children: [t] };
    const s = make("Section", "1-1");
    (s.children as DocNode[])[1] = { ...(s.children as DocNode[])[1], children: [g] } as DocNode;
    const d = docOf([make("Text"), s]);
    const f = find(d, t.id);
    expect(f?.node).toBe(t);
    expect(f?.parent?.id).toBe(g.id);
    expect(f?.indices).toEqual([1, 1, 0, 0]);
    expect(f?.level).toBe(3);
    expect(find(d, s.id)?.level).toBe(1);
    expect(find(d, "naoexiste1")).toBeNull();
  });
});

describe("insert", () => {
  it("insere na raiz e numa coluna, mantendo a identidade dos nós não alterados", () => {
    const s1 = make("Section", "1-1");
    const s2 = make("Section");
    const d = deepFreeze(docOf([s1, s2]));
    const col = (s1.children as DocNode[])[1] as DocNode;
    const t = make("Text");
    const r = ok(insert(d, t, { parentId: col.id, index: 0 }));
    expect(r).not.toBe(d);
    expect(r.nodes[1]).toBe(s2);
    expect((r.nodes[0]?.children ?? [])[0]).toBe((s1.children as DocNode[])[0]);
    expect(find(r, t.id)?.parent?.id).toBe(col.id);
    expect(col.children).toEqual([]);

    const r2 = ok(insert(d, [make("Text"), make("Text")], { parentId: null, index: 1 }));
    expect(r2.nodes.map((n) => n.type)).toEqual(["Section", "Text", "Text", "Section"]);
    expect(r2.nodes[0]).toBe(s1);
  });

  it("acrescenta a versão dos tipos novos em `types`", () => {
    const d = docOf([make("Text")]);
    const r = ok(insert(d, make("Image"), { parentId: null, index: 1 }));
    expect(r.types).toEqual({ Text: 1, Image: 1 });
    const same = ok(insert(d, make("Text"), { parentId: null, index: 0 }));
    expect(same.types).toBe(d.types);
  });

  it("recusa lugar proibido, destino inexistente, folha como pai, posição inválida e id repetido", () => {
    const s = make("Section");
    const t = make("Text");
    const d = deepFreeze(docOf([s, t]));
    const cases: Array<[TreeResult, string]> = [
      [insert(d, make("Column"), { parentId: null, index: 0 }), "not_allowed"],
      [insert(d, make("Text"), { parentId: s.id, index: 0 }), "not_allowed"],
      [insert(d, make("Text"), { parentId: t.id, index: 0 }), "not_allowed"],
      [insert(d, make("Text"), { parentId: "naoexiste1", index: 0 }), "not_found"],
      [insert(d, make("Text"), { parentId: null, index: 3 }), "not_allowed"],
      [insert(d, make("Text"), { parentId: null, index: -1 }), "not_allowed"],
      [insert(d, make("Text"), { parentId: null, index: 0.5 }), "not_allowed"],
      [insert(d, { ...make("Text"), id: t.id }, { parentId: null, index: 0 }), "content_invalid"],
      [insert(d, [], { parentId: null, index: 0 }), "content_invalid"],
    ];
    for (const [r, reason] of cases) {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.reason).toBe(reason);
        expect(r.message).toBeTruthy();
      }
    }
  });

  it("aplica as regras de escopo de cabeçalho e rodapé", () => {
    const header = docOf([], "header");
    expect(insert(header, make("Image"), { parentId: null, index: 0 }).ok).toBe(false);
    expect(insert(header, make("Grid"), { parentId: null, index: 0 }).ok).toBe(false);
    expect(insert(header, make("FooterContacts"), { parentId: null, index: 0 }).ok).toBe(false);
    expect(insert(header, make("SiteLogo"), { parentId: null, index: 0 }).ok).toBe(true);
    const footer = docOf([], "footer");
    expect(insert(footer, make("FooterContacts"), { parentId: null, index: 0 }).ok).toBe(true);
    const section = docOf([make("Section")], "section");
    expect(insert(section, make("Text"), { parentId: null, index: 1 }).ok).toBe(false);
  });

  it("recusa ultrapassar os limites (200 nós, 4 níveis, 48 filhos por grade)", () => {
    const many = Array.from({ length: DOC_LIMITS.nodes }, () => make("Text"));
    const full = docOf(many);
    const r = insert(full, make("Text"), { parentId: null, index: 0 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("content_limits");

    const g = {
      ...make("Grid"),
      children: Array.from({ length: DOC_LIMITS.gridChildren }, () => make("Text")),
    };
    const r2 = insert(docOf([g]), make("Text"), { parentId: g.id, index: 0 });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toBe("content_limits");

    // Grade em grade em grade em grade: o texto dentro da 4ª grade fica no nível 5.
    const g4 = make("Grid");
    const g3 = { ...make("Grid"), children: [g4] };
    const g2 = { ...make("Grid"), children: [g3] };
    const g1 = { ...make("Grid"), children: [g2] };
    const deep = docOf([g1]);
    expect(checkStructure(deep).ok).toBe(true);
    const r3 = insert(deep, make("Text"), { parentId: g4.id, index: 0 });
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.reason).toBe("content_limits");
    expect(insert(deep, make("Text"), { parentId: g3.id, index: 0 }).ok).toBe(true);
  });

  it("recusa passar de 1 MiB de JSON, sem alterar a entrada", () => {
    const big = (n: number): DocNode => ({ ...make("Button"), props: { label: "x".repeat(n) } });
    const d = deepFreeze(docOf([big(DOC_LIMITS.bytes - 2000)]));
    expect(checkStructure(d).ok).toBe(true);
    const r = insert(d, big(4000), { parentId: null, index: 1 });
    expect(r).toMatchObject({ ok: false, reason: "content_limits" });
    expect(d.nodes).toHaveLength(1);
  });
});

describe("remove", () => {
  it("remove a subárvore e mantém os vizinhos", () => {
    const s = make("Section", "1-1");
    const t = make("Text");
    ((s.children as DocNode[])[0] as DocNode).children = [make("Text"), make("Image")];
    const d = deepFreeze(docOf([s, t]));
    const r = ok(remove(d, s.id));
    expect(r.nodes).toEqual([t]);
    expect(r.nodes[0]).toBe(t);
    expect(countNodes(r.nodes)).toBe(countNodes(d.nodes) - 3);
  });

  it("recusa coluna sozinha, nó inexistente e esvaziar a raiz de uma seção salva", () => {
    const s = make("Section", "1-1");
    const d = docOf([s]);
    expect(remove(d, (s.children as DocNode[])[0]?.id as string)).toMatchObject({
      ok: false,
      reason: "not_allowed",
    });
    expect(remove(d, "naoexiste1")).toMatchObject({ ok: false, reason: "not_found" });
    expect(remove(docOf([s], "section"), s.id)).toMatchObject({ ok: false, reason: "section_root" });
  });
});

describe("move", () => {
  it("usa a posição final na mesma lista e entre listas", () => {
    const [a, b, c] = [make("Text"), make("Text"), make("Text")] as [DocNode, DocNode, DocNode];
    const d = deepFreeze(docOf([a, b, c]));
    expect(ok(move(d, a.id, { parentId: null, index: 2 })).nodes).toEqual([b, c, a]);
    expect(ok(move(d, c.id, { parentId: null, index: 0 })).nodes).toEqual([c, a, b]);
    expect(ok(move(d, b.id, { parentId: null, index: 1 }))).toBe(d);
    expect(move(d, a.id, { parentId: null, index: 3 }).ok).toBe(false);

    const s = make("Section", "1-1");
    const d2 = deepFreeze(docOf([a, s]));
    const col = (s.children as DocNode[])[1] as DocNode;
    const r = ok(move(d2, a.id, { parentId: col.id, index: 0 }));
    expect(find(r, a.id)?.parent?.id).toBe(col.id);
    expect(find(r, a.id)?.node).toBe(a);
    expect((r.nodes[0]?.children ?? [])[0]).toBe((s.children as DocNode[])[0]);
  });

  it("recusa mover para dentro de si mesmo, colunas para outra seção e lugar proibido", () => {
    const g = make("Grid");
    const s = make("Section", "1-1");
    const inner = make("Grid");
    ((s.children as DocNode[])[0] as DocNode).children = [inner];
    const s2 = make("Section", "1-1");
    const d = docOf([g, s, s2]);
    expect(move(d, s.id, { parentId: inner.id, index: 0 })).toMatchObject({
      ok: false,
      reason: "not_allowed",
    });
    expect(move(d, g.id, { parentId: g.id, index: 0 })).toMatchObject({ ok: false, reason: "not_allowed" });
    const col = (s.children as DocNode[])[0] as DocNode;
    expect(move(d, col.id, { parentId: s2.id, index: 0 })).toMatchObject({
      ok: false,
      reason: "not_allowed",
    });
    expect(move(d, col.id, { parentId: null, index: 0 })).toMatchObject({ ok: false, reason: "not_allowed" });
    expect(move(d, g.id, { parentId: s.id, index: 0 })).toMatchObject({ ok: false, reason: "not_allowed" });
    expect(move(d, "naoexiste1", { parentId: null, index: 0 })).toMatchObject({
      ok: false,
      reason: "not_found",
    });
    // reordenar colunas dentro da própria seção é permitido
    const r = ok(move(d, col.id, { parentId: s.id, index: 1 }));
    expect(find(r, col.id)?.index).toBe(1);
  });
});

describe("duplicate e cloneWithNewIds", () => {
  it("duplica logo depois, com todos os ids novos e sem compartilhar objetos", () => {
    const s = make("Section", "1-2");
    ((s.children as DocNode[])[1] as DocNode).children = [make("Text"), make("Button")];
    const d = deepFreeze(docOf([s, make("Text")]));
    const r = duplicate(d, s.id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const copy = r.doc.nodes[1] as DocNode;
    expect(copy.id).toBe(r.id);
    expect(r.doc.nodes[0]).toBe(s);
    const before = allIds(d);
    const copyIds = allIds({ nodes: [copy] });
    expect(copyIds).toHaveLength(1 + 2 + 2);
    for (const id of copyIds) expect(before).not.toContain(id);
    expect(new Set(allIds(r.doc)).size).toBe(allIds(r.doc).length);
    expect(copy.props).toEqual(s.props);
    expect(copy.props).not.toBe(s.props);
    expect(duplicate(d, (s.children as DocNode[])[0]?.id as string)).toMatchObject({ ok: false });
    expect(duplicate(d, "naoexiste1")).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("gera ids no formato do documento e evita os já usados", () => {
    for (let i = 0; i < 200; i++) expect(newNodeId()).toMatch(/^[a-z0-9]{10}$/);
    const src = deepFreeze([make("Section", "1-1-1")]);
    const fixed = ["aaaaaaaa", "aaaaaaaa", "bbbbbbbb", "cccccccc", "dddddddd", "eeeeeeee"];
    let i = 0;
    const taken = new Set(["bbbbbbbb"]);
    const out = cloneWithNewIds(src, () => fixed[i++] as string, taken);
    expect(allIds({ nodes: out })).toEqual(["aaaaaaaa", "cccccccc", "dddddddd", "eeeeeeee"]);
    expect(src[0]?.id).not.toBe(out[0]?.id);
    expect(checkStructure(docOf(out)).ok).toBe(true);
  });
});

describe("canPlace", () => {
  it("segue `allowedIn` do registro", () => {
    const s = make("Section");
    const col = (s.children as DocNode[])[0] as DocNode;
    const d = docOf([s, make("Text")]);
    for (const type of NODE_TYPES) {
      expect(canPlace(d, type, null)).toBe(allowedIn(type, "root", "page"));
      expect(canPlace(d, type, s.id)).toBe(allowedIn(type, "Section", "page"));
      expect(canPlace(d, type, col.id)).toBe(allowedIn(type, "Column", "page"));
    }
    expect(canPlace(d, "Text", d.nodes[1]?.id as string)).toBe(false);
    expect(canPlace(d, "Text", "naoexiste1")).toBe(false);
  });
});

// ------------------------------------------------------------------ propriedade

const LAYOUTS = ["1", "1-1", "1-2", "2-1", "1-3", "3-1", "1-1-1", "1-2-1", "1-1-1-1"];
const INSERTABLE = NODE_TYPES.filter((t) => t !== "Column");

function randomNode(r: ReturnType<typeof rng>): DocNode {
  const type = r.pick(INSERTABLE);
  if (type === "Section") {
    const s = make("Section", r.pick(LAYOUTS));
    if (r.next() < 0.3) ((s.children as DocNode[])[0] as DocNode).children = [make("Text")];
    return s;
  }
  if (type === "Grid" && r.next() < 0.3) return { ...make("Grid"), children: [make("Text"), make("Button")] };
  return make(type);
}

/** Destinos possíveis: raiz e todo contêiner (inclusive inválidos, para exercitar as recusas). */
function randomTarget(doc: Doc, r: ReturnType<typeof rng>) {
  const ids = allIds(doc);
  const parentId = r.next() < 0.2 || ids.length === 0 ? null : r.pick(ids);
  const list = parentId === null ? doc.nodes : (find(doc, parentId)?.node.children ?? []);
  const index = r.next() < 0.05 ? list.length + 1 : r.int(list.length + 1);
  return { parentId, index };
}

describe("propriedade: a árvore continua válida e o número de nós se conserva", () => {
  for (const [seed, scope] of [
    [1, "page"],
    [2, "page"],
    [3, "header"],
    [4, "footer"],
    [5, "page"],
    [6, "section"],
  ] as const) {
    it(`semente ${seed} (${scope})`, () => {
      const r = rng(seed);
      // Seção salva: exatamente uma `Section` na raiz (as operações nunca podem quebrar isso).
      let doc: Doc = deepFreeze(docOf(scope === "section" ? [make("Section", "1-1")] : [], scope));
      let applied = 0;
      for (let step = 0; step < 600; step++) {
        const ids = allIds(doc);
        const before = countNodes(doc.nodes);
        const op = ids.length === 0 ? 0 : r.int(4);
        let res: TreeResult;
        let expected: number;
        if (op === 0) {
          const node = randomNode(r);
          res = insert(doc, node, randomTarget(doc, r));
          expected = before + countNodes([node]);
        } else if (op === 1) {
          res = move(doc, r.pick(ids), randomTarget(doc, r));
          expected = before;
        } else if (op === 2) {
          // remove com menos frequência, para a árvore crescer até os limites
          if (r.next() < 0.5) continue;
          const id = r.pick(ids);
          const sub = find(doc, id)?.node as DocNode;
          res = remove(doc, id);
          expected = before - countNodes([sub]);
        } else {
          const id = r.pick(ids);
          const sub = find(doc, id)?.node as DocNode;
          const d = duplicate(doc, id);
          res = d.ok ? { ok: true, doc: d.doc } : d;
          expected = before + countNodes([sub]);
        }
        if (!res.ok) {
          expect(res.message).toBeTruthy();
          continue;
        }
        applied++;
        expect(checkStructure(res.doc)).toEqual({ ok: true });
        expect(validateDoc(res.doc, { scope }).ok).toBe(true);
        expect(countNodes(res.doc.nodes)).toBe(expected);
        expect(countNodes(res.doc.nodes)).toBeLessThanOrEqual(DOC_LIMITS.nodes);
        const after = allIds(res.doc);
        expect(new Set(after).size).toBe(after.length);
        doc = deepFreeze(res.doc);
      }
      expect(applied).toBeGreaterThan(100);
    });
  }
});
