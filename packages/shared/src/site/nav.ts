import { z } from "zod";
import { navLinkSchema } from "./link.ts";
import type { Link, ResolvedLink } from "./link-check.ts";
import { safeText } from "./text.ts";

/**
 * Menu de navegação do site (`NavDoc` v1; FR-023, FR-024; contracts/blocks.md, "Menu").
 * Itens com página interna ou link externo e grupos com subitens, em até 2 níveis (sem grupos
 * dentro de grupos) e até 50 itens no total, contando itens, grupos e subitens. A ordem é a do
 * vetor. Esquema Zod (servidor e editor) e funções puras de apoio (referências e filtro público).
 */

export const NAV_LIMITS = Object.freeze({
  /** Itens no total (1º e 2º nível, grupos inclusive). */
  items: 50,
  /** Subitens por grupo. */
  groupMin: 1,
  groupMax: 20,
  labelMax: 60,
});

/** Mesmo formato dos ids de nó dos documentos (`NODE_ID` de doc.ts). */
export const NAV_ITEM_ID = /^[a-z0-9]{8,16}$/;

type NavLink = Extract<Link, { kind: "page" | "url" }>;

export type NavLeaf = { id: string; label: string; link: NavLink };
export type NavGroup = { id: string; label: string; children: NavLeaf[] };
export type NavItem = NavLeaf | NavGroup;
export type NavDoc = { v: 1; items: NavItem[] };

/** Item como sai em `GET /public/chrome`: links `page` já resolvidos; nunca `unavailable`. */
export type NavLeafPublic = {
  id: string;
  label: string;
  link: Extract<ResolvedLink, { kind: "page" | "url" }>;
};
export type NavGroupPublic = { id: string; label: string; children: NavLeafPublic[] };
export type NavItemPublic = NavLeafPublic | NavGroupPublic;

const idSchema = z.string().regex(NAV_ITEM_ID, "Identificador de item inválido.");
const labelSchema = safeText({ min: 1, max: NAV_LIMITS.labelMax });

const navLeafSchema = z
  .object({
    id: idSchema,
    label: labelSchema,
    link: navLinkSchema,
  })
  .strict();

const navGroupSchema = z
  .object({
    id: idSchema,
    label: labelSchema,
    children: z
      .array(navLeafSchema)
      .min(NAV_LIMITS.groupMin, "O grupo precisa de ao menos um item.")
      .max(NAV_LIMITS.groupMax, `O grupo aceita no máximo ${NAV_LIMITS.groupMax} itens.`),
  })
  .strict();

// Um item tem `link` (folha) ou `children` (grupo), nunca os dois: os objetos são estritos.
const navItemSchema = z.union([navLeafSchema, navGroupSchema]);

export const navDocSchema: z.ZodType<NavDoc> = z
  .object({
    v: z.literal(1),
    items: z.array(navItemSchema),
  })
  .strict()
  .superRefine((doc, ctx) => {
    const total = countNavItems(doc);
    if (total > NAV_LIMITS.items)
      ctx.addIssue({
        code: "custom",
        path: ["items"],
        message: `O menu aceita no máximo ${NAV_LIMITS.items} itens (há ${total}).`,
      });
    const seen = new Set<string>();
    doc.items.forEach((item, i) => {
      if (seen.has(item.id))
        ctx.addIssue({
          code: "custom",
          path: ["items", i, "id"],
          message: "Identificador repetido no menu.",
        });
      seen.add(item.id);
      if (isNavGroup(item))
        item.children.forEach((child, j) => {
          if (seen.has(child.id))
            ctx.addIssue({
              code: "custom",
              path: ["items", i, "children", j, "id"],
              message: "Identificador repetido no menu.",
            });
          seen.add(child.id);
        });
    });
  }) as z.ZodType<NavDoc>;

/** Menu vazio (semente do `site_globals` `nav`). */
export function emptyNav(): NavDoc {
  return { v: 1, items: [] };
}

export function isNavGroup(item: NavItem): item is NavGroup;
export function isNavGroup(item: NavItemPublic): item is NavGroupPublic;
export function isNavGroup(item: NavItem | NavItemPublic): boolean {
  return "children" in item && Array.isArray(item.children);
}

/** Total de itens (1º nível, grupos e subitens). */
export function countNavItems(doc: { items: readonly object[] }): number {
  let total = 0;
  for (const item of doc.items) {
    const children = "children" in item ? item.children : undefined;
    total += 1 + (Array.isArray(children) ? children.length : 0);
  }
  return total;
}

/** Folhas do menu, na ordem, com o caminho de cada uma (para avisos e contagem de referências). */
export function navLeaves(doc: NavDoc): Array<{ path: string; leaf: NavLeaf }> {
  const out: Array<{ path: string; leaf: NavLeaf }> = [];
  doc.items.forEach((item, i) => {
    if (isNavGroup(item))
      item.children.forEach((leaf, j) => {
        out.push({ path: `items[${i}].children[${j}]`, leaf });
      });
    else out.push({ path: `items[${i}]`, leaf: item });
  });
  return out;
}

/** Ids das páginas internas citadas pelo menu, sem repetição (FR-024a). */
export function navPageIds(doc: NavDoc): number[] {
  const ids = new Set<number>();
  for (const { leaf } of navLeaves(doc)) if (leaf.link.kind === "page") ids.add(leaf.link.pageId);
  return [...ids];
}

/**
 * Menu público (FR-024, FR-037c): os links `page` saem com o `slug` (e `home` quando o destino é
 * a página inicial); os que `resolvePage` não resolve (despublicada, excluída ou restrita para
 * quem vê) somem, e os grupos que ficam vazios também.
 */
export function toPublicNav(
  doc: NavDoc,
  resolvePage: (pageId: number) => { slug: string; home?: boolean } | null,
): NavItemPublic[] {
  const leaf = (item: NavLeaf): NavLeafPublic | null => {
    if (item.link.kind === "url")
      return { id: item.id, label: item.label, link: { kind: "url", href: item.link.href } };
    const target = resolvePage(item.link.pageId);
    if (!target) return null;
    const link: NavLeafPublic["link"] = {
      kind: "page",
      pageId: item.link.pageId,
      slug: target.slug,
      ...(target.home === true ? { home: true } : {}),
    };
    return { id: item.id, label: item.label, link };
  };
  const out: NavItemPublic[] = [];
  for (const item of doc.items) {
    if (isNavGroup(item)) {
      const children = item.children.map(leaf).filter((c): c is NavLeafPublic => c !== null);
      if (children.length > 0) out.push({ id: item.id, label: item.label, children });
    } else {
      const resolved = leaf(item);
      if (resolved) out.push(resolved);
    }
  }
  return out;
}
