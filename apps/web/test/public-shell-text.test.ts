// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { isSiteMessage, SITE_MESSAGE_TEXTS } from "@nexhub/shared/i18n/site-messages";
import { parseSync } from "vite";
import { describe, expect, it } from "vitest";

/*
 * T102 (SC-003; research R20; quickstart, cenário 49): nada institucional fica fixo no código do
 * site. Todo texto visível escrito em `src/public/**` (casco) e `src/site/**` (componentes
 * neutros) tem de estar na lista fechada de `packages/shared/src/i18n/site-messages.ts`; o resto
 * (nome do site, menu, cabeçalho, rodapé, páginas, diretório) vem do banco.
 *
 * A análise é feita no AST dos módulos-fonte (o mesmo `parseSync` do `no-inline-style.test.ts`):
 * - texto JSX (`<p>Olá</p>`) e literais de texto como filhos (`<p>{"Olá"}</p>`);
 * - atributos que viram texto exibido ou lido por leitor de tela (`aria-label`, `title`, `alt`,
 *   `placeholder`…) quando o valor é um literal;
 * - `document.title = "…"` com literal.
 * Valores vindos de `siteMessages.x` ou dos dados (expressões) não são literais e passam.
 */

const webRoot = join(import.meta.dirname, "..");
const norm = (p: string) => p.replaceAll("\\", "/");

/** Pastas cobertas, relativas a `apps/web`. */
const SCOPES = ["src/public", "src/site"] as const;

/** Atributos cujo valor é texto para quem usa o site (visível ou anunciado). */
const TEXT_ATTRIBUTES = new Set([
  "alt",
  "title",
  "placeholder",
  "label",
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
]);

const SOURCE_EXT = /\.(ts|tsx|js|jsx)$/;
const isTestFile = (p: string) => /\.test\.(ts|tsx)$|\/test-utils\.(ts|tsx)$/.test(p);

function listSources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && SOURCE_EXT.test(e.name))
    .map((e) => norm(join(e.parentPath, e.name)))
    .filter((p) => !isTestFile(p))
    .sort();
}

type AstNode = { type: string; start: number; [key: string]: unknown };
const isNode = (v: unknown): v is AstNode =>
  typeof v === "object" && v !== null && typeof (v as { type?: unknown }).type === "string";

function walk(
  node: unknown,
  visit: (n: AstNode, parent: AstNode | null) => void,
  parent: AstNode | null = null,
): void {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit, parent);
    return;
  }
  if (!isNode(node)) return;
  visit(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (key !== "parent" && typeof value === "object" && value !== null) walk(value, visit, node);
  }
}

/** Texto como o navegador o exibe: espaços colapsados e sem pontas. */
const visible = (s: string) => s.replace(/\s+/g, " ").trim();
/** Só conta texto com alguma letra ou número (pontuação solta, como "·", não é conteúdo). */
const hasWords = (s: string) => /[\p{L}\p{N}]/u.test(s);

/** Texto de um literal de string ou de um template sem expressões; `undefined` nos outros. */
function literalText(n: unknown): string | undefined {
  if (!isNode(n)) return undefined;
  if (n.type === "Literal" && typeof n.value === "string") return n.value;
  if (n.type === "TemplateLiteral" && (n.expressions as unknown[]).length === 0) {
    return ((n.quasis as AstNode[])[0]?.value as { cooked?: string } | undefined)?.cooked;
  }
  return undefined;
}

/**
 * Textos literais que uma expressão pode produzir: o próprio literal ou os ramos de `a ? "x" : "y"`,
 * `a && "x"`, `a ?? "x"` e de parênteses (um texto fixo escondido num ternário também conta).
 */
function literalTexts(n: unknown): string[] {
  if (!isNode(n)) return [];
  const direct = literalText(n);
  if (direct !== undefined) return [direct];
  switch (n.type) {
    case "ConditionalExpression":
      return [...literalTexts(n.consequent), ...literalTexts(n.alternate)];
    case "LogicalExpression":
      return [...literalTexts(n.left), ...literalTexts(n.right)];
    case "ParenthesizedExpression":
      return literalTexts(n.expression);
    default:
      return [];
  }
}

type Finding = { file: string; line: number; text: string };

/** Textos fixos de um módulo que não estão na lista de mensagens do site. */
function findFixedTexts(file: string, code: string): Finding[] {
  const lang = file.endsWith(".tsx")
    ? "tsx"
    : file.endsWith(".jsx")
      ? "jsx"
      : file.endsWith(".js")
        ? "js"
        : "ts";
  const result = parseSync(file, code, { lang, sourceType: "module" });
  if (result.errors.length) {
    return [{ file, line: 1, text: `não foi possível analisar: ${result.errors[0]?.message}` }];
  }
  const out: Finding[] = [];
  const lineOf = (offset: number) => code.slice(0, offset).split("\n").length;
  const check = (n: AstNode, raws: string | string[] | undefined) => {
    for (const raw of raws === undefined ? [] : Array.isArray(raws) ? raws : [raws]) {
      const text = visible(raw);
      if (text === "" || !hasWords(text) || isSiteMessage(text)) continue;
      out.push({ file, line: lineOf(n.start), text });
    }
  };

  walk(result.program, (n, parent) => {
    switch (n.type) {
      case "JSXText":
        check(n, n.value as string);
        break;
      case "JSXExpressionContainer":
        // só filhos (`<p>{"x"}</p>`); o valor de atributo é tratado em `JSXAttribute`
        if (parent?.type === "JSXElement" || parent?.type === "JSXFragment")
          check(n, literalTexts(n.expression));
        break;
      case "JSXAttribute": {
        const name = isNode(n.name) && n.name.type === "JSXIdentifier" ? (n.name.name as string) : undefined;
        if (name === undefined || !TEXT_ATTRIBUTES.has(name)) break;
        const value = n.value;
        check(
          n,
          isNode(value) && value.type === "JSXExpressionContainer"
            ? literalTexts(value.expression)
            : literalTexts(value),
        );
        break;
      }
      case "AssignmentExpression": {
        const target = n.left;
        if (
          isNode(target) &&
          target.type === "MemberExpression" &&
          isNode(target.object) &&
          target.object.type === "Identifier" &&
          target.object.name === "document" &&
          isNode(target.property) &&
          target.property.name === "title"
        ) {
          check(n, literalTexts(n.right));
        }
        break;
      }
    }
  });
  return out;
}

describe("textos fixos do site público (SC-003)", () => {
  const files = SCOPES.flatMap((s) => listSources(join(webRoot, s)));

  it("encontra os módulos do casco e do site", () => {
    expect(files.some((f) => f.endsWith("/src/public/index.tsx"))).toBe(true);
    expect(files.some((f) => f.endsWith("/src/public/LoginPage.tsx"))).toBe(true);
    expect(files.some((f) => f.includes("/src/site/chrome/"))).toBe(true);
    expect(files.some((f) => f.includes("/src/site/blocks/"))).toBe(true);
  });

  it("todo texto visível de src/public/** e src/site/** está na lista de mensagens do site", () => {
    const findings = files.flatMap((f) => findFixedTexts(f, readFileSync(f, "utf8")));
    const report = findings.map((v) => `${norm(relative(webRoot, v.file))}:${v.line} "${v.text}"`);
    expect(report).toEqual([]);
  });

  it("a lista de mensagens não está vazia e não tem textos repetidos", () => {
    expect(SITE_MESSAGE_TEXTS.length).toBeGreaterThan(0);
    expect(new Set(SITE_MESSAGE_TEXTS).size).toBe(SITE_MESSAGE_TEXTS.length);
  });

  describe("o próprio detector", () => {
    const find = (code: string) => findFixedTexts("exemplo.tsx", code).map((f) => f.text);

    it("acusa texto JSX, literal como filho, atributo de texto e título da aba fixos", () => {
      expect(find(`export const A = () => <p>Bem-vindo à Prefeitura</p>;`)).toEqual([
        "Bem-vindo à Prefeitura",
      ]);
      expect(find(`export const A = () => <p>{"Secretaria de Saúde"}</p>;`)).toEqual(["Secretaria de Saúde"]);
      expect(find("export const A = () => <p>{`Ouvidoria`}</p>;")).toEqual(["Ouvidoria"]);
      expect(find(`export const A = () => <button aria-label="Abrir protocolo" />;`)).toEqual([
        "Abrir protocolo",
      ]);
      expect(find(`export const A = () => <img alt={"Brasão"} src="/x.png" />;`)).toEqual(["Brasão"]);
      expect(find(`document.title = "Portal do Servidor";`)).toEqual(["Portal do Servidor"]);
    });

    it("acusa texto fixo escondido em ternário, && ou ??", () => {
      expect(find(`export const A = ({ a }) => <p>{a ? "Protocolo" : siteMessages.login}</p>;`)).toEqual([
        "Protocolo",
      ]);
      expect(find(`export const A = ({ a }) => <p>{a && "Ouvidoria"}</p>;`)).toEqual(["Ouvidoria"]);
      expect(find(`export const A = ({ a }) => <button aria-label={a ?? "Abrir"} />;`)).toEqual(["Abrir"]);
      expect(find(`export const A = ({ a }) => <p>{a ? "Carregando…" : null}</p>;`)).toEqual([]);
    });

    it("aceita mensagens da lista, expressões, pontuação solta e atributos que não são texto", () => {
      expect(find(`export const A = () => <p>Carregando…</p>;`)).toEqual([]);
      expect(find(`export const A = () => <p>  Página não encontrada\n  </p>;`)).toEqual([]);
      expect(find(`export const A = ({ t }) => <p title={t}>{siteMessages.login} · {t}</p>;`)).toEqual([]);
      expect(find(`export const A = () => <a className="underline" href="#/" rel="noopener">x</a>;`)).toEqual(
        ["x"],
      );
      expect(find(`export const A = () => <a className="underline" href="#/">{" "}</a>;`)).toEqual([]);
    });
  });
});
