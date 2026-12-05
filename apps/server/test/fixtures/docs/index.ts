import { readFileSync } from "node:fs";

/**
 * Documentos hostis (quickstart, "Pré-requisitos" e cenário 7; contracts/blocks.md; SC-007).
 * Os arquivos `.json` ficam como chegariam do corpo da requisição ou do banco: o texto é lido
 * cru e passa por `JSON.parse`, que mantém `__proto__` como chave própria. Os casos grandes
 * (201 nós, `Grid` com 49 filhos e 1,1 MiB) são montados pelos construtores abaixo, para não
 * guardar arquivos enormes no repositório. Usados por `site-content.test.ts` e reaproveitáveis
 * pelos testes das folhas geradas e das rotas.
 */

export type HostileReason = "content_invalid" | "content_limits";

export interface HostileCase {
  /** Nome do caso (descrição do teste). */
  name: string;
  /** Arquivo em `fixtures/docs/` ou documento montado. */
  file?: string;
  build?: () => unknown;
  /** Código exato esperado. */
  reason: HostileReason;
  /** Caminho exato do nó recusado (`""` = o documento inteiro). */
  path: string;
}

/** Texto cru do arquivo (como gravado numa coluna `doc` do banco). */
export function readDocText(file: string): string {
  return readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
}

/** Documento do arquivo, já como objeto JSON. */
export function loadDoc(file: string): unknown {
  return JSON.parse(readDocText(file));
}

const textDoc = (s: string) => ({ v: 1, blocks: [{ t: "p", c: [{ t: "text", text: s }] }] });

/** Id de nó válido e único (`^[a-z0-9]{8,16}$`). */
const nodeId = (prefix: string, i: number) => `${prefix}${i.toString(36).padStart(6, "0")}`;

const textNode = (id: string, s: string) => ({ id, type: "Text", props: { content: textDoc(s) } });

/** Página com `n` blocos de texto na raiz (201 → `content_limits` em `nodes[200]`). */
export function docWithNodes(n: number): unknown {
  return {
    format: 1,
    scope: "page",
    types: { Text: 1 },
    nodes: Array.from({ length: n }, (_, i) => textNode(nodeId("txt", i), `Bloco ${i + 1}`)),
  };
}

/** Página com uma `Grid` de `n` filhos (49 → `content_limits` em `nodes[0]`). */
export function gridWithChildren(n: number): unknown {
  return {
    format: 1,
    scope: "page",
    types: { Grid: 1, Text: 1 },
    nodes: [
      {
        id: "grd1a2b3c4d",
        type: "Grid",
        props: { columns: { desktop: 4, tablet: 2, mobile: 1 }, gap: "4" },
        children: Array.from({ length: n }, (_, i) => textNode(nodeId("gtx", i), `Item ${i + 1}`)),
      },
    ],
  };
}

/** Página com JSON de pelo menos `bytes` bytes UTF-8 (1,1 MiB → `content_limits` no documento). */
export function docOfBytes(bytes: number): unknown {
  const filler = "a".repeat(bytes);
  return {
    format: 1,
    scope: "page",
    types: { Text: 1 },
    nodes: [textNode("txt1a2b3c4d", filler)],
  };
}

export const MIB = 1_048_576;

/** Todos os casos recusados ao gravar, com o código e o caminho exatos. */
export const HOSTILE_CASES: readonly HostileCase[] = [
  {
    name: "bloco desconhecido (Html)",
    file: "tipo-desconhecido.json",
    reason: "content_invalid",
    path: "nodes[0]",
  },
  {
    name: "campo extra onClick",
    file: "campo-extra-onclick.json",
    reason: "content_invalid",
    path: "nodes[0]",
  },
  {
    name: "Column fora de Section",
    file: "column-fora-de-section.json",
    reason: "content_invalid",
    path: "nodes[0]",
  },
  {
    name: 'Section "1-1" com 3 colunas',
    file: "section-1-1-tres-colunas.json",
    reason: "content_invalid",
    path: "nodes[0]",
  },
  {
    name: "link javascript:",
    file: "link-javascript.json",
    reason: "content_invalid",
    path: "nodes[0].children[0].children[0]",
  },
  { name: "201 nós", build: () => docWithNodes(201), reason: "content_limits", path: "nodes[200]" },
  {
    name: "5 níveis",
    file: "cinco-niveis.json",
    reason: "content_limits",
    path: "nodes[0].children[0].children[0].children[0].children[0]",
  },
  { name: "1,1 MiB", build: () => docOfBytes(Math.ceil(1.1 * MIB)), reason: "content_limits", path: "" },
  {
    name: "Grid com 49 filhos",
    build: () => gridWithChildren(49),
    reason: "content_limits",
    path: "nodes[0]",
  },
  {
    name: 'Section "1-1-1" com stackOn "never"',
    file: "section-stack-never-tres-colunas.json",
    reason: "content_invalid",
    path: "nodes[0]",
  },
  {
    name: "hide em mobile, tablet e desktop",
    file: "oculto-em-todas-as-telas.json",
    reason: "content_invalid",
    path: "nodes[0]",
  },
  {
    name: 'estilo "red;}body{x:y"',
    file: "estilo-cor-injecao.json",
    reason: "content_invalid",
    path: "nodes[1]",
  },
  { name: 'estilo "9999px"', file: "estilo-raio-9999px.json", reason: "content_invalid", path: "nodes[0]" },
  { name: "estilo url(//evil)", file: "estilo-url-evil.json", reason: "content_invalid", path: "nodes[0]" },
  { name: "estilo expression(", file: "estilo-expression.json", reason: "content_invalid", path: "nodes[0]" },
  { name: "hex de 3 dígitos", file: "hex-3-digitos.json", reason: "content_invalid", path: "nodes[0]" },
  { name: "hex de 8 dígitos", file: "hex-8-digitos.json", reason: "content_invalid", path: "nodes[0]" },
  { name: "id inválido", file: "id-invalido.json", reason: "content_invalid", path: "nodes[0]" },
  { name: "__proto__", file: "proto.json", reason: "content_invalid", path: "nodes[0]" },
  { name: "constructor", file: "constructor.json", reason: "content_invalid", path: "nodes[0]" },
];

/** Documento de um caso (sempre um objeto novo). */
export function caseDoc(c: HostileCase): unknown {
  if (c.build) return c.build();
  if (c.file) return loadDoc(c.file);
  throw new Error(`Caso sem documento: ${c.name}`);
}

/** Versão com nós hostis gravada direto no banco, para o teste de exibição e das folhas. */
export const SERVED_HOSTILE_FILE = "versao-hostil-servida.json";
