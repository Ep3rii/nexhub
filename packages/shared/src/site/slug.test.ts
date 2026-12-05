import { describe, expect, it } from "vitest";
import { checkSlug, isSlugFormat, RESERVED_SLUGS, slugify } from "./slug.ts";

// T017: formato e palavras reservadas do endereço (FR-002; data-model.md, `site_pages.slug`).

describe("slug", () => {
  it("aceita o formato do CHECK da tabela", () => {
    for (const ok of ["rh", "servicos-gerais", "a1", "pagina-inicial", "x".repeat(60), "2026-ferias"]) {
      expect(isSlugFormat(ok), ok).toBe(true);
    }
  });

  it("recusa o que o CHECK recusa", () => {
    for (const bad of [
      "",
      "a",
      "x".repeat(61),
      "-rh",
      "rh-",
      "r--h",
      "RH",
      "serviços",
      "rh gerais",
      "rh_gerais",
      "rh/x",
      "rh.html",
      " rh",
    ]) {
      expect(isSlugFormat(bad), bad).toBe(false);
    }
    expect(isSlugFormat(12)).toBe(false);
    expect(isSlugFormat(null)).toBe(false);
  });

  it("conhece a lista canônica de palavras reservadas", () => {
    expect([...RESERVED_SLUGS].sort()).toEqual(
      [
        "admin",
        "api",
        "p",
        "entrar",
        "sair",
        "trocar-senha",
        "login",
        "logout",
        "media",
        "site-css",
        "assets",
        "icons",
        "public",
        "health",
        "sw",
        "manifest",
        "index",
        "inicio",
        "home",
        "nao-encontrada",
      ].sort(),
    );
    expect(Object.isFrozen(RESERVED_SLUGS)).toBe(true);
    expect(checkSlug("inicio")).toBe("slug_reserved");
    expect(checkSlug("home")).toBe("slug_reserved");
    expect(checkSlug("site-css")).toBe("slug_reserved");
    expect(checkSlug("p")).toBe("format"); // curto demais vem antes de reservado
    expect(checkSlug("pagina-inicial")).toBe("ok");
    expect(checkSlug("Inicio")).toBe("format");
  });

  it("sugere o endereço a partir do título", () => {
    expect(slugify("Serviços Gerais")).toBe("servicos-gerais");
    expect(slugify("  Ação & Reação!  ")).toBe("acao-reacao");
    expect(slugify("Recursos Humanos — RH")).toBe("recursos-humanos-rh");
    expect(slugify("Über Straße")).toBe("uber-strasse");
    expect(slugify("---")).toBe("");
    expect(slugify("Página 2")).toBe("pagina-2");
    const longo = slugify(`${"palavra ".repeat(20)}`);
    expect(longo.length).toBeLessThanOrEqual(60);
    expect(isSlugFormat(longo)).toBe(true);
  });

  it("a sugestão de um título comum sempre tem formato válido", () => {
    for (const t of ["Início", "Fale Conosco", "Notícias 2026", "Tecnologia da Informação (TI)"]) {
      expect(isSlugFormat(slugify(t)), t).toBe(true);
    }
  });
});
