import { describe, expect, it } from "vitest";
import { contrastRatio, MIN_CONTRAST, truncate2 } from "./style/contrast.ts";
import { COLOR_TOKENS, OVERLAY_OPACITIES } from "./style/tokens.ts";
import {
  checkThemeRules,
  THEME_RULES,
  THEME_SEED,
  type ThemeDoc,
  themeDocSchema,
  themeOnColors,
  themePalette,
  themeVeils,
  veilValue,
} from "./theme.ts";

const withColors = (colors: Partial<ThemeDoc["colors"]>): ThemeDoc => ({
  ...THEME_SEED,
  colors: { ...THEME_SEED.colors, ...colors },
});

describe("themeDocSchema", () => {
  it("aceita a semente", () => {
    expect(themeDocSchema.parse(THEME_SEED)).toEqual(THEME_SEED);
  });

  it("normaliza hex em maiúsculas para minúsculas", () => {
    const out = themeDocSchema.parse({ ...THEME_SEED, colors: { ...THEME_SEED.colors, primary: "#3A3FB8" } });
    expect(out.colors.primary).toBe("#3a3fb8");
  });

  it.each([
    ["hex de 3 dígitos", { colors: { ...THEME_SEED.colors, text: "#123" } }],
    ["hex de 8 dígitos", { colors: { ...THEME_SEED.colors, text: "#12345678" } }],
    ["nome de cor", { colors: { ...THEME_SEED.colors, text: "red" } }],
    ["CSS injetado", { colors: { ...THEME_SEED.colors, text: "#000000;}" } }],
    ["cor faltando", { colors: { primary: "#000000" } }],
    ["cor extra", { colors: { ...THEME_SEED.colors, link: "#000000" } }],
    ["fonte externa", { font: "roboto" }],
    ["cantos fora da lista", { radius: "huge" }],
    ["espaçamento fora da lista", { spacing: "wide" }],
    ["versão desconhecida", { v: 2 }],
    ["chave extra", { css: "body{}" }],
  ])("recusa %s", (_name, patch) => {
    expect(themeDocSchema.safeParse({ ...THEME_SEED, ...patch }).success).toBe(false);
  });

  it("aceita todas as opções de fonte, cantos e espaçamento", () => {
    for (const font of ["inter", "system"] as const)
      for (const radius of ["none", "small", "medium", "large"] as const)
        for (const spacing of ["compact", "normal", "relaxed"] as const)
          expect(themeDocSchema.safeParse({ ...THEME_SEED, font, radius, spacing }).success).toBe(true);
  });
});

describe("semente (research R26)", () => {
  it("é a identidade Nexhub", () => {
    expect(THEME_SEED).toEqual({
      v: 1,
      colors: {
        primary: "#3a3fb8",
        secondary: "#1b1d5c",
        accent: "#22ccee",
        surface: "#ffffff",
        "surface-alt": "#f4f6fb",
        text: "#141634",
      },
      font: "inter",
      radius: "medium",
      spacing: "normal",
    });
    expect(Object.isFrozen(THEME_SEED)).toBe(true);
    expect(Object.isFrozen(THEME_SEED.colors)).toBe(true);
  });

  it("tem os contrastes calculados em research R26", () => {
    // A pesquisa traz os valores arredondados em duas casas (17,5865…, 16,2649…, 8,1299…).
    const c = THEME_SEED.colors;
    expect(contrastRatio(c.text, c.surface)).toBeCloseTo(17.59, 2);
    expect(contrastRatio(c.text, c["surface-alt"])).toBeCloseTo(16.26, 2);
    expect(contrastRatio(c.primary, c.surface)).toBeCloseTo(8.13, 2);
  });

  it("passa nas regras do próprio tema", () => {
    expect(checkThemeRules(THEME_SEED)).toEqual([]);
  });
});

describe("regras do próprio tema", () => {
  it("são exatamente text/surface, text/surface-alt e primary/surface", () => {
    expect(THEME_RULES).toEqual([
      { fg: "text", bg: "surface" },
      { fg: "text", bg: "surface-alt" },
      { fg: "primary", bg: "surface" },
    ]);
  });

  it("recusa text sem contraste com surface e surface-alt", () => {
    const problems = checkThemeRules(withColors({ text: "#cccccc" }));
    expect(problems.map((p) => [p.path, p.foreground, p.background])).toEqual([
      ["colors.text", "#cccccc", "#ffffff"],
      ["colors.text", "#cccccc", "#f4f6fb"],
    ]);
    for (const p of problems) {
      expect(p.minimum).toBe(MIN_CONTRAST);
      expect(p.ratio).toBeLessThan(MIN_CONTRAST);
    }
  });

  it("recusa text que só falha sobre surface-alt", () => {
    // #767676 sobre branco ≈ 4,54:1; sobre #f4f6fb fica abaixo de 4,5.
    const problems = checkThemeRules(withColors({ text: "#767676" }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ path: "colors.text", background: "#f4f6fb" });
  });

  it("recusa primary sem contraste com surface", () => {
    const problems = checkThemeRules(withColors({ primary: "#22ccee" }));
    expect(problems).toEqual([
      {
        path: "colors.primary",
        ratio: truncate2(contrastRatio("#22ccee", "#ffffff")),
        minimum: MIN_CONTRAST,
        foreground: "#22ccee",
        background: "#ffffff",
      },
    ]);
  });

  it("não arredonda: 4,49:1 falha e 4,5:1 passa", () => {
    // #777777 sobre branco ≈ 4,48:1 (falha); #767676 ≈ 4,54:1 (passa).
    expect(checkThemeRules(withColors({ primary: "#777777" }))).toHaveLength(1);
    expect(checkThemeRules(withColors({ primary: "#767676" }))).toEqual([]);
  });

  it("não verifica secondary nem accent", () => {
    expect(checkThemeRules(withColors({ secondary: "#ffffff", accent: "#ffffff" }))).toEqual([]);
  });

  it("aceita tema escuro com contraste suficiente", () => {
    const dark = withColors({
      surface: "#101010",
      "surface-alt": "#1c1c1c",
      text: "#f0f0f0",
      primary: "#8fa0ff",
    });
    expect(checkThemeRules(dark)).toEqual([]);
  });
});

describe("derivados", () => {
  it("paleta inclui as seis cores do tema, branco e preto", () => {
    const palette = themePalette(THEME_SEED);
    expect(Object.keys(palette).sort()).toEqual([...COLOR_TOKENS].sort());
    expect(palette.white).toBe("#ffffff");
    expect(palette.black).toBe("#000000");
    expect(palette.primary).toBe("#3a3fb8");
  });

  it("on-<token> é branco ou preto, o de maior contraste; white e black fixos", () => {
    const on = themeOnColors(THEME_SEED);
    expect(on).toEqual({
      primary: "#ffffff",
      secondary: "#ffffff",
      accent: "#000000",
      surface: "#000000",
      "surface-alt": "#000000",
      text: "#ffffff",
      white: "#000000",
      black: "#ffffff",
    });
    const palette = themePalette(THEME_SEED);
    for (const t of COLOR_TOKENS) {
      const other = on[t] === "#ffffff" ? "#000000" : "#ffffff";
      if (t === "white" || t === "black") continue;
      expect(contrastRatio(on[t], palette[t])).toBeGreaterThanOrEqual(contrastRatio(other, palette[t]));
    }
  });

  it("on-<token> acompanha o tema", () => {
    expect(themeOnColors(withColors({ primary: "#ffee88" })).primary).toBe("#000000");
  });

  it("véu é rgb(R G B / A) com a opacidade do conjunto fixo", () => {
    expect(veilValue("#3a3fb8", 60)).toBe("rgb(58 63 184 / 0.6)");
    expect(veilValue("#000000", 75)).toBe("rgb(0 0 0 / 0.75)");
    expect(veilValue("#ffffff", 90)).toBe("rgb(255 255 255 / 0.9)");
  });

  it("véu descarta hex inválido e opacidade fora do conjunto", () => {
    expect(veilValue("#fff", 60)).toBeNull();
    expect(veilValue("#FFFFFF", 60)).toBeNull();
    expect(veilValue("red", 60)).toBeNull();
    expect(veilValue("#ffffff", 50 as never)).toBeNull();
  });

  it("gera os véus dos oito tokens nas três opacidades", () => {
    const veils = themeVeils(THEME_SEED);
    expect(veils).toHaveLength(COLOR_TOKENS.length * OVERLAY_OPACITIES.length);
    const keys = new Set(veils.map((v) => `${v.token}-${v.opacity}`));
    for (const t of COLOR_TOKENS) for (const o of OVERLAY_OPACITIES) expect(keys.has(`${t}-${o}`)).toBe(true);
    expect(veils.find((v) => v.token === "surface-alt" && v.opacity === 90)?.value).toBe(
      "rgb(244 246 251 / 0.9)",
    );
    for (const v of veils) expect(v.value).toMatch(/^rgb\((\d{1,3}) (\d{1,3}) (\d{1,3}) \/ 0\.(6|75|9)\)$/);
  });

  it("é determinístico", () => {
    expect(themeVeils(THEME_SEED)).toEqual(themeVeils(THEME_SEED));
    expect(themeOnColors(THEME_SEED)).toEqual(themeOnColors(THEME_SEED));
  });
});
