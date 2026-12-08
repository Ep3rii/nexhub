import { type Doc, type DocNode, type DocScope, validateDoc, walkDoc } from "@nexhub/shared/site/doc";
import type { Link } from "@nexhub/shared/site/link";
import type { NavDoc, NavItem } from "@nexhub/shared/site/nav";
import { navDocSchema } from "@nexhub/shared/site/nav";
import type { DirectoryProps } from "@nexhub/shared/site/nodes/directory";
import { type NodeType, nodeRegistry } from "@nexhub/shared/site/nodes/index";
import type { TextDoc } from "@nexhub/shared/site/richtext";
import { layoutColumns, type SectionLayout } from "@nexhub/shared/site/style/tokens";
import { THEME_SEED, type ThemeDoc } from "@nexhub/shared/site/theme";

/**
 * Fábrica de documentos válidos do construtor para os testes do servidor (T044; plan.md,
 * "helpers/site-docs.ts"). Corpos de `PUT …/draft`, fixtures da varredura (`routes-site.ts`),
 * casos da auditoria e testes de publicação usam estas peças em vez de JSON escrito à mão.
 *
 * - Cada nó recebe um id novo e único (`^[a-z0-9]{8,16}$`), então dois documentos montados no
 *   mesmo teste nunca repetem ids.
 * - `types` é calculado a partir dos tipos usados, com a versão atual do registro.
 * - Os documentos montados por `pageDoc`, `headerDoc`, `footerDoc`, `sectionDoc` e `buildDoc`
 *   passam pela validação de publicação do `shared` (`validateDoc`, nível `publish`) e a fábrica
 *   lança erro se algum não passar: um teste nunca recebe, sem saber, um documento inválido.
 *   Imagens não são conferidas aqui (o banco do teste decide se a imagem existe).
 */

let seq = 0;

/** Id de nó novo e único no processo (prefixo de 1 a 4 letras minúsculas). */
export function nodeId(prefix = "n"): string {
  seq += 1;
  return `${prefix}${seq.toString(36).padStart(8, "0")}`;
}

// ------------------------------------------------------------------ textos e links

/** Texto rico com um parágrafo (ou vazio, com `""`). */
export function richText(text: string): TextDoc {
  return { v: 1, blocks: text ? [{ t: "p", c: [{ t: "text", text }] }] : [] };
}

export const urlLink = (href = "https://exemplo.gov.br"): Link => ({ kind: "url", href });
export const pageLink = (pageId: number): Link => ({ kind: "page", pageId });
export const emailLink = (address = "contato@exemplo.gov.br"): Link => ({ kind: "email", address });
export const telLink = (number = "(61) 3333-4444"): Link => ({ kind: "tel", number });

// ------------------------------------------------------------------ nós

type NodeExtra = Pick<DocNode, "style" | "responsive"> & { id?: string };

function node(type: NodeType, props: Record<string, unknown>, extra: NodeExtra = {}, children?: DocNode[]) {
  const { id, ...rest } = extra;
  const out: DocNode = { id: id ?? nodeId(), type, props, ...rest };
  if (children !== undefined) out.children = children;
  return out;
}

export function textNode(text = "Texto de exemplo", extra?: NodeExtra): DocNode {
  return node("Text", { content: richText(text) }, extra);
}

export function buttonNode(
  label = "Saiba mais",
  link: Link = urlLink(),
  variant: "primary" | "secondary" = "primary",
  extra?: NodeExtra,
): DocNode {
  return node("Button", { label, link, variant }, extra);
}

export function imageNode(imageId: number, alt = "Imagem de exemplo", extra?: NodeExtra): DocNode {
  return node("Image", { imageId, alt, decorative: false, size: "lg" }, extra);
}

export function tableNode(caption = "Ramais", extra?: NodeExtra): DocNode {
  return node(
    "Table",
    {
      table: {
        v: 1,
        caption,
        header: ["Setor", "Ramal"],
        rows: [[{ text: "RH" }, { text: "1234" }]],
        rowHeaders: true,
      },
    },
    extra,
  );
}

export function linkBarNode(
  title = "Acesso rápido",
  items: Array<{ label: string; link: Link }> = [{ label: "Portal", link: urlLink() }],
  extra?: NodeExtra,
): DocNode {
  return node("LinkBar", { title, items }, extra);
}

export function siteLogoNode(imageId: number | null = null, extra?: NodeExtra): DocNode {
  return node("SiteLogo", { showName: true, imageId, size: "md", linkHome: true }, extra);
}

export function footerContactsNode(title = "Fale conosco", extra?: NodeExtra): DocNode {
  return node(
    "FooterContacts",
    {
      title,
      address: "Rua Exemplo, 100",
      phones: [{ label: "Recepção", number: "(61) 3333-4444" }],
      emails: [{ label: "Ouvidoria", address: "ouvidoria@exemplo.gov.br" }],
      hours: "Segunda a sexta, das 8h às 18h",
    },
    extra,
  );
}

export function directoryNode(props: Partial<DirectoryProps> = {}, extra?: NodeExtra): DocNode {
  return node("Directory", { kinds: ["department", "system"], categoryIds: [], ...props }, extra);
}

/** Coluna de seção com os nós dados. */
export function columnNode(children: DocNode[] = [], extra?: NodeExtra): DocNode {
  return node("Column", {}, extra, children);
}

const LAYOUT_BY_COLUMNS: Record<number, SectionLayout> = { 1: "1", 2: "1-1", 3: "1-1-1", 4: "1-1-1-1" };

/**
 * Seção com uma coluna por lista de nós; o layout padrão tem a mesma quantidade de colunas
 * (1 a 4). Um layout explícito precisa ter o mesmo número de colunas.
 */
export function sectionNode(
  columns: DocNode[][] = [[textNode()]],
  opts: { layout?: SectionLayout; label?: string } & NodeExtra = {},
): DocNode {
  const { layout: wanted, label, ...extra } = opts;
  const layout = wanted ?? LAYOUT_BY_COLUMNS[columns.length];
  if (!layout || layoutColumns(layout) !== columns.length)
    throw new Error(`site-docs: layout incompatível com ${columns.length} colunas`);
  const props: Record<string, unknown> = { layout, width: "contained", gap: "4", stackOn: "mobile" };
  if (label !== undefined) props.label = label;
  return node(
    "Section",
    props,
    extra,
    columns.map((c) => columnNode(c)),
  );
}

export function gridNode(
  children: DocNode[] = [buttonNode()],
  label = "Serviços",
  extra?: NodeExtra,
): DocNode {
  return node("Grid", { columns: { desktop: 3, tablet: 2, mobile: 1 }, gap: "4", label }, extra, children);
}

// ------------------------------------------------------------------ documentos

/** Versões atuais dos tipos usados nos nós (o `types` do documento). */
export function typesOf(nodes: DocNode[]): Partial<Record<NodeType, number>> {
  const used = new Set<NodeType>();
  walkDoc({ nodes }, (n) => {
    used.add(n.type);
  });
  const out: Partial<Record<NodeType, number>> = {};
  for (const t of used) out[t] = nodeRegistry[t].version;
  return out;
}

/** Documento do escopo com os nós dados; lança erro se não passar na validação de publicação. */
export function buildDoc(scope: DocScope, nodes: DocNode[]): Doc {
  const doc: Doc = { format: 1, scope, types: typesOf(nodes), nodes };
  const r = validateDoc(doc, { scope, level: "publish" });
  if (!r.ok) {
    const first = r.fields[0];
    throw new Error(`site-docs: documento ${scope} inválido (${r.reason}: ${first?.path} ${first?.message})`);
  }
  return doc;
}

/** Página com uma seção de uma coluna e um texto (ou os nós dados na raiz). */
export function pageDoc(nodes?: DocNode[]): Doc {
  return buildDoc("page", nodes ?? [sectionNode([[textNode("Conteúdo da página")]])]);
}

/** Cabeçalho com o logo do site e uma barra de links. */
export function headerDoc(nodes?: DocNode[]): Doc {
  return buildDoc("header", nodes ?? [sectionNode([[siteLogoNode()], [linkBarNode()]])]);
}

/** Rodapé com os contatos e um texto. */
export function footerDoc(nodes?: DocNode[]): Doc {
  return buildDoc(
    "footer",
    nodes ?? [sectionNode([[footerContactsNode()], [textNode("Todos os direitos reservados.")]])],
  );
}

/** Seção salva: exatamente uma `Section` na raiz. */
export function sectionDoc(section?: DocNode): Doc {
  return buildDoc("section", [section ?? sectionNode([[textNode("Seção salva")], [buttonNode()]])]);
}

/** Modelo de página (mesmo formato da página). */
export const templateDoc = pageDoc;

/** Página vazia (válida no rascunho e na publicação). */
export function emptyPageDoc(): Doc {
  return buildDoc("page", []);
}

/** Menu com um link externo e um grupo com um link para página (ou os itens dados). */
export function navDoc(items?: NavItem[], pageId?: number): NavDoc {
  const doc: NavDoc = {
    v: 1,
    items: items ?? [
      { id: nodeId("nav"), label: "Portal", link: { kind: "url", href: "https://exemplo.gov.br" } },
      {
        id: nodeId("nav"),
        label: "Institucional",
        children: [
          {
            id: nodeId("nav"),
            label: pageId === undefined ? "Transparência" : "Página",
            link:
              pageId === undefined
                ? { kind: "url", href: "https://exemplo.gov.br/transparencia" }
                : { kind: "page", pageId },
          },
        ],
      },
    ],
  };
  const r = navDocSchema.safeParse(doc);
  if (!r.success) throw new Error(`site-docs: menu inválido (${r.error.issues[0]?.message})`);
  return doc;
}

/** Tema da semente, numa cópia que o teste pode alterar. */
export function themeDoc(overrides: Partial<ThemeDoc> = {}): ThemeDoc {
  return { ...structuredClone(THEME_SEED), ...overrides } as ThemeDoc;
}
