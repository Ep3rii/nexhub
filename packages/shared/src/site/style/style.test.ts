import { describe, expect, it } from "vitest";
import { colorSchema, HIDE_ALL_MESSAGE, responsiveSchema, styleSpecSchema } from "./style.ts";
import {
  BORDER_WIDTHS,
  borderWidthValue,
  COLOR_TOKENS,
  CONTAINER_CONDITIONS,
  colorVar,
  GRID_COLUMNS,
  isColorToken,
  isOverlayOpacity,
  isSpace,
  layoutColumns,
  OVERLAY_ALPHA,
  onColorVar,
  radiusVar,
  rem,
  SECTION_GRID,
  SECTION_LAYOUTS,
  SPACES,
  shadowValue,
  spaceVar,
  THEME_FONTS,
  textSizeVar,
  veilVar,
} from "./tokens.ts";

// T020: esquema fechado de estilo (FR-010, FR-010b; contracts/blocks.md, "Estilo"; R23).

const okStyle = (v: unknown) => styleSpecSchema.safeParse(v).success;

describe("Color", () => {
  it("aceita token do tema ou hex #rrggbb, normalizado em minúsculas", () => {
    for (const token of COLOR_TOKENS) expect(colorSchema.safeParse({ token }).success, token).toBe(true);
    expect(colorSchema.parse({ hex: "#12AB34" })).toEqual({ hex: "#12ab34" });
  });

  it("recusa nomes, rgb(), transparência, 3 e 8 dígitos e injeção", () => {
    for (const bad of [
      { token: "red" },
      { token: "primary", hex: "#ffffff" },
      { hex: "red" },
      { hex: "#fff" },
      { hex: "#ffffff80" },
      { hex: "rgb(0,0,0)" },
      { hex: "#000;}body{background:url(//evil)}" },
      { hex: " #000000" },
      { name: "primary" },
      "primary",
    ]) {
      expect(colorSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("StyleSpec", () => {
  it("aceita o estilo completo da tabela", () => {
    expect(
      okStyle({
        bg: {
          color: { token: "surface-alt" },
          image: {
            imageId: 3,
            fit: "cover",
            position: "top",
            overlay: { color: { hex: "#000000" }, opacity: 75 },
          },
        },
        text: { color: { token: "text" }, size: "2xl", align: "center" },
        padding: { y: "8", x: "4" },
        margin: { top: "0", bottom: "12" },
        border: { width: "2", color: { token: "accent" } },
        radius: "full",
        shadow: "md",
      }),
    ).toBe(true);
    expect(okStyle({})).toBe(true);
    for (const opacity of [60, 75, 90]) {
      expect(
        okStyle({
          bg: {
            image: {
              imageId: 1,
              fit: "contain",
              position: "bottom",
              overlay: { color: { token: "black" }, opacity },
            },
          },
        }),
        String(opacity),
      ).toBe(true);
    }
  });

  it("normaliza o hex em minúsculas em qualquer cor do estilo", () => {
    const r = styleSpecSchema.parse({
      border: { width: "1", color: { hex: "#ABCDEF" } },
      text: { color: { hex: "#0A0B0C" } },
    });
    expect(r.border?.color).toEqual({ hex: "#abcdef" });
    expect(r.text?.color).toEqual({ hex: "#0a0b0c" });
  });

  it("recusa CSS livre, classes, url e valores fora das escalas", () => {
    for (const bad of [
      { css: "color:red" },
      { className: "x" },
      { bg: { image: { url: "https://evil/x.png", fit: "cover", position: "center" } } },
      { bg: { image: { imageId: 1, fit: "fill", position: "center" } } },
      { bg: { image: { imageId: 1, fit: "cover", position: "left" } } },
      {
        bg: {
          image: {
            imageId: 1,
            fit: "cover",
            position: "center",
            overlay: { color: { token: "text" }, opacity: 50 },
          },
        },
      },
      { bg: { image: { imageId: 0, fit: "cover", position: "center" } } },
      { text: { size: "4xl" } },
      { text: { align: "justify" } },
      { padding: { y: "5" } },
      { padding: { y: 4 } },
      { margin: { left: "4" } },
      { border: { width: "3", color: { token: "text" } } },
      { border: { width: "1" } },
      { radius: "2px" },
      { shadow: "0 0 1px red" },
      JSON.parse('{"__proto__":{"x":1}}'),
    ]) {
      expect(okStyle(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("escalas fixas", () => {
    expect(SPACES).toEqual(["0", "1", "2", "3", "4", "6", "8", "12"]);
    for (const l of SECTION_LAYOUTS) expect(SECTION_GRID[l], l).toBeTruthy();
    expect(layoutColumns("1-2-1")).toBe(3);
    expect(layoutColumns("1")).toBe(1);
  });
});

describe("tokens → texto CSS (tabelas fechadas)", () => {
  it("emite só os textos da gramática do gerador", () => {
    expect(colorVar("surface-alt")).toBe("var(--nx-c-surface-alt)");
    expect(onColorVar("primary")).toBe("var(--nx-on-primary)");
    expect(veilVar("text", 75)).toBe("var(--nx-veil-text-75)");
    expect(spaceVar("12")).toBe("var(--nx-space-12)");
    expect(textSizeVar("2xl")).toBe("var(--nx-text-2xl)");
    expect(radiusVar("full")).toBe("var(--nx-radius-full)");
    expect(shadowValue("none")).toBe("none");
    expect(shadowValue("lg")).toBe("var(--nx-shadow-lg)");
    for (const w of BORDER_WIDTHS) expect(borderWidthValue(w)).toMatch(/^[124]px$/);
    expect(Object.values(OVERLAY_ALPHA)).toEqual(["0.6", "0.75", "0.9"]);
    for (const v of [...Object.values(SECTION_GRID), ...Object.values(GRID_COLUMNS)]) {
      expect(v).toMatch(/^[a-z0-9(),\s]+$/);
    }
  });

  it("condições de contêiner e fontes iguais às do contrato", () => {
    expect(CONTAINER_CONDITIONS).toEqual({
      mobile: "max-width: 639.98px",
      tablet: "min-width: 640px) and (max-width: 1023.98px",
      desktop: "min-width: 1024px",
      belowDesktop: "max-width: 1023.98px",
    });
    expect(THEME_FONTS.inter).toBe('"Inter Variable", "Segoe UI", system-ui, sans-serif');
    expect(THEME_FONTS.system).toBe('system-ui, "Segoe UI", Roboto, sans-serif');
  });

  it("os guardas recusam valores fora das tabelas", () => {
    expect(isColorToken("primary")).toBe(true);
    expect(isColorToken("red")).toBe(false);
    expect(isColorToken("__proto__")).toBe(false);
    expect(isSpace("5")).toBe(false);
    expect(isSpace(4)).toBe(false);
    expect(isOverlayOpacity(75)).toBe(true);
    expect(isOverlayOpacity("75")).toBe(false);
    expect(isOverlayOpacity(50)).toBe(false);
  });

  it("rem() é determinístico e sem zeros à direita", () => {
    expect(rem(0.25 * 1.25)).toBe("0.3125rem");
    expect(rem(1)).toBe("1rem");
    expect(rem(0)).toBe("0rem");
  });
});

describe("Responsive", () => {
  it("aceita ocultar em um ou dois tamanhos", () => {
    expect(responsiveSchema.safeParse({ hide: { mobile: true } }).success).toBe(true);
    expect(responsiveSchema.safeParse({ hide: { mobile: true, desktop: true } }).success).toBe(true);
    expect(responsiveSchema.safeParse({}).success).toBe(true);
  });

  it("recusa ocultar nos três tamanhos (FR-010b) e valores fora do formato", () => {
    const r = responsiveSchema.safeParse({ hide: { mobile: true, tablet: true, desktop: true } });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe(HIDE_ALL_MESSAGE);
    expect(responsiveSchema.safeParse({ hide: { mobile: false } }).success).toBe(false);
    expect(responsiveSchema.safeParse({ hide: { watch: true } }).success).toBe(false);
    expect(responsiveSchema.safeParse({ stack: true }).success).toBe(false);
  });
});
