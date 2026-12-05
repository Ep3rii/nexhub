import { describe, expect, it } from "vitest";
import { linkSchema, navLinkSchema } from "./link.ts";
import { hasSafeScheme, hrefFor, isEmail, isExternalLink, isSafeHttpUrl, isTel } from "./link-check.ts";

// T018: links seguros (FR-009, FR-047; contracts/blocks.md, "Link").

const ok = (v: unknown) => linkSchema.safeParse(v).success;

describe("linkSchema", () => {
  it("aceita as quatro formas", () => {
    expect(ok({ kind: "url", href: "https://exemplo.gov.br/servicos?x=1#topo" })).toBe(true);
    expect(ok({ kind: "url", href: "http://intranet.local/a" })).toBe(true);
    expect(ok({ kind: "email", address: "rh@exemplo.gov.br" })).toBe(true);
    expect(ok({ kind: "tel", number: "+55 (61) 3333-4444" })).toBe(true);
    expect(ok({ kind: "page", pageId: 7 })).toBe(true);
  });

  it("recusa esquemas perigosos, URL relativa e variações (SC-007)", () => {
    for (const href of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "//evil.example/x",
      "/p/rh",
      "rh",
      " https://exemplo.gov.br",
      "https://exemplo.gov.br ",
      "HTTPS://exemplo.gov.br",
      "hTtp://exemplo.gov.br",
      "DATA:text/html,x",
      "ja\tvascript:alert(1)",
      "\tjavascript:alert(1)",
      "  //evil.example",
      "\\\\evil.example",
      "Https://exemplo.gov.br",
      "https ://exemplo.gov.br",
      "https:exemplo.gov.br",
      "https:\\\\evil.example",
      "https://user:senha@exemplo.gov.br",
      "https://user@exemplo.gov.br",
      "java&#115;cript:alert(1)",
      "&#104;ttps://exemplo.gov.br",
      "https://exemplo.gov.br/&#106;avascript",
      "https://exemplo.gov.br/x&colon;y",
      "https://exemplo.gov.br/\u0000",
      "https://exemplo.gov.br/a\nb",
      "https://exemplo.gov.br/‮",
      `https://exemplo.gov.br/${"a".repeat(2048)}`,
      "",
    ]) {
      expect(ok({ kind: "url", href }), JSON.stringify(href)).toBe(false);
    }
  });

  it("recusa campos extras, tipos desconhecidos e valores inválidos", () => {
    expect(ok({ kind: "url", href: "https://a.br", target: "_self" })).toBe(false);
    expect(ok({ kind: "unavailable" })).toBe(false);
    expect(ok({ kind: "page", pageId: 1, slug: "rh" })).toBe(false);
    expect(ok({ kind: "page", pageId: 0 })).toBe(false);
    expect(ok({ kind: "page", pageId: 1.5 })).toBe(false);
    expect(ok({ kind: "email", address: "Fulano <a@b.br>" })).toBe(false);
    expect(ok({ kind: "email", address: "a@b.br?subject=x" })).toBe(false);
    expect(ok({ kind: "email", address: "a@b.br%0Abcc:c@d.br" })).toBe(false);
    expect(ok({ kind: "email", address: "javascript:alert(1)//@b.br" })).toBe(false);
    expect(ok({ kind: "tel", number: "12" })).toBe(false);
    expect(ok({ kind: "tel", number: "61 3333-4444+" })).toBe(false);
    expect(ok({ kind: "tel", number: "javascript:1" })).toBe(false);
    expect(ok("https://a.br")).toBe(false);
  });

  it("o menu só aceita página interna ou link externo", () => {
    expect(navLinkSchema.safeParse({ kind: "page", pageId: 1 }).success).toBe(true);
    expect(navLinkSchema.safeParse({ kind: "url", href: "https://a.br" }).success).toBe(true);
    expect(navLinkSchema.safeParse({ kind: "email", address: "a@b.br" }).success).toBe(false);
  });
});

describe("link-check", () => {
  it("confere URL, e-mail e telefone", () => {
    expect(isSafeHttpUrl("https://a.br")).toBe(true);
    expect(isSafeHttpUrl("https://")).toBe(false);
    expect(isSafeHttpUrl("https://a.br/busca?a=1&b=2")).toBe(true);
    expect(isSafeHttpUrl(42)).toBe(false);
    expect(isEmail("joao.silva+rh@sub.exemplo.gov.br")).toBe(true);
    expect(isEmail("a..b@c.br")).toBe(false);
    expect(isEmail("a@b")).toBe(false);
    expect(isTel("(61) 3333-4444")).toBe(true);
    expect(isTel("ramal")).toBe(false);
    expect(isTel("---")).toBe(false);
  });

  it("monta o href só por formas conhecidas", () => {
    expect(hrefFor({ kind: "url", href: "https://a.br/x" })).toBe("https://a.br/x");
    expect(hrefFor({ kind: "email", address: "rh@a.br" })).toBe("mailto:rh@a.br");
    expect(hrefFor({ kind: "tel", number: "+55 (61) 3333-4444" })).toBe("tel:+556133334444");
    expect(hrefFor({ kind: "page", pageId: 3, slug: "rh" })).toBe("#/p/rh");
    expect(hrefFor({ kind: "page", pageId: 1, slug: "pagina-inicial", home: true })).toBe("#/");
  });

  it("falha fechado: link inválido vira texto (null)", () => {
    for (const link of [
      null,
      "https://a.br",
      { kind: "url", href: "javascript:alert(1)" },
      { kind: "url", href: "//evil" },
      { kind: "url" },
      { kind: "email", address: "x" },
      { kind: "tel", number: "abc" },
      { kind: "page", pageId: 3 },
      { kind: "page", pageId: 3, slug: "../admin" },
      { kind: "page", pageId: 3, slug: "x" },
      { kind: "page", pageId: 3, slug: "a".repeat(61) },
      { kind: "page", pageId: 3, slug: 'x"onmouseover=1' },
      { kind: "unavailable" },
      { kind: "script" },
      [],
    ]) {
      expect(hrefFor(link), JSON.stringify(link)).toBeNull();
    }
  });

  it("confere o esquema do href montado e identifica links externos", () => {
    expect(hasSafeScheme("javascript:1")).toBe(false);
    expect(hasSafeScheme("#/p/rh")).toBe(true);
    expect(isExternalLink({ kind: "url", href: "https://a.br" })).toBe(true);
    expect(isExternalLink({ kind: "email", address: "a@b.br" })).toBe(false);
  });
});
