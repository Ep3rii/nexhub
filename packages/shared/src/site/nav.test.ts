import { describe, expect, it } from "vitest";
import {
  countNavItems,
  emptyNav,
  NAV_LIMITS,
  type NavDoc,
  navDocSchema,
  navPageIds,
  toPublicNav,
} from "./nav.ts";

// T026: menu de navegação (FR-023, FR-024; contracts/blocks.md, "Menu").

let seq = 0;
const nid = () => `item${String(++seq).padStart(4, "0")}`;
const page = (pageId: number, label = "Página") => ({ id: nid(), label, link: { kind: "page", pageId } });
const ext = (href = "https://exemplo.gov.br", label = "Externo") => ({
  id: nid(),
  label,
  link: { kind: "url", href },
});
const group = (children: unknown[], label = "Grupo") => ({ id: nid(), label, children });
const nav = (items: unknown[]) => ({ v: 1, items });
const ok = (v: unknown) => navDocSchema.safeParse(v).success;

describe("navDocSchema", () => {
  it("aceita menu vazio, página interna, link externo e grupo de 2º nível", () => {
    expect(ok(emptyNav())).toBe(true);
    expect(ok(nav([page(1, "Início"), ext(), group([page(2), ext("http://intranet.local/a")])]))).toBe(true);
  });

  it("normaliza o rótulo em NFC", () => {
    const parsed = navDocSchema.parse(nav([page(1, "Serviços")]));
    expect(parsed.items[0]?.label).toBe("Serviços");
  });

  it("aceita até 50 itens no total e recusa o 51º (contando grupos e subitens)", () => {
    const fifty = [
      ...Array.from({ length: 2 }, () => group(Array.from({ length: 19 }, (_, i) => page(i + 1)))),
      ...Array.from({ length: 10 }, (_, i) => page(i + 1)),
    ];
    expect(countNavItems({ items: fifty as never })).toBe(50);
    expect(ok(nav(fifty))).toBe(true);
    const result = navDocSchema.safeParse(nav([...fifty, page(9)]));
    expect(result.success).toBe(false);
    expect(result.error?.issues.some((i) => i.path.join(".") === "items")).toBe(true);
    expect(ok(nav(Array.from({ length: NAV_LIMITS.items + 1 }, () => ext())))).toBe(false);
  });

  it("recusa grupos dentro de grupos (no máximo 2 níveis)", () => {
    expect(ok(nav([group([group([page(1)])])]))).toBe(false);
  });

  it("exige de 1 a 20 subitens por grupo", () => {
    expect(ok(nav([group([])]))).toBe(false);
    expect(ok(nav([group(Array.from({ length: 20 }, () => ext()))]))).toBe(true);
    expect(ok(nav([group(Array.from({ length: 21 }, () => ext()))]))).toBe(false);
  });

  it("só aceita página interna ou link externo seguro", () => {
    expect(
      ok(nav([{ id: nid(), label: "E-mail", link: { kind: "email", address: "rh@exemplo.gov.br" } }])),
    ).toBe(false);
    expect(ok(nav([{ id: nid(), label: "Tel", link: { kind: "tel", number: "3333-4444" } }]))).toBe(false);
    expect(ok(nav([ext("javascript:alert(1)")]))).toBe(false);
    expect(ok(nav([ext("/p/rh")]))).toBe(false);
    expect(ok(nav([{ id: nid(), label: "X", link: { kind: "page", pageId: 0 } }]))).toBe(false);
    expect(ok(nav([{ id: nid(), label: "X", link: { kind: "unavailable" } }]))).toBe(false);
  });

  it("valida o rótulo: 1–60 caracteres, uma linha, sem controles", () => {
    expect(ok(nav([page(1, "")]))).toBe(false);
    expect(ok(nav([page(1, "a".repeat(60))]))).toBe(true);
    expect(ok(nav([page(1, "a".repeat(61))]))).toBe(false);
    expect(ok(nav([page(1, "linha\noutra")]))).toBe(false);
    expect(ok(nav([page(1, "invisível‮")]))).toBe(false);
    expect(ok(nav([group([page(1)], "")]))).toBe(false);
  });

  it("recusa ids inválidos ou repetidos (também entre níveis)", () => {
    expect(ok(nav([{ ...page(1), id: "ABC12345" }]))).toBe(false);
    expect(ok(nav([{ ...page(1), id: "curto" }]))).toBe(false);
    const a = page(1);
    expect(ok(nav([a, { ...page(2), id: a.id }]))).toBe(false);
    const g = group([page(3)]);
    expect(ok(nav([g, group([{ ...page(4), id: g.id }])]))).toBe(false);
  });

  it("recusa chaves extras, item com link e filhos ao mesmo tempo e versão desconhecida", () => {
    expect(ok({ v: 2, items: [] })).toBe(false);
    expect(ok({ v: 1, items: [], extra: true })).toBe(false);
    expect(ok(nav([{ ...page(1), style: {} }]))).toBe(false);
    expect(ok(nav([{ ...page(1), children: [page(2)] }]))).toBe(false);
    expect(ok(JSON.parse(`{"v":1,"items":[],"__proto__":{"x":1}}`))).toBe(false);
    expect(
      ok(nav([JSON.parse(`{"id":"abcdefgh","label":"A","link":{"kind":"page","pageId":1},"__proto__":{}}`)])),
    ).toBe(false);
    expect(ok({ v: 1 })).toBe(false);
    expect(ok(null)).toBe(false);
  });
});

describe("navPageIds", () => {
  it("lista as páginas citadas, sem repetição, nos dois níveis", () => {
    const doc = navDocSchema.parse(nav([page(3), ext(), group([page(5), page(3), ext()])]));
    expect(navPageIds(doc).sort()).toEqual([3, 5]);
  });
});

describe("toPublicNav", () => {
  const doc: NavDoc = navDocSchema.parse(
    nav([
      page(1, "Início"),
      page(2, "Despublicada"),
      ext("https://exemplo.gov.br/x", "Fora"),
      group([page(2), page(4)], "Vazio"),
      group([page(3, "RH"), ext("https://exemplo.gov.br/y", "Portal"), page(4)], "Serviços"),
    ]),
  );
  const resolve = (id: number) =>
    id === 1 ? { slug: "inicio", home: true } : id === 3 ? { slug: "rh" } : null;

  it("resolve páginas, omite as indisponíveis e os grupos que ficam vazios (FR-024)", () => {
    const pub = toPublicNav(doc, resolve);
    expect(pub.map((i) => i.label)).toEqual(["Início", "Fora", "Serviços"]);
    expect(pub[0]).toMatchObject({ link: { kind: "page", pageId: 1, slug: "inicio", home: true } });
    expect(pub[1]).toMatchObject({ link: { kind: "url", href: "https://exemplo.gov.br/x" } });
    const services = pub[2];
    expect(services && "children" in services ? services.children.map((c) => c.label) : []).toEqual([
      "RH",
      "Portal",
    ]);
    expect(services && "children" in services ? services.children[0]?.link : null).toEqual({
      kind: "page",
      pageId: 3,
      slug: "rh",
    });
  });

  it("nunca devolve `unavailable` nem altera o documento", () => {
    const before = JSON.stringify(doc);
    const pub = toPublicNav(doc, () => null);
    expect(pub.map((i) => i.label)).toEqual(["Fora", "Serviços"]);
    expect(JSON.stringify(pub)).not.toContain("unavailable");
    expect(JSON.stringify(doc)).toBe(before);
  });
});
