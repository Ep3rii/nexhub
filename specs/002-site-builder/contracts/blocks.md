# Contrato dos Nós e Blocos (formato próprio do documento)

Fonte da verdade dos documentos montados no construtor (FR-006 a FR-014, FR-010 a FR-010e,
Constituição IV). O formato é **nosso**, sem dependência de biblioteca de construtor (research
R2, R5). Os esquemas Zod, as operações de árvore, o gerador de CSS e o cálculo de contraste ficam
em `packages/shared/src/site/` e são usados pelo servidor (gravação, publicação e exibição) e
pelo editor (campos, canvas e prévia). O site público não leva Zod nem o gerador: o renderizador
faz as próprias checagens mínimas (ver "Regras de exibição") e usa as folhas servidas.

Vocabulário: **nó** é qualquer elemento da árvore; **bloco** é um nó que a pessoa insere pela
paleta (todos, menos `Column`); **contêiner** é um nó com filhos (`Section`, `Column`, `Grid`).

## Documento

```ts
type Doc = {
  format: 1;                                   // versão do formato do documento
  scope: "page" | "header" | "footer" | "section";
  types: Partial<Record<NodeType, number>>;    // versão de formato de cada tipo usado
  nodes: Node[];                               // filhos da raiz
};

type Node = {
  id: NodeId;                                  // ^[a-z0-9]{8,16}$, único no documento
  type: NodeType;
  props: PropsOf<NodeType>;                    // esquema do tipo, .strict()
  style?: StyleSpec;                           // aparência (seção "Estilo")
  responsive?: Responsive;                     // opções por tamanho de tela
  children?: Node[];                           // só em contêineres
};
```

- `scope` define o que pode ir na raiz (tabela "Onde cada tipo é permitido"). Modelos de página
  usam `scope: "page"`. Uma seção salva tem `scope: "section"` e **exatamente um** nó na raiz, do
  tipo `Section`. Para exibir e gerar CSS, um documento `section` é tratado como corpo de página:
  usa o escopo de exibição `page` (classe `nx-s-page`, gerador chamado com `"page"`), no canvas,
  na pré-visualização e na lista de seções salvas.
- O menu (`nav`) e o tema (`theme`) têm formatos próprios (seções "Menu" e "Tema").
- Todos os objetos usam `.strict()`, que recusa campos extras (FR-011, SC-007). Os textos passam
  por NFC e não aceitam caracteres de controle, exceto `\n` onde indicado. `__proto__`,
  `constructor` e `prototype` são recusados como chave em qualquer nível.
- Os ids são gerados pelo editor (10 caracteres base 36 de `crypto.getRandomValues`). Ao inserir
  uma seção salva, duplicar um nó ou criar página por modelo, **todos** os ids da cópia são
  trocados (`cloneWithNewIds`).

## Limites (FR-012)

| Limite | Valor | `reason` |
|---|---|---|
| Nós no documento, contagem recursiva (`Column` não conta) | 200 | `content_limits` |
| Níveis de aninhamento: nível de um nó = 1 + quantidade de `Section` e `Grid` acima dele | 4 | `content_limits` |
| Tamanho do JSON do documento (`Buffer.byteLength`, UTF-8) | 1 MiB (1.048.576 bytes) | `content_limits` |
| Filhos de uma `Grid` | 48 | `content_limits` |
| Itens do menu | 50, em até 2 níveis | `content_invalid` |

A mensagem de erro diz qual limite foi ultrapassado e o valor encontrado.

## Onde cada tipo é permitido

| Tipo (`type`) | Rótulo pt-BR | Versão | Raiz de página | Raiz de cabeçalho/rodapé | Dentro de `Column`/`Grid` |
|---|---|---|---|---|---|
| `Section` | Seção | 1 | sim | sim (só para dispor colunas) | sim (respeitando a profundidade) |
| `Column` | Coluna | 1 | não | não | só como filho direto de `Section` |
| `Grid` | Grade | 1 | sim | não | sim (respeitando a profundidade) |
| `Text` | Texto | 1 | sim | sim | sim |
| `Image` | Imagem | 1 | sim | não | sim (não em cabeçalho/rodapé) |
| `Button` | Botão | 1 | sim | não | sim (não em cabeçalho/rodapé) |
| `Table` | Tabela | 1 | sim | não | sim (não em cabeçalho/rodapé) |
| `LinkBar` | Barra de links | 1 | sim | sim | sim |
| `SiteLogo` | Logo e nome do site | 1 | sim | sim | sim |
| `FooterContacts` | Rodapé e contatos | 1 | sim | só no rodapé | sim (no rodapé e em páginas) |
| `Directory` | Diretório | 1 | sim | não | sim (não em cabeçalho/rodapé) |

- Em cabeçalho e rodapé, os blocos permitidos são os da FR-025 (logo/nome do site, barra de
  links, texto, rodapé/contatos); `Section` e `Column` servem só para dispô-los em colunas.
- O servidor recusa um tipo fora dessa tabela ou fora do lugar permitido (`content_invalid`, com
  o caminho, ex.: `nodes[2].children[1].children[0]`). No editor, a mesma regra vai no `accept` de
  cada zona de soltura e nos comandos da Estrutura.

## Contêineres

### Section (v1)

| Prop | Esquema |
|---|---|
| `layout` | `"1"` \| `"1-1"` \| `"1-2"` \| `"2-1"` \| `"1-3"` \| `"3-1"` \| `"1-1-1"` \| `"1-2-1"` \| `"1-1-1-1"`. `"2-1"` aparece como "Conteúdo + barra lateral" (FR-007) |
| `width` | `"contained"` (largura de leitura, centralizada) \| `"full"` (largura total) |
| `gap` | token de espaçamento (`Space`) |
| `stackOn` | `"mobile"` (padrão) \| `"tablet"` \| `"never"`: abaixo de qual largura as colunas empilham (FR-010b). `"never"` só é aceito em layouts de até 2 colunas (`"1"`, `"1-1"`, `"1-2"`, `"2-1"`, `"1-3"`, `"3-1"`); com 3 ou 4 colunas, a gravação é recusada (`content_invalid`: "com 3 ou 4 colunas, as colunas precisam empilhar em telas estreitas") e, ao servir, o valor é descartado e vale o padrão `"mobile"` |
| `mobileOrder` | opcional: permutação dos índices das colunas (ex.: `[1, 0]`) usada quando empilhadas; padrão, a ordem natural |
| `label` | string 0–80 opcional; nome da região para leitores de tela (`<section aria-label>`); sem rótulo, vira `<div>` |

`children`: **exatamente** tantos nós `Column` quanto as partes do `layout` (ex.: `"1-2-1"` → 3).
Trocar o layout para menos colunas só é aceito pelo editor se as colunas removidas estiverem
vazias; senão, o editor pergunta e move o conteúdo para a última coluna mantida.

### Column (v1)

Sem props (`{}`). `children`: blocos e contêineres permitidos. Aceita `style` (fundo próprio da
coluna, por exemplo). Não é arrastável no canvas; a ordem das colunas muda pela Estrutura
(Alt+↑/↓) ou por `mobileOrder`.

### Grid (v1)

| Prop | Esquema |
|---|---|
| `columns` | `{ desktop: 1–4, tablet: 1–3, mobile: 1–2 }` |
| `gap` | token de espaçamento |
| `label` | string 0–80 opcional |

`children`: até 48 nós, sem `Column` (acima disso, `content_limits`, FR-012).

## Blocos

Campos marcados **(publicar)** são obrigatórios só ao publicar: no rascunho podem ficar vazios e
geram o aviso `incomplete` (research R5, R25).

### Text (v1)

| Prop | Esquema |
|---|---|
| `content` | `TextDoc` (abaixo) **(publicar: ao menos um caractere)** |

O alinhamento do bloco é `style.align`.

### Image (v1)

| Prop | Esquema |
|---|---|
| `imageId` | inteiro positivo **(publicar)**. Ao gravar o rascunho, uma imagem que não existe em `site_images` gera o aviso `image_missing`. Ao publicar, recusa com `400 validation/content_invalid` e o caminho do nó. Na exibição, imagem ausente faz o bloco ser omitido |
| `alt` | string 0–300; **(publicar: 1–300 se `decorative = false`)** |
| `decorative` | boolean; `true` exige `alt` vazio e gera `alt=""` (FR-015) |
| `caption` | string 0–300 opcional (`<figcaption>`) |
| `size` | `"sm"` \| `"md"` \| `"lg"` \| `"full"` |
| `link` | `Link` opcional |

### Button (v1)

| Prop | Esquema |
|---|---|
| `label` | string 0–80 **(publicar: 1–80)** |
| `link` | `Link` **(publicar)** |
| `variant` | `"primary"` \| `"secondary"` (cores padrão do tema; `style` pode trocar) |

Se o destino é uma página indisponível para quem vê, o botão não é exibido.

### Table (v1, FR-008a)

```ts
type Table = {
  v: 1;
  caption: string;                 // 0–200; (publicar: 1–200) → <caption>
  header: string[];                // 1–8 colunas, cada uma 0–120
  rows: Cell[][];                  // 0–100 linhas; cada linha com exatamente header.length células
  rowHeaders: boolean;             // primeira coluna como <th scope="row">; padrão false
};
type Cell = { text: string; link?: Link };   // text 0–500, sem \n; um link cobre o texto todo
```

Prop única `table: Table`. Exibição: `<div role="region" aria-labelledby="<id da caption>"
tabindex="0" class="overflow-x-auto">` com `<table>`, `<caption>` e `<th scope="col">`. A
rolagem horizontal fica dentro do bloco. Uma célula com link indisponível mostra só o texto.

### LinkBar (v1)

| Prop | Esquema |
|---|---|
| `title` | string 0–80 opcional (vira `<h2>` visualmente pequeno, ou `aria-label` da `nav`) |
| `items` | 0–20 `{ label: string 0–80, link: Link? }` **(publicar: 1–20 itens, cada um com rótulo e link)** |

Exibido como `<nav aria-label>` com uma lista. Os itens com destino indisponível somem.

### SiteLogo (v1)

| Prop | Esquema |
|---|---|
| `showName` | boolean (padrão `true`); o nome vem de `/public/site` na exibição (FR-026) |
| `imageId` | inteiro opcional, com a mesma regra do `Image`; sem imagem, usa o símbolo da marca (`src/site/blocks/brand-symbol.tsx`) |
| `size` | `"sm"` \| `"md"` \| `"lg"` |
| `linkHome` | boolean (padrão `true`): envolve em link para `#/` |

O texto alternativo de uma imagem de logo é sempre o nome do site.

### FooterContacts (v1)

| Prop | Esquema |
|---|---|
| `title` | string 0–80 opcional |
| `address` | string 0–300 opcional, aceita `\n` |
| `phones` | 0–10 `{ label: string 0–40, number: tel }` |
| `emails` | 0–10 `{ label: string 0–40, address: email }` |
| `hours` | string 0–200 opcional |

Exibido como `<address>`. Os campos vazios não aparecem.

### Directory (v1, US4)

| Prop | Esquema |
|---|---|
| `title` | string 0–80 opcional |
| `kinds` | `["department"]` \| `["system"]` \| `["department","system"]` |
| `categoryIds` | `number[]` 0–100; vazio = todas. Os ids precisam existir no tipo certo, conferidos ao gravar pelo validador que o módulo `directory` registra no `site` (`registerBlockValidator`) |
| `searchPlaceholder` | string 0–80 opcional |

O componente público é carregado sob demanda. Ele busca `/public/directory`, filtra no
navegador (research R17) e anuncia a quantidade de resultados (`role="status"`). Os links de
sistema e de e-mail são montados pelo mesmo `hrefFor` de `src/site/render/Link.tsx`. Sem
resultados, mostra "Nada encontrado para "<termo>"". Os campos vazios não aparecem (US4-6).

## Estilo (`StyleSpec`, FR-010)

```ts
type ColorToken = "primary" | "secondary" | "accent" | "surface" | "surface-alt" | "text"
                | "white" | "black";
type Color = { token: ColorToken } | { hex: string };   // hex: ^#[0-9a-f]{6}$ (normalizado em minúsculas)
type Space = "0" | "1" | "2" | "3" | "4" | "6" | "8" | "12";

type StyleSpec = {
  bg?: {
    color?: Color;
    image?: {
      imageId: number;                                    // imagem própria (site_images)
      fit: "cover" | "contain";
      position: "center" | "top" | "bottom";
      overlay?: { color: Color; opacity: 60 | 75 | 90 }; // véu; obrigatório se há texto por cima (P18);
                                                          // token → variável do tema, hex → rgb() literal
    };
  };
  text?: { color?: Color; size?: "sm" | "base" | "lg" | "xl" | "2xl" | "3xl";
           align?: "start" | "center" | "end" };
  padding?: { y?: Space; x?: Space };
  margin?: { top?: Space; bottom?: Space };
  border?: { width: "1" | "2" | "4"; color: Color };
  radius?: "none" | "sm" | "md" | "lg" | "xl" | "full";
  shadow?: "none" | "sm" | "md" | "lg";
};

type Responsive = { hide?: { mobile?: true; tablet?: true; desktop?: true } };
```

- Nada de CSS, classe, `url` ou cor por nome vindos do documento. Qualquer valor fora dos
  conjuntos acima é recusado ao gravar (`content_invalid`) e **descartado** ao servir (o nó
  continua, sem aquele estilo).
- Larguras de contêiner (`@container nx`): celular < 640 px, tablet 640–1023 px, computador
  ≥ 1024 px. São as faixas normativas da FR-010b; "tela estreita" é a faixa celular, testada a
  partir de 360 px. As larguras da prévia do editor (390, 768 e 1280 px) e dos testes do site
  (360, 800 e 1280 px) caem dentro dessas faixas.
- Um nó com `hide` nos três tamanhos é recusado (`content_invalid`: "o bloco ficaria oculto em
  todas as telas").

## Contraste (D2, research R24)

- **Mínimo**: 4,5:1 para texto; 3:1 quando o tamanho efetivo do texto do nó é `xl`, `2xl` ou
  `3xl`. Fórmula de luminância relativa da WCAG 2.x, sem arredondar.
- **Cores efetivas**: fundo = o do nó, senão o do ancestral mais próximo, senão `surface` do
  tema; texto = a do nó, senão a herdada, senão `on-<token>` do fundo efetivo (quando é token),
  senão `text` do tema. Tokens resolvidos com o **tema publicado** (na publicação do tema, com o
  tema novo).
- **Nós verificados**: os que exibem texto visível, definidos pelo predicado
  `textBearing(node)` de cada tipo no `nodeRegistry` (não por lista fixa no `contrast.ts`). Na
  v1: `Text`, `Button`, `Table`, `LinkBar`, `SiteLogo` (com `showName`), `FooterContacts`,
  `Directory` e `Image` (quando `caption` não está vazia: a legenda usa as cores efetivas do
  nó). O teste `blocks-registry.test.ts` renderiza cada tipo com as props de exemplo
  preenchidas (todos os textos opcionais com conteúdo) e falha se o resultado tem texto visível
  e `textBearing` devolve `false`, para que um bloco novo com texto não escape do contraste.
- **Contraste não textual (WCAG 1.4.11)**: não é verificado para o fundo do `Button` contra o
  pai nem para bordas e sombras. O rótulo do `Button` identifica o controle e é verificado como
  texto contra o fundo efetivo do próprio botão; bordas e sombras são decorativas nos blocos da
  v1. Justificativa em research R24.
- **Imagem de fundo**: se há nó verificado sob ela sem fundo próprio, `overlay` é obrigatório
  (`contrast_image_overlay`). O fundo efetivo é o véu composto sobre preto e sobre branco
  (`a·C + (1−a)·P`); os dois precisam passar. Um véu com `{ token }` é resolvido com o tema
  publicado (na publicação do tema, com o tema novo), como qualquer token.
- **Erro**: `400 validation/contrast_insufficient` (ou `contrast_image_overlay`), com `fields:
  [{ path, ratio, minimum, foreground, background }]`. Ex.: `{ path: "nodes[0].children[1]
  .children[0]", ratio: 3.12, minimum: 4.5, foreground: "#777777", background: "#ffffff" }`.

## Texto formatado (`TextDoc`, FR-008)

```ts
type TextDoc = { v: 1; blocks: TextBlock[] };          // 0–200 blocos; ≤ 20.000 caracteres somados
type TextBlock =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: 2 | 3 | 4; c: Inline[] }          // sem h1: o título da página é o h1
  | { t: "ul" | "ol"; items: Inline[][] };             // 1–100 itens; sem listas aninhadas
type Inline =
  | { t: "text"; text: string; b?: true; i?: true }    // 1–5.000 caracteres, sem \n
  | { t: "link"; link: Link; c: TextRun[] }            // sem link dentro de link
  | { t: "br" };
type TextRun = { t: "text"; text: string; b?: true; i?: true };
```

- Não há HTML, estilo, classe, cor, alinhamento por trecho, imagem nem tabela.
- **Edição**: campo ProseMirror próprio, só no painel (research R6), com esquema que espelha a
  AST. As funções `pmToAst` e `astToPm` ficam em `packages/shared/src/site/richtext-convert.ts`
  (sobre JSON, sem importar o ProseMirror). Colar passa pelo esquema; o servidor revalida.
- **Exibição**: `p`, `h2`–`h4`, `ul`/`ol`/`li`, `strong`, `em`, `a` e `br`, montados com
  `createElement`. Links herdam a cor do texto e são sublinhados.

## Link (FR-009)

```ts
type Link =
  | { kind: "url"; href: string }        // new URL(href): protocolo http: ou https:; sem usuário:senha; ≤ 2.048
  | { kind: "email"; address: string }   // e-mail ≤ 254 → mailto:
  | { kind: "tel"; number: string }      // [+0-9 ()-], 3–30 → tel: (só dígitos e +)
  | { kind: "page"; pageId: number };    // página interna → #/ (inicial) ou #/p/<slug>
```

- Qualquer outra forma é recusada (`content_invalid`): `javascript:`, `data:`, `vbscript:`,
  `file:`, URL relativa, espaços ou maiúsculas no esquema e entidades HTML.
- **Na resposta pública**, `page` sai resolvido como `{ kind: "page", pageId, slug }`, ou como
  `{ kind: "unavailable" }` quando o destino não está publicado ou é restrito para quem vê.
- O `href` é **montado só pelo renderizador**; qualquer falha nessa montagem omite o link e
  mantém o texto (FR-047).
- **Links externos** (`url`) recebem `target="_blank"`, `rel="noopener noreferrer"` e um
  `<span class="sr-only"> (abre em nova aba)</span>`. `mailto:` e `tel:` não abrem aba.

## Documento resolvido (respostas públicas e pré-visualização)

Nas respostas de `/public/pages/*`, `/public/chrome` e `POST /site/preview` (e na leitura do
editor), as referências a imagens são **resolvidas**: `Image.imageId`, `SiteLogo.imageId` e
`style.bg.image.imageId` ganham, ao lado do id, `image: { id, src, width, height }` com
`src = "/media/site/<sha256>.<ext>"`. Os links `page` ganham `slug` ou viram `unavailable`; na
leitura do editor (páginas, cabeçalho e rodapé), o link sem destino disponível fica como gravado
(`{ kind: "page", pageId }`, sem `slug`), para o rascunho poder ser salvo de novo. O
renderizador e o gerador de CSS só aceitam `src` que casa `^/media/site/[0-9a-f]{64}\.(png|jpg|webp)$`.

## Menu (`nav`)

```ts
type NavDoc = { v: 1; items: NavItem[] };              // até 50 itens no total
type NavItem =
  | { id: string; label: string; link: Link }          // label 1–60; link page ou url
  | { id: string; label: string; children: NavLeaf[] };// grupo; 1–20 filhos
type NavLeaf = { id: string; label: string; link: Link };   // 2º nível; sem grupos dentro de grupos
```

O menu é editado numa tela própria, com o mesmo componente de árvore acessível da Estrutura
(mover para cima e para baixo, para dentro e para fora do grupo). Na resposta pública, os itens
sem destino disponível somem, e os grupos vazios também (FR-024, FR-024a, FR-037c).

## Tema (`theme`, FR-010d)

```ts
type ThemeDoc = {
  v: 1;
  colors: {                                // todos ^#[0-9a-f]{6}$
    primary: string; secondary: string; accent: string;
    surface: string; "surface-alt": string; text: string;
  };
  font: "inter" | "system";                // P17
  radius: "none" | "small" | "medium" | "large";
  spacing: "compact" | "normal" | "relaxed";
};
```

- **Regras do próprio tema** (bloqueantes, `contrast_insufficient`): `text` sobre `surface` e
  sobre `surface-alt` ≥ 4,5:1; `primary` sobre `surface` ≥ 4,5:1.
- **Derivados** (não gravados, calculados pelo gerador): `on-<token>` para cada cor (branco ou
  preto, o de maior contraste; `white` e `black` têm `on-` fixos); `veil-<token>-<60|75|90>`
  para os oito tokens de cor (a cor do token com a opacidade do véu, `rgb(R G B / A)`); escalas
  de cantos e de espaçamento multiplicadas pela base.
- **Semente**: `primary #3a3fb8`, `secondary #1b1d5c`, `accent #22ccee`, `surface #ffffff`,
  `surface-alt #f4f6fb`, `text #141634`, `font inter`, `radius medium`, `spacing normal`.
- **Publicar** verifica o contraste em todos os documentos guardados (research R24).

## Geração das folhas de estilo (contrato do gerador)

Funções puras em `packages/shared/src/site/style/generate.ts`, usadas pelo servidor (folhas
servidas) e pelo editor (canvas e prévia, num `<style nonce>`).

**Entradas**:

- `generateNodeCss(doc: Doc resolvido, scope: "page" | "header" | "footer")` (um documento
  `section` é gerado com `"page"`);
- `generateThemeCss(theme: ThemeDoc)`.

Os documentos já passaram pelo esquema; o gerador **não confia nisso** e revalida cada valor
pelas tabelas abaixo.

**A folha de nós não depende do tema**: `generateNodeCss` não recebe o tema e nunca resolve um
token em cor. Todo token vira referência a variável (`var(--nx-c-<token>)`,
`var(--nx-on-<token>)`, `var(--nx-veil-<token>-<opacidade>)`), definida só na folha do tema. Só
`{ hex }` vira cor literal. Assim a folha de uma versão publicada continua correta depois de
qualquer publicação do tema, e o cache e o hash (documento + `GENERATOR_VERSION`) não precisam
incluir o tema. O teste de fuzz confere também que a saída não muda com o tema (gera o mesmo
documento sob temas aleatórios e compara os bytes).

**Saída** — gramática fechada (o teste de fuzz confere toda saída contra ela):

```text
folha-de-nós  := ( regra | bloco-container )*
bloco-container := "@container nx (" CONDIÇÃO "){" regra+ "}"
regra         := ".nx-s-" ESCOPO " .nx-n-" ID ( " > " FILHO )? "{" decl ( ";" decl )* "}"
folha-do-tema := ".nx-site{" var ( ";" var )* "}"
decl          := PROPRIEDADE ":" VALOR
var           := "--nx-" NOME ":" VALOR-DE-TEMA
```

- `ESCOPO` ∈ `page`, `header`, `footer`; `ID` casa `^[a-z0-9]{8,16}$`; `FILHO` ∈
  `.nx-col:nth-child(1..4)` (ordem das colunas empilhadas).
- `CONDIÇÃO` ∈ `max-width: 639.98px`, `min-width: 640px) and (max-width: 1023.98px`,
  `min-width: 1024px`, `max-width: 1023.98px` (tabela fixa).
- **Propriedades permitidas** e de onde vem o valor:

  | Propriedade | Valor permitido |
  |---|---|
  | `background-color`, `color`, `border-color` | `var(--nx-c-<token>)`, `var(--nx-on-<token>)` ou `#rrggbb` |
  | `background-image` | `url("/media/site/<sha256>.<png\|jpg\|webp>")`, opcionalmente precedido do véu `linear-gradient(V, V)`, em que `V` é `var(--nx-veil-<token>-<60\|75\|90>)` (véu com cor do tema) ou `rgb(R G B / A)` com `R G B` inteiros 0–255 e `A` ∈ `0.6`, `0.75`, `0.9` (véu com cor livre) |
  | `background-size` | `cover` \| `contain` |
  | `background-position` | `center` \| `top` \| `bottom` |
  | `background-repeat` | `no-repeat` |
  | `padding-block`, `padding-inline`, `margin-block-start`, `margin-block-end`, `gap` | `var(--nx-space-<0\|1\|2\|3\|4\|6\|8\|12>)` |
  | `border-width` | `1px` \| `2px` \| `4px` |
  | `border-style` | `solid` |
  | `border-radius` | `var(--nx-radius-<none\|sm\|md\|lg\|xl\|full>)` |
  | `box-shadow` | `var(--nx-shadow-<sm\|md\|lg>)` \| `none` |
  | `font-size` | `var(--nx-text-<sm\|base\|lg\|xl\|2xl\|3xl>)` |
  | `text-align` | `start` \| `center` \| `end` |
  | `display` | `none` (só em blocos `@container` de ocultar) |
  | `grid-template-columns` | valores da tabela fixa dos layouts e de `Grid.columns` (ex.: `1fr 2fr`, `repeat(3,minmax(0,1fr))`, `1fr` ao empilhar) |
  | `order` | inteiro 0–3 (só em `mobileOrder`) |

- **Variáveis do tema** (`VALOR-DE-TEMA`): cores `#rrggbb` (`--nx-c-*`, `--nx-on-*`); véus
  `--nx-veil-<token>-<60|75|90>` com `rgb(R G B / A)` (inteiros 0–255, `A` ∈ `0.6`, `0.75`,
  `0.9`); `--nx-font` de uma tabela fixa
  (`"Inter Variable", "Segoe UI", system-ui, sans-serif` ou `system-ui, "Segoe UI", Roboto,
  sans-serif`); escalas `--nx-space-*`, `--nx-radius-*`, `--nx-shadow-*` e `--nx-text-*` de
  tabelas fixas em `rem`/`px`.
- **O que é descartado** (sem erro, sem declaração): nó com id fora do padrão; token
  desconhecido; hex que não casa `^#[0-9a-f]{6}$` (inclusive 3 ou 8 dígitos); imagem sem `src`
  resolvido ou com `src` fora do padrão; opacidade fora do conjunto; `mobileOrder` que não é
  permutação válida; propriedade sem entrada na tabela; qualquer chave extra. Nenhum valor
  vindo do documento é copiado como texto para a saída: só ids validados, hex validados, hashes
  validados e textos das tabelas.
- **Limites**: folha de nós ≤ 128 KiB; folha do tema ≤ 4 KiB. A saída é determinística (mesma
  entrada, mesmos bytes), o que permite o hash no nome.
- **Nome servido**: `/site-css/<escopo>-<id da versão>-<hash>.css`, `hash` = 16 primeiros hex
  do SHA-256 da saída (api.md).

## Regras de exibição (site público, FR-047)

1. O `renderDoc` percorre só os tipos do registro fechado. Um tipo desconhecido, props que não
   são objeto ou `children` que não é lista fazem o nó ser ignorado, sem erro na página.
2. **Nunca** se usa `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
   a prop `style`, `setAttribute("style")` nem `eval` no **nosso código**. O teste estático
   (`no-inline-style.test.ts`) olha os módulos-fonte, não o texto dos chunks: varre o AST dos
   arquivos de `src/site/**`, `src/public/**` e `src/admin/modules/site/editor/**` e, no build,
   os `moduleIds` do grafo do Rollup que vêm dessas pastas (fora de `node_modules`). O texto dos
   chunks não serve, porque bibliotecas legítimas contêm essas palavras: o `react-dom` traz o
   suporte a `dangerouslySetInnerHTML` (que nosso código não usa) e o `prosemirror-view` faz
   `innerHTML` ao colar HTML, num documento destacado (`createHTMLDocument`), só para o parser
   do esquema; o resultado nunca entra no DOM como HTML, e isso não tem efeito sobre a CSP.
   Essas duas são as exceções conhecidas de terceiros, registradas no teste; uma biblioteca
   nova com o mesmo padrão exige revisão.
3. Cada nó recebe só a classe `nx-n-<id>` (id validado) além das classes fixas do próprio
   componente; o documento é envolvido por `nx-s-<escopo>`. Nenhuma classe vem de dados.
4. Os textos entram como texto React (escapados).
5. As URLs de imagem vêm só do servidor e precisam casar o padrão de `/media/site/`.
6. Os títulos dos blocos começam em `h2` (a página tem o `h1` com o título).
7. O servidor já entrega o documento validado e a folha gerada. O renderizador repete só as
   checagens baratas (tipo conhecido, `href` montado, `src` no padrão).

## Versões de formato e migrações (FR-013)

- Cada tipo tem `version` (inteiro ≥ 1) no registro do `shared`. O documento grava a versão de
  cada tipo usado em `types`. O tema e o menu têm `v` próprio.
- `packages/shared/src/site/migrations.ts` exporta, por tipo, uma lista
  `{ from: n, to: n+1, up(node) → node }` de **funções puras e determinísticas**. Uma migração
  pode mudar `props`, `style` e `responsive` do nó, nunca a posição dele na árvore.
- **Ao ler** (painel, público, seções salvas e modelos), o servidor aplica as migrações em
  sequência até a versão atual e valida o resultado com o esquema atual.
- **Ao gravar**, o editor sempre envia o formato atual.
- As versões publicadas guardadas nunca são reescritas.
- Cada migração tem teste com um documento real da versão anterior, em
  `packages/shared/src/site/fixtures/`.
- Um documento com versão de tipo **maior** que a conhecida (backup de uma instalação mais nova)
  é tratado como inválido: os nós desse tipo são omitidos na exibição, e a edição é recusada com
  mensagem.
- O gerador de CSS tem a constante `GENERATOR_VERSION`; mudar a saída exige incrementá-la (entra
  na chave do cache do servidor e muda o hash dos nomes).

## Registrar blocos de fases futuras (FR-014)

Para acrescentar um bloco (ex.: "Notícias" na 003), o módulo dono:

1. Cria o esquema e a versão em `packages/shared/src/site/nodes/<tipo>.ts` e o inclui em
   `nodeRegistry`, com `allowedIn` (raiz de página, de cabeçalho, de rodapé, dentro de
   contêiner), `textBearing(node)` (predicado: o nó exibe texto visível; usado pelo contraste) e
   os campos obrigatórios ao publicar.
2. Cria o componente público em `apps/web/src/site/blocks/<Tipo>.tsx` (puro, sem imports do
   painel, só variantes de contêiner), carregado sob demanda se buscar dados, e o inclui em
   `siteBlocks`.
3. Cria a definição de campos do editor em
   `apps/web/src/admin/modules/site/editor/blocks/<tipo>.tsx` (rótulo, ícone, campos, valores
   iniciais) e a inclui em `editorBlocks`.
4. Se o bloco depende de dados de outro módulo, a validação usa `ctx.service(<módulo>)` por um
   validador registrado no `site` (`registerBlockValidator(type, fn)`). O `site` não conhece o
   módulo.

O teste `blocks-registry.test.ts` falha se os três registros tiverem conjuntos de tipos
diferentes. O editor, o renderizador, o gerador de CSS e a validação recursiva não mudam.
