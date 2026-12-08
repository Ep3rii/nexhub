// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { build, parseSync, type Rollup } from "vite";
import { beforeAll, describe, expect, it } from "vitest";

type OutputChunk = Rollup.OutputChunk;
type RollupOutput = Rollup.RollupOutput;

/*
 * T006 (plan.md, Constitution Check pós-design item 1; research R3 e R20): o nosso código do site,
 * do casco público e do editor não usa estilo inline nem injeta HTML. A análise é feita no AST
 * dos módulos-fonte (e dos `moduleIds` dessas pastas no build), porque procurar o texto nos
 * chunks não funciona: o `react-dom` traz `innerHTML` em todo bundle e o `prosemirror-view`
 * usa `innerHTML` num documento destacado só para o parser ao colar HTML. Essas duas são as
 * exceções de terceiros registradas (contracts/blocks.md, "Regras de exibição").
 */

const webRoot = join(import.meta.dirname, "..");
const norm = (p: string) => p.replaceAll("\\", "/");

/** Pastas cobertas, relativas a `apps/web`. */
const SCOPES = ["src/site", "src/public", "src/admin/modules/site/editor"] as const;
/**
 * Pastas só com a análise dos módulos-fonte: a pré-visualização (T091) exibe o site dentro do
 * painel, com o mesmo `<style nonce>` do canvas. É uma tela do painel (usa a sessão, cujo chunk
 * traz a Radix), então fica fora da varredura de terceiros dos chunks, que vale para o código que
 * também roda no site público e para o editor.
 */
const SOURCE_ONLY_SCOPES = ["src/admin/modules/site/preview"] as const;
/** Só `src/site/**` responde à largura da prévia, nunca à da janela (R20, R22). */
const NO_VIEWPORT_VARIANTS = "src/site";
/**
 * No site público não pode surgir `style=""` nem `<style>` no DOM (plan.md, R3): ali também se
 * proíbe o elemento `<style>` (só o canvas do editor tem um, com nonce) e escrever estilo pelo
 * CSSOM (`el.style.x = …`, `el.style.setProperty(…)`), que cria o atributo.
 */
const NO_CSSOM_WRITES = ["src/site", "src/public"] as const;
/** Funções que criam elementos; o 2º argumento são as props (`createElement("p", { style })`). */
const ELEMENT_FACTORIES = new Set(["createElement", "jsx", "jsxs", "jsxDEV", "cloneElement"]);
/** Pacotes de terceiros que podem conter `innerHTML` (R3). Qualquer outro falha o teste. */
const THIRD_PARTY_EXCEPTIONS = new Set(["react-dom", "prosemirror-view"]);

const SOURCE_EXT = /\.(ts|tsx|js|jsx|mts|mjs)$/;
const isTestFile = (p: string) => /\.test\.(ts|tsx)$|\/test-utils\.(ts|tsx)$/.test(p);

type Violation = { file: string; line: number; rule: string };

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

function walk(node: unknown, visit: (n: AstNode) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (!isNode(node)) return;
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key !== "parent" && typeof value === "object" && value !== null) walk(value, visit);
  }
}

const HTML_SINKS = new Set(["innerHTML", "outerHTML"]);

/** Nome de uma propriedade estática (`a.b`, `a["b"]`, `{ b: … }`, `{ "b": … }`). */
function staticName(key: unknown, computed: unknown): string | undefined {
  if (!isNode(key)) return undefined;
  if (key.type === "Identifier" && !computed) return key.name as string;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  if (key.type === "TemplateLiteral" && (key.expressions as unknown[]).length === 0) {
    return ((key.quasis as AstNode[])[0]?.value as { cooked?: string } | undefined)?.cooked;
  }
  return undefined;
}

/**
 * Variantes de janela do Tailwind (`sm:`, `md:`, `lg:`, `xl:`, `2xl:`, `max-md:`, `min-[…]:`).
 * As de contêiner começam com `@` (`@md:`, `@max-md:`) e são as permitidas.
 */
const VIEWPORT_VARIANT = /(?<![@\w-])(?:(?:max-|min-)?(?:sm|md|lg|xl|2xl)|(?:max|min)-\[[^\]\s]*\]):/;

/** Analisa um módulo-fonte; `file` só serve para escolher a linguagem e as regras. */
function analyze(file: string, code: string): Violation[] {
  const lang = /\.(tsx|jsx)$/.test(file)
    ? file.endsWith(".tsx")
      ? "tsx"
      : "jsx"
    : file.endsWith(".js") || file.endsWith(".mjs")
      ? "js"
      : "ts";
  const result = parseSync(file, code, { lang, sourceType: "module" });
  const out: Violation[] = [];
  const lineOf = (offset: number) => code.slice(0, offset).split("\n").length;
  const report = (n: AstNode, rule: string) => out.push({ file, line: lineOf(n.start), rule });
  if (result.errors.length) {
    out.push({ file, line: 1, rule: `não foi possível analisar: ${result.errors[0]?.message}` });
    return out;
  }
  const checkVariants = norm(file).includes(`/${NO_VIEWPORT_VARIANTS}/`);
  const checkCssom = NO_CSSOM_WRITES.some((s) => norm(file).includes(`/${s}/`));
  /** `x.style` (estático) ou `x.style.<algo>`. */
  const isStyleTarget = (target: unknown): boolean => {
    if (!isNode(target) || target.type !== "MemberExpression") return false;
    if (staticName(target.property, target.computed) === "style") return true;
    const obj = target.object;
    return (
      isNode(obj) && obj.type === "MemberExpression" && staticName(obj.property, obj.computed) === "style"
    );
  };
  const calleeName = (callee: unknown): string | undefined => {
    if (!isNode(callee)) return undefined;
    if (callee.type === "Identifier") return callee.name as string;
    if (callee.type === "MemberExpression") return staticName(callee.property, callee.computed);
    return undefined;
  };
  const checkText = (n: AstNode, text: string | undefined) => {
    if (checkVariants && text && VIEWPORT_VARIANT.test(text)) {
      report(
        n,
        `variante de janela do Tailwind ("${VIEWPORT_VARIANT.exec(text)?.[0]}"); use a de contêiner (@sm:, @md:…)`,
      );
    }
  };

  walk(result.program, (n) => {
    switch (n.type) {
      case "JSXOpeningElement": {
        const el = isNode(n.name) && n.name.type === "JSXIdentifier" ? (n.name.name as string) : undefined;
        if (checkCssom && el === "style") report(n, "elemento <style>");
        break;
      }
      case "JSXAttribute": {
        const name = isNode(n.name) && n.name.type === "JSXIdentifier" ? (n.name.name as string) : undefined;
        if (name === "style") report(n, "prop style");
        if (name === "dangerouslySetInnerHTML") report(n, "dangerouslySetInnerHTML");
        break;
      }
      case "Property": {
        if (staticName(n.key, n.computed) === "dangerouslySetInnerHTML") report(n, "dangerouslySetInnerHTML");
        break;
      }
      case "MemberExpression": {
        const name = staticName(n.property, n.computed);
        if (name && HTML_SINKS.has(name)) report(n, name);
        break;
      }
      case "NewExpression": {
        if (calleeName(n.callee) === "Function" && isNode(n.callee) && n.callee.type === "Identifier") {
          report(n, "new Function");
        }
        break;
      }
      case "AssignmentExpression": {
        const left = n.left;
        if (!isNode(left) || left.type !== "MemberExpression") break;
        if (staticName(left.property, left.computed) === "cssText") report(n, "style.cssText");
        else if (checkCssom && isStyleTarget(left)) report(n, "estilo via CSSOM");
        break;
      }
      case "CallExpression": {
        const callee = n.callee;
        const fn = calleeName(callee);
        const args = n.arguments as unknown[];
        if (isNode(callee) && callee.type === "Identifier" && (fn === "eval" || fn === "Function")) {
          report(n, fn === "eval" ? "eval" : "new Function");
        }
        if ((fn === "setTimeout" || fn === "setInterval") && isNode(args[0])) {
          const a0 = args[0];
          if (a0.type === "Literal" || a0.type === "TemplateLiteral") report(n, `${fn} com código em texto`);
        }
        if (checkCssom && fn === "createElement" && staticName(args[0], true)?.toLowerCase() === "style") {
          report(n, "elemento <style>");
        }
        if (fn && ELEMENT_FACTORIES.has(fn) && isNode(args[1]) && args[1].type === "ObjectExpression") {
          for (const prop of args[1].properties as unknown[]) {
            if (isNode(prop) && prop.type === "Property" && staticName(prop.key, prop.computed) === "style") {
              report(prop, "prop style");
            }
          }
        }
        if (checkCssom && isNode(callee) && callee.type === "MemberExpression") {
          const m = staticName(callee.property, callee.computed);
          if ((m === "setProperty" || m === "removeProperty") && isStyleTarget(callee)) {
            report(n, "estilo via CSSOM");
          }
          if (m === "assign" && isStyleTarget(args[0])) {
            report(n, "estilo via CSSOM");
          }
        }
        if (!isNode(callee) || callee.type !== "MemberExpression") break;
        const method = staticName(callee.property, callee.computed);
        if (method === "insertAdjacentHTML") report(n, "insertAdjacentHTML");
        if (method === "setAttribute" || method === "setAttributeNS") {
          const attr = method === "setAttribute" ? args[0] : args[1];
          const value = staticName(attr, true);
          if (value === undefined) report(n, `${method} com nome de atributo dinâmico`);
          else if (value.trim().toLowerCase() === "style") report(n, `${method}("style")`);
        }
        break;
      }
      case "Literal":
        if (typeof n.value === "string") checkText(n, n.value);
        break;
      case "TemplateElement":
        checkText(
          n,
          (n.value as { cooked?: string; raw: string }).cooked ?? (n.value as { raw: string }).raw,
        );
        break;
      case "JSXText":
        checkText(n, n.value as string);
        break;
    }
  });
  return out;
}

const format = (v: Violation[]) => v.map((x) => `${norm(relative(webRoot, x.file))}:${x.line} ${x.rule}`);

/** Nome do pacote dono de um módulo de `node_modules`. */
function packageOf(id: string): string | undefined {
  const p = norm(id);
  const i = p.lastIndexOf("/node_modules/");
  if (i < 0) return undefined;
  const parts = p.slice(i + "/node_modules/".length).split("/");
  return parts[0]?.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
}

/**
 * Folhas de estilo importadas pelas pastas cobertas (ex.: `editor/editor.css`, T090) não são
 * código: viram um arquivo `.css` servido por `'self'`, sem como injetar HTML. Ficam fora da
 * análise do AST, que é de JavaScript.
 */
const STYLESHEET = /\.css$/;

const inScope = (id: string) => {
  const p = norm(id).split("?")[0] as string;
  return (
    !p.includes("/node_modules/") && !STYLESHEET.test(p) && SCOPES.some((s) => p.includes(`/apps/web/${s}/`))
  );
};

describe("analisador (autoteste)", () => {
  const rules = (file: string, code: string) => analyze(file, code).map((v) => v.rule);

  it("acusa prop style, innerHTML, dangerouslySetInnerHTML e setAttribute('style')", () => {
    const code = [
      "const a = <div style={{ color: 'red' }} />;",
      "const b = <p dangerouslySetInnerHTML={{ __html: x }} />;",
      "el.innerHTML = '<b>x</b>';",
      "el['outerHTML'] = y;",
      "el.setAttribute('STYLE', 'color:red');",
      "el.setAttribute(attr, 'x');",
      "el.insertAdjacentHTML('beforeend', z);",
      "createElement('p', { dangerouslySetInnerHTML: { __html: x } });",
      "jsx('div', { style: s });",
      "el.style.cssText = 'color:red';",
      "eval(code);",
      "new Function('return 1');",
      "setTimeout('alert(1)', 10);",
    ].join("\n");
    const expected = [
      "prop style",
      "dangerouslySetInnerHTML",
      "innerHTML",
      "outerHTML",
      'setAttribute("style")',
      "setAttribute com nome de atributo dinâmico",
      "insertAdjacentHTML",
      "dangerouslySetInnerHTML",
      "prop style",
      "style.cssText",
      "eval",
      "new Function",
      "setTimeout com código em texto",
    ];
    expect(rules("/x/apps/web/src/public/a.tsx", code)).toEqual(expected);
    expect(rules("/x/apps/web/src/admin/modules/site/editor/a.tsx", code)).toEqual(expected);
  });

  it("no site e no casco público, acusa <style> e estilo via CSSOM; no editor, não", () => {
    const code = [
      "const s = <style>{css}</style>;",
      "document.createElement('STYLE');",
      "el.style.color = 'red';",
      "el.style = 'color:red';",
      "el.style.setProperty('color', 'red');",
      "Object.assign(el.style, { color: 'red' });",
    ].join("\n");
    const expected = [
      "elemento <style>",
      "elemento <style>",
      "estilo via CSSOM",
      "estilo via CSSOM",
      "estilo via CSSOM",
      "estilo via CSSOM",
    ];
    expect(rules("/x/apps/web/src/site/a.tsx", code)).toEqual(expected);
    expect(rules("/x/apps/web/src/public/a.tsx", code)).toEqual(expected);
    expect(rules("/x/apps/web/src/admin/modules/site/editor/canvas/a.tsx", code)).toEqual([]);
  });

  it("aceita classes, atributos comuns, leitura de estilo e o estilo como dado do nó", () => {
    const code = [
      "const a = <div className='p-2 @md:p-4 @max-sm:hidden' data-x='1' />;",
      "el.setAttribute('aria-expanded', 'true');",
      "el.textContent = 'ok';",
      "const w = getComputedStyle(el).width + el.style.color;",
      "const node = { style: { padding: 'nx-space-4' } };",
      "setTimeout(() => go(), 10);",
    ].join("\n");
    expect(rules("/x/apps/web/src/site/a.tsx", code)).toEqual([]);
  });

  it("aceita o <style nonce> do canvas do editor", () => {
    const code = "const s = <style nonce={nonce}>{css}</style>;";
    expect(rules("/x/apps/web/src/admin/modules/site/editor/canvas/a.tsx", code)).toEqual([]);
  });

  it("acusa variantes de janela só em src/site", () => {
    const code =
      // biome-ignore lint/suspicious/noTemplateCurlyInString: é código-fonte analisado, com interpolação
      "const a = <div className={`p-2 md:p-4 ${x}`} />; const b = 'hover:lg:block'; const c = 'max-[600px]:hidden';";
    expect(rules("/x/apps/web/src/site/a.tsx", code)).toHaveLength(3);
    expect(rules("/x/apps/web/src/public/a.tsx", code)).toEqual([]);
    expect(rules("/x/apps/web/src/site/b.tsx", "const t = <p>sm: texto</p>;")).toHaveLength(1);
  });
});

describe("sem estilo inline nem HTML injetado (T006, R3, R20)", () => {
  const sources = [...SCOPES, ...SOURCE_ONLY_SCOPES].flatMap((s) => listSources(join(webRoot, s)));
  let buildIds: string[] = [];
  let scopedChunks: OutputChunk[] = [];

  beforeAll(async () => {
    const previousEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const result = (await build({
        root: webRoot,
        configFile: join(webRoot, "vite.config.ts"),
        mode: "production",
        logLevel: "silent",
        build: { write: false },
      })) as RollupOutput | RollupOutput[];
      const output = (Array.isArray(result) ? result[0] : result) as RollupOutput;
      const chunks = output.output.filter((f): f is OutputChunk => f.type === "chunk");
      buildIds = [...new Set(chunks.flatMap((c) => c.moduleIds).filter(inScope))]
        .map((id) => norm(id).split("?")[0] as string)
        .sort();
      // chunks com código das pastas cobertas e o que eles importam estaticamente
      const byName = new Map(chunks.map((c) => [c.fileName, c]));
      const seen = new Map<string, OutputChunk>();
      const visit = (c: OutputChunk) => {
        if (seen.has(c.fileName)) return;
        seen.set(c.fileName, c);
        for (const imp of c.imports) {
          const next = byName.get(imp);
          if (next) visit(next);
        }
      };
      for (const c of chunks) if (c.moduleIds.some(inScope)) visit(c);
      scopedChunks = [...seen.values()];
    } finally {
      process.env.NODE_ENV = previousEnv;
    }
  }, 120_000);

  it("há módulos-fonte a analisar (o casco público existe)", () => {
    expect(sources.some((p) => p.includes("/src/public/"))).toBe(true);
    expect(sources.some((p) => p.includes("/src/admin/modules/site/preview/"))).toBe(true);
  });

  it("os módulos-fonte não usam style, innerHTML, dangerouslySetInnerHTML nem setAttribute('style')", () => {
    const violations = sources.flatMap((f) => analyze(f, readFileSync(f, "utf8")));
    expect(format(violations)).toEqual([]);
  });

  it("todo módulo dessas pastas que entra no build foi analisado", () => {
    expect(buildIds.length).toBeGreaterThan(0);
    const analyzed = new Set(sources.map((p) => p.toLowerCase()));
    const missing = buildIds.filter((id) => !analyzed.has(id.toLowerCase()));
    // um módulo do build fora da lista (extensão nova, arquivo gerado) também é analisado
    const violations = missing
      .filter((id) => existsSync(id))
      .flatMap((id) => analyze(id, readFileSync(id, "utf8")));
    expect(format(violations)).toEqual([]);
    expect(missing.filter((id) => !existsSync(id) || !SOURCE_EXT.test(id))).toEqual([]);
  });

  it("no build, só os terceiros registrados (react-dom, prosemirror-view) contêm innerHTML e afins", () => {
    const dangerous =
      /\b(innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML)\b|setAttribute\(\s*["'`]style["'`]/i;
    const offenders = new Set<string>();
    for (const c of scopedChunks) {
      for (const [id, mod] of Object.entries(c.modules)) {
        const pkg = packageOf(id);
        if (!pkg || THIRD_PARTY_EXCEPTIONS.has(pkg)) continue;
        if (dangerous.test(mod.code ?? "")) offenders.add(pkg);
      }
    }
    expect([...offenders].sort()).toEqual([]);
  });
});
