import { navLinkSchema } from "@nexhub/shared/site/link";
import {
  countNavItems,
  isNavGroup,
  NAV_ITEM_ID,
  NAV_LIMITS,
  type NavDoc,
  type NavGroup,
  type NavItem,
  type NavLeaf,
  navLeaves,
} from "@nexhub/shared/site/nav";
import { safeText } from "@nexhub/shared/site/text";
import type { DocWarningDto } from "../api.ts";
import type { MoveDirection } from "../editor/model/move-commands.ts";

/**
 * Operações puras do editor de menu (T116; FR-023, FR-024; contracts/blocks.md, "Menu"). Cada uma
 * devolve o documento novo e a frase do resultado, ou a recusa com o motivo, em pt-BR.
 *
 * Enquanto a pessoa edita, o documento pode ter itens **incompletos** (grupo vazio, texto em
 * branco, endereço pela metade, página por escolher: `pageId` 0). O servidor recusa todos, até no
 * salvamento automático; a tela só envia quando `incompleteItems` não acha nenhum.
 */

export type NavLink = NavLeaf["link"];
export type NavResult = { ok: true; doc: NavDoc; message: string } | { ok: false; message: string };

/** Página ainda por escolher. */
export const NO_PAGE = 0;

export const NAV_FULL = `O menu já tem ${NAV_LIMITS.items} itens, o máximo permitido. Remova um item para adicionar outro.`;

const refuse = (message: string): NavResult => ({ ok: false, message });
const groupFull = (group: NavGroup) =>
  refuse(`O grupo “${itemName(group)}” já tem ${NAV_LIMITS.groupMax} itens, o máximo permitido.`);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// ------------------------------------------------------------------ abrir

/** Só os campos gravados (o servidor recusa qualquer outro). */
function openLink(raw: unknown): NavLink | null {
  if (!isObject(raw)) return null;
  if (raw.kind === "url" && typeof raw.href === "string") return { kind: "url", href: raw.href };
  if (raw.kind === "page" && Number.isInteger(raw.pageId))
    return { kind: "page", pageId: Number(raw.pageId) };
  return null;
}

function openItem(raw: unknown, nested: boolean, ids: Set<string>): NavItem | null {
  if (!isObject(raw) || typeof raw.id !== "string" || typeof raw.label !== "string") return null;
  if (!NAV_ITEM_ID.test(raw.id) || ids.has(raw.id)) return null;
  ids.add(raw.id);
  const base = { id: raw.id, label: raw.label };
  if (!("children" in raw)) {
    const link = openLink(raw.link);
    return link && { ...base, link };
  }
  if (nested || !Array.isArray(raw.children) || raw.children.length > NAV_LIMITS.groupMax) return null;
  const children = raw.children.map((c) => openItem(c, true, ids));
  return children.includes(null) ? null : { ...base, children: children as NavLeaf[] };
}

/**
 * Menu vindo do servidor ou da cópia local do navegador; `null` se a estrutura não serve. Itens
 * incompletos são aceitos: a cópia local guarda a edição como estava.
 */
export function openNav(raw: unknown): NavDoc | null {
  if (!isObject(raw) || raw.v !== 1 || !Array.isArray(raw.items)) return null;
  const ids = new Set<string>();
  const items = raw.items.map((i) => openItem(i, false, ids));
  if (items.includes(null) || ids.size > NAV_LIMITS.items) return null;
  return { v: 1, items: items as NavItem[] };
}

// ------------------------------------------------------------------ conferir

const labelSchema = safeText({ min: 1, max: NAV_LIMITS.labelMax });

export function labelError(label: string): string | undefined {
  if (label.trim() === "") return "Informe o texto.";
  const r = labelSchema.safeParse(label);
  return r.success ? undefined : (r.error.issues[0]?.message ?? "Texto inválido.");
}

export function linkError(link: NavLink): string | undefined {
  if (link.kind === "page" && link.pageId === NO_PAGE) return "Escolha uma página.";
  const r = navLinkSchema.safeParse(link);
  return r.success ? undefined : (r.error.issues[0]?.message ?? "Link inválido.");
}

/** Nome do item nas mensagens, mesmo com o texto em branco. */
export function itemName(item: NavItem): string {
  return item.label.trim() || (isNavGroup(item) ? "Grupo sem nome" : "Item sem texto");
}

/** Itens que o servidor recusaria, na ordem do menu, com o primeiro motivo de cada um. */
export function incompleteItems(doc: NavDoc): Array<{ item: NavItem; message: string }> {
  const out: Array<{ item: NavItem; message: string }> = [];
  const check = (item: NavItem) => {
    const message =
      labelError(item.label) ??
      (isNavGroup(item)
        ? item.children.length === 0
          ? "O grupo está vazio. Adicione um item a ele ou remova-o."
          : undefined
        : linkError(item.link));
    if (message) out.push({ item, message });
  };
  for (const item of doc.items) {
    check(item);
    if (isNavGroup(item)) item.children.forEach(check);
  }
  return out;
}

/** Páginas dos itens com o aviso `broken_link` (FR-024); os caminhos valem só para `doc`. */
export function unavailablePages(doc: NavDoc, warnings: readonly DocWarningDto[]): Set<number> {
  const broken = new Set(warnings.filter((w) => w.kind === "broken_link").map((w) => w.path));
  const out = new Set<number>();
  for (const { path, leaf } of navLeaves(doc))
    if (leaf.link.kind === "page" && broken.has(path)) out.add(leaf.link.pageId);
  return out;
}

/** Item e o grupo em que está (`null` no nível principal). */
export function findItem(doc: NavDoc, id: string | null): { item: NavItem; group: NavGroup | null } | null {
  for (const item of doc.items) {
    if (item.id === id) return { item, group: null };
    if (!isNavGroup(item)) continue;
    const leaf = item.children.find((c) => c.id === id);
    if (leaf) return { item: leaf, group: item };
  }
  return null;
}

// ------------------------------------------------------------------ alterar

const withChildren = (doc: NavDoc, groupId: string, children: NavLeaf[]): NavDoc => ({
  ...doc,
  items: doc.items.map((i) => (i.id === groupId && isNavGroup(i) ? { ...i, children } : i)),
});

const where = (group: NavGroup | null) => (group ? `grupo “${itemName(group)}”` : "nível principal");

/** Acrescenta no fim do nível principal ou do grupo `groupId`. */
export function addItem(doc: NavDoc, item: NavItem, groupId: string | null): NavResult {
  if (countNavItems(doc) >= NAV_LIMITS.items) return refuse(NAV_FULL);
  const group = doc.items.find((i): i is NavGroup => i.id === groupId && isNavGroup(i)) ?? null;
  const message = `“${itemName(item)}” adicionado ao ${where(group)}.`;
  if (!group || isNavGroup(item)) return { ok: true, doc: { ...doc, items: [...doc.items, item] }, message };
  if (group.children.length >= NAV_LIMITS.groupMax) return groupFull(group);
  return { ok: true, doc: withChildren(doc, group.id, [...group.children, item]), message };
}

export function replaceItem(doc: NavDoc, next: NavItem): NavDoc {
  const items = doc.items.map((i): NavItem => {
    if (i.id === next.id) return next;
    if (!isNavGroup(i) || isNavGroup(next)) return i;
    return { ...i, children: i.children.map((c) => (c.id === next.id ? next : c)) };
  });
  return { ...doc, items };
}

/** Remove o item (o grupo leva os subitens) e diz qual fica com o foco. */
export function removeItem(doc: NavDoc, id: string): { doc: NavDoc; focusId: string | null } {
  const group = findItem(doc, id)?.group ?? null;
  const list: readonly NavItem[] = group ? group.children : doc.items;
  const pos = list.findIndex((i) => i.id === id);
  if (pos < 0) return { doc, focusId: null };
  const focusId = (list[pos + 1] ?? list[pos - 1] ?? group)?.id ?? null;
  if (!group) return { doc: { ...doc, items: doc.items.filter((i) => i.id !== id) }, focusId };
  const children = group.children.filter((c) => c.id !== id);
  return { doc: withChildren(doc, group.id, children), focusId };
}

function swap<T>(list: readonly T[], a: number, b: number): T[] {
  const out = [...list];
  [out[a], out[b]] = [out[b] as T, out[a] as T];
  return out;
}

/** Alt+↑/↓ mudam a ordem no mesmo nível; Alt+→ entra no grupo logo acima; Alt+← sai do grupo. */
export function moveItem(doc: NavDoc, id: string, direction: MoveDirection): NavResult {
  const found = findItem(doc, id);
  if (!found) return refuse("O item não está mais no menu.");
  const { item, group } = found;
  const name = itemName(item);
  const list: readonly NavItem[] = group ? group.children : doc.items;
  const pos = list.findIndex((i) => i.id === id);
  const moved = (next: NavDoc, to: NavGroup | null, index: number, total: number): NavResult => ({
    ok: true,
    doc: next,
    message: `“${name}” movido para o ${where(to)}, posição ${index + 1} de ${total}.`,
  });

  if (direction === "moveUp" || direction === "moveDown") {
    const to = direction === "moveUp" ? pos - 1 : pos + 1;
    if (to < 0) return refuse(`“${name}” já é o primeiro do ${where(group)}.`);
    if (to >= list.length) return refuse(`“${name}” já é o último do ${where(group)}.`);
    const next = group
      ? withChildren(doc, group.id, swap(group.children, pos, to))
      : { ...doc, items: swap(doc.items, pos, to) };
    return moved(next, group, to, list.length);
  }

  if (direction === "indent") {
    if (isNavGroup(item))
      return refuse("O menu tem no máximo 2 níveis: um grupo não pode ficar dentro de outro.");
    if (group) return refuse(`O menu tem no máximo 2 níveis: “${name}” já está dentro de um grupo.`);
    const target = doc.items[pos - 1];
    if (!target || !isNavGroup(target))
      return refuse(`Para entrar num grupo, “${name}” precisa estar logo abaixo dele.`);
    if (target.children.length >= NAV_LIMITS.groupMax) return groupFull(target);
    const children = [...target.children, item];
    const without = { ...doc, items: doc.items.filter((i) => i.id !== id) };
    return moved(withChildren(without, target.id, children), target, children.length - 1, children.length);
  }

  if (!group) return refuse(`“${name}” já está no nível principal.`);
  const without = removeItem(doc, id).doc;
  const at = doc.items.findIndex((i) => i.id === group.id) + 1;
  const items = [...without.items.slice(0, at), item, ...without.items.slice(at)];
  return moved({ ...doc, items }, null, at, items.length);
}
