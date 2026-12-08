/**
 * Volta um documento **resolvido** ao formato de gravação (contracts/blocks.md, "Documento
 * resolvido"). O painel lê os rascunhos já resolvidos (`GET /site/pages/:id`): `imageId` vem com
 * `image: { id, src, width, height }` ao lado (em `props` e em `style.bg.image`) e os links `page`
 * vêm com `slug` (e `home`). Esses campos só existem na resposta; o servidor recusa qualquer campo
 * fora da lista ao gravar e ao pré-visualizar (`content_invalid`, "Campos não reconhecidos").
 * Antes de enviar o documento de volta (`PUT …/draft`, `POST /site/preview`), o painel tira o que
 * a resolução acrescentou; o servidor resolve de novo a partir dos ids.
 *
 * Função pura: não altera o documento recebido. Um valor que não tem `nodes` (o menu, o tema)
 * volta como está. Um link `{ kind: "unavailable" }` também fica como está (não há id para
 * recuperar): a validação do servidor continua decidindo sobre ele.
 */

const MAX_DEPTH = 64;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Link `page` resolvido (`{ kind, pageId, slug, home? }`) volta a `{ kind, pageId }`. */
function isResolvedPageLink(o: Record<string, unknown>): boolean {
  return o.kind === "page" && typeof o.pageId === "number" && ("slug" in o || "home" in o);
}

function strip(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((v) => strip(v, depth + 1));
  if (!isObject(value)) return value;
  if (isResolvedPageLink(value)) return { kind: "page", pageId: value.pageId };
  const out: Record<string, unknown> = {};
  const imageResolved = typeof value.imageId === "number" && Object.hasOwn(value, "image");
  for (const [k, v] of Object.entries(value)) {
    if (k === "image" && imageResolved) continue;
    out[k] = strip(v, depth + 1);
  }
  return out;
}

function stripNode(node: unknown, depth: number): unknown {
  if (!isObject(node) || depth > MAX_DEPTH) return node;
  const out: Record<string, unknown> = { ...node };
  if ("props" in node) out.props = strip(node.props, 0);
  if ("style" in node) out.style = strip(node.style, 0);
  if (Array.isArray(node.children)) out.children = node.children.map((c) => stripNode(c, depth + 1));
  return out;
}

export function unresolveDoc<T>(doc: T): T {
  if (!isObject(doc) || !Array.isArray(doc.nodes)) return doc;
  return { ...doc, nodes: doc.nodes.map((n) => stripNode(n, 0)) } as T;
}
