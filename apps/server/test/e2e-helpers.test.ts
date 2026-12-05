import { inflateSync } from "node:zlib";
import { validateDoc, walkDoc } from "@nexhub/shared/site/doc";
import { NODE_TYPES } from "@nexhub/shared/site/nodes/index";
import { checkDocContrast } from "@nexhub/shared/site/style/contrast";
import { THEME_SEED, themePalette } from "@nexhub/shared/site/theme";
import { describe, expect, it } from "vitest";
import {
  ALL_BLOCKS_SLUG,
  allBlocksDoc,
  E2E_ACCOUNTS,
  E2E_DIRECTORY,
  E2E_PROFILES,
  solidPng,
} from "./e2e/helpers.ts";

// Partes puras dos ajudantes de e2e (T045): rodam no `npm run check`, sem servidor nem navegador
// (fora de `test/e2e/`, que o Playwright varre com `*.test.ts`),
// para um bloco novo no registro ou uma regra nova de contraste quebrar aqui, e não só no e2e.

describe("allBlocksDoc (página de referência, SC-005)", () => {
  const doc = allBlocksDoc(7);

  it("passa na validação de publicação e no contraste com o tema da semente", () => {
    expect(validateDoc(doc, { scope: "page", level: "publish" }).ok).toBe(true);
    expect(checkDocContrast(doc, themePalette(THEME_SEED))).toEqual([]);
  });

  it("usa todos os tipos registrados e a imagem dada", () => {
    const used = new Set<string>();
    const images = new Set<unknown>();
    walkDoc(doc, (n) => {
      used.add(n.type);
      if (n.type === "Image") images.add(n.props.imageId);
    });
    expect([...NODE_TYPES].filter((t) => !used.has(t))).toEqual([]);
    expect([...images]).toEqual([7]);
  });

  it("usa os estilos do StyleSpec (fundo por token, hex e imagem com véu; ocultação por tamanho)", () => {
    const json = JSON.stringify(doc);
    for (const piece of [
      '"token":"primary"',
      '"hex":"#fff7e6"',
      '"overlay"',
      '"hide"',
      '"shadow"',
      '"radius"',
    ])
      expect(json).toContain(piece);
  });

  it("ids únicos a cada montagem", () => {
    const ids = (d: typeof doc) => {
      const out: string[] = [];
      walkDoc(d, (n) => {
        out.push(n.id);
      });
      return out;
    };
    const a = ids(doc);
    const b = ids(allBlocksDoc(7));
    expect(new Set(a).size).toBe(a.length);
    expect(a.some((id) => b.includes(id))).toBe(false);
  });

  it("endereço fixo da página", () => {
    expect(ALL_BLOCKS_SLUG).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
});

describe("dados das histórias", () => {
  it("cada conta usa um perfil conhecido e senhas distintas", () => {
    const profiles = new Set<string>(Object.values(E2E_PROFILES));
    const accounts = Object.values(E2E_ACCOUNTS);
    for (const a of accounts) {
      expect(profiles.has(a.role)).toBe(true);
      expect(a.username).toMatch(/^[a-z0-9._-]{3,40}$/);
      expect(a.password.length).toBeGreaterThanOrEqual(12);
    }
    expect(new Set(accounts.map((a) => a.password)).size).toBe(accounts.length);
    expect(accounts.map((a) => a.role)).toContain(E2E_PROFILES.common);
  });

  it("diretório: superiores, categorias e departamentos referidos existem", () => {
    const acronyms = E2E_DIRECTORY.departments.map((d) => d.acronym);
    for (const [i, d] of E2E_DIRECTORY.departments.entries()) {
      expect(E2E_DIRECTORY.departmentCategories as readonly string[]).toContain(d.category);
      // o superior vem antes na lista (é criado primeiro)
      if (d.parent !== null) expect(acronyms.slice(0, i)).toContain(d.parent);
    }
    for (const sys of E2E_DIRECTORY.systems) {
      expect(E2E_DIRECTORY.systemCategories as readonly string[]).toContain(sys.category);
      expect(acronyms as readonly string[]).toContain(sys.department);
    }
    expect(E2E_DIRECTORY.systems.some((x) => x.internal)).toBe(true);
    expect(E2E_DIRECTORY.systems.some((x) => !x.internal)).toBe(true);
  });
});

describe("solidPng", () => {
  it("monta um PNG RGB válido com as dimensões e a cor pedidas", () => {
    const png = solidPng(3, 2, [10, 20, 30]);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png.readUInt32BE(16)).toBe(3);
    expect(png.readUInt32BE(20)).toBe(2);
    const idatLen = png.readUInt32BE(33);
    expect(png.subarray(37, 41).toString("ascii")).toBe("IDAT");
    const raw = inflateSync(png.subarray(41, 41 + idatLen));
    expect(raw.length).toBe(2 * (1 + 3 * 3));
    expect([...raw.subarray(1, 4)]).toEqual([10, 20, 30]);
    expect(png.subarray(-8, -4).toString("ascii")).toBe("IEND");
  });
});
