/**
 * Menu principal do site (research R20; contracts/blocks.md, "Menu"; FR-023, FR-024, FR-042).
 *
 * Padrão "disclosure" (sem Radix e sem `role="menu"`, que é o padrão errado para navegação de
 * site): em contêiner largo, a lista fica à vista e cada grupo é um botão `aria-expanded` que
 * abre a sua sublista; em contêiner estreito, um botão "Menu" (`aria-expanded`) abre a mesma
 * lista. Esc fecha o que estiver aberto (primeiro o grupo, depois o menu) e devolve o foco ao
 * botão que o abriu. Clicar fora, seguir um link ou tirar o foco do menu também fecha.
 *
 * Só variantes de contêiner (`@5xl/nx:`, largura ≥ 1024 px do contêiner `nx`, a mesma faixa
 * "desktop" do gerador de folhas), nunca de janela: a prévia do painel usa o mesmo componente.
 *
 * Os itens vêm de `GET /public/chrome` (ou da prévia) e **nada neles é confiado**: item que não
 * é objeto, com id fora do padrão, sem rótulo ou com link que `hrefFor` não monta é ignorado, e
 * grupo que fica vazio também. O `href` é sempre recomposto por `linkTarget`.
 */
import { siteMessages } from "@nexhub/shared/i18n/site-messages";
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { type LinkTarget, linkTarget, NEW_TAB_NOTICE } from "../render/Link.tsx";

/** Mesmo padrão de id dos itens do menu (`NAV_ITEM_ID` do shared). */
const ITEM_ID = /^[a-z0-9]{8,16}$/;
/** Tetos defensivos (o servidor já limita o menu a 50 itens e 20 por grupo). */
const MAX_ITEMS = 50;
const MAX_CHILDREN = 20;
const LABEL_MAX = 60;

type Leaf = { id: string; label: string; target: LinkTarget };
type Group = { id: string; label: string; children: Leaf[] };
type Item = Leaf | Group;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function labelOf(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, LABEL_MAX) : null;
}

function leafOf(raw: unknown): Leaf | null {
  if (!isObject(raw) || typeof raw.id !== "string" || !ITEM_ID.test(raw.id)) return null;
  const label = labelOf(raw.label);
  if (label === null || !("link" in raw)) return null;
  const target = linkTarget(raw.link);
  return target === null ? null : { id: raw.id, label, target };
}

/** Itens exibíveis do menu, a partir do dado não confiável vindo da rede. */
export function navItemsOf(items: unknown): Item[] {
  if (!Array.isArray(items)) return [];
  const out: Item[] = [];
  const seen = new Set<string>();
  for (const raw of items.slice(0, MAX_ITEMS)) {
    if (!isObject(raw) || typeof raw.id !== "string" || seen.has(raw.id)) continue;
    if (Array.isArray(raw.children)) {
      const label = labelOf(raw.label);
      if (!ITEM_ID.test(raw.id) || label === null) continue;
      const children: Leaf[] = [];
      for (const c of raw.children.slice(0, MAX_CHILDREN)) {
        const leaf = leafOf(c);
        if (leaf === null || seen.has(leaf.id)) continue;
        seen.add(leaf.id);
        children.push(leaf);
      }
      if (children.length === 0) continue;
      seen.add(raw.id);
      out.push({ id: raw.id, label, children });
    } else {
      const leaf = leafOf(raw);
      if (leaf === null) continue;
      seen.add(leaf.id);
      out.push(leaf);
    }
  }
  return out;
}

const isGroup = (item: Item): item is Group => "children" in item;

export interface NavProps {
  /** `nav` de `/public/chrome` (`NavItemPublic[]`), não confiável. */
  items: unknown;
  /** `href` da página atual (ex.: `#/p/contato`), para `aria-current="page"`. */
  currentHref?: string;
}

const linkClass =
  "block rounded-[var(--nx-radius-sm)] px-3 py-2 text-[var(--nx-c-primary)] underline-offset-4 hover:underline aria-[current=page]:font-semibold aria-[current=page]:underline";
const buttonClass =
  "inline-flex items-center gap-2 rounded-[var(--nx-radius-sm)] px-3 py-2 text-[var(--nx-c-primary)] hover:underline underline-offset-4";

function Chevron({ open }: { open: boolean }): ReactNode {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 16 16"
      width="12"
      height="12"
      className={`transition-transform ${open ? "rotate-180" : ""}`}
    >
      <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

function NavLink({
  leaf,
  currentHref,
  onFollow,
}: {
  leaf: Leaf;
  currentHref: string | undefined;
  onFollow: () => void;
}): ReactNode {
  const { href, external } = leaf.target;
  if (external) {
    return (
      <a href={href} className={linkClass} target="_blank" rel="noopener noreferrer" onClick={onFollow}>
        {leaf.label}
        <span className="sr-only"> {NEW_TAB_NOTICE}</span>
      </a>
    );
  }
  return (
    <a
      href={href}
      className={linkClass}
      aria-current={currentHref !== undefined && href === currentHref ? "page" : undefined}
      onClick={onFollow}
    >
      {leaf.label}
    </a>
  );
}

/** Menu principal; sem itens exibíveis, não exibe nada. */
export function Nav({ items, currentHref }: NavProps): ReactNode {
  const list = useMemo(() => navItemsOf(items), [items]);
  const baseId = useId();
  const listId = `${baseId}-lista`;
  const navRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const groupButtons = useRef(new Map<string, HTMLButtonElement>());
  const [menuOpen, setMenuOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const anyOpen = menuOpen || openGroup !== null;

  const closeAll = () => {
    setOpenGroup(null);
    setMenuOpen(false);
  };

  // Clique (ou toque) fora do menu fecha o que estiver aberto, sem mexer no foco.
  useEffect(() => {
    if (!anyOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const nav = navRef.current;
      if (nav && e.target instanceof Node && !nav.contains(e.target)) {
        setOpenGroup(null);
        setMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [anyOpen]);

  // Um grupo que deixou de existir (menu recarregado) não fica "aberto".
  useEffect(() => {
    if (openGroup !== null && !list.some((i) => i.id === openGroup && isGroup(i))) setOpenGroup(null);
  }, [list, openGroup]);

  if (list.length === 0) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape") return;
    if (openGroup !== null) {
      const button = groupButtons.current.get(openGroup);
      setOpenGroup(null);
      button?.focus();
    } else if (menuOpen) {
      setMenuOpen(false);
      menuButtonRef.current?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // O foco saiu do menu (Tab adiante, clique em outra área): fecha sem puxar o foco de volta.
  const onBlur = (e: FocusEvent<HTMLElement>) => {
    const next = e.relatedTarget;
    if (next instanceof Node && e.currentTarget.contains(next)) return;
    if (next === null) return; // foco perdido sem destino (ex.: janela): o clique fora resolve
    closeAll();
  };

  return (
    <nav
      ref={navRef}
      aria-label={siteMessages.mainNav}
      className="nx-nav relative bg-[var(--nx-c-surface)] text-[var(--nx-c-text)]"
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      <button
        ref={menuButtonRef}
        type="button"
        className={`${buttonClass} @5xl/nx:hidden`}
        aria-expanded={menuOpen}
        aria-controls={listId}
        onClick={() => {
          setMenuOpen((open) => !open);
          setOpenGroup(null);
        }}
      >
        <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="16" height="16">
          <path d="M2 4h12M2 8h12M2 12h12" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
        {siteMessages.menu}
      </button>
      <ul
        id={listId}
        className={`${menuOpen ? "flex" : "hidden"} flex-col gap-1 @5xl/nx:flex @5xl/nx:flex-row @5xl/nx:flex-wrap @5xl/nx:items-center`}
      >
        {list.map((item) => {
          if (!isGroup(item))
            return (
              <li key={item.id}>
                <NavLink leaf={item} currentHref={currentHref} onFollow={closeAll} />
              </li>
            );
          const open = openGroup === item.id;
          const subId = `${baseId}-grupo-${item.id}`;
          const current =
            currentHref !== undefined &&
            item.children.some((c) => !c.target.external && c.target.href === currentHref);
          return (
            <li key={item.id} className="relative">
              <button
                ref={(el) => {
                  if (el) groupButtons.current.set(item.id, el);
                  else groupButtons.current.delete(item.id);
                }}
                type="button"
                className={`${buttonClass} ${current ? "font-semibold" : ""}`}
                aria-expanded={open}
                aria-controls={subId}
                onClick={() => setOpenGroup(open ? null : item.id)}
              >
                {item.label}
                <Chevron open={open} />
              </button>
              <ul
                id={subId}
                hidden={!open}
                className="flex flex-col gap-1 ps-4 @5xl/nx:absolute @5xl/nx:start-0 @5xl/nx:top-full @5xl/nx:z-20 @5xl/nx:min-w-56 @5xl/nx:rounded-[var(--nx-radius-md)] @5xl/nx:bg-[var(--nx-c-surface)] @5xl/nx:p-2 @5xl/nx:shadow-[var(--nx-shadow-md)]"
              >
                {item.children.map((leaf) => (
                  <li key={leaf.id}>
                    <NavLink leaf={leaf} currentHref={currentHref} onFollow={closeAll} />
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
