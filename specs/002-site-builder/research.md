# Research: Construtor Visual e Site Público

Pesquisa de 2026-12-04, revisada no mesmo dia depois das decisões D1 a D3 do responsável. Cada
item segue o formato Decisão / Justificativa / Alternativas.

**Decisões do responsável (2026-12-04)** que orientam esta revisão:

- **D1**: o construtor é um **editor próprio** sobre `@dnd-kit/react`, com versões exatas e um
  adaptador fino. O Puck sai por completo (dependências, plano e código). A CSP continua estrita
  em todo lugar, **sem nenhuma exceção**: o `StyleInjector` do dnd-kit recebe o nonce do servidor
  pela opção nativa; não há carimbador de nonce nem `'unsafe-inline'`.
- **D2**: cores do tema mais cor livre `#RRGGBB`, com verificação de contraste **bloqueante**
  (4,5:1 para texto normal, 3:1 para texto grande) no servidor e na interface.
- **D3**: a camada de liberdade entra na 002 em duas etapas. Etapa 1: canvas, árvore de
  estrutura com comandos de teclado, painel de propriedades, estilos por tokens, opções por
  tamanho de tela e prévia em três larguras. Etapa 2: tema global com rascunho, publicação e
  histórico, seções salvas e modelos de página.
- **Renderização pública**: renderizador próprio, sem nenhum `style=""` e sem `<style>` inline.
  O servidor valida os valores de estilo (valor desconhecido é **descartado**) e gera classes
  `.nx-…` e variáveis CSS do tema em folhas versionadas servidas por `'self'`, com cache. O
  gerador tem teste de fuzz. `url()` só aponta para mídia própria. Ninguém escreve CSS, HTML ou
  JS livre.

**Experimentos**: rodaram em pastas de rascunho, fora do repositório. Os protótipos do
construtor (cinco abordagens, resumo em R2) usaram **React 19.3.1 e Vite 8.4.1, as mesmas
versões do repositório**, `@dnd-kit/*` 0.5.3, Playwright com o Chromium do repositório, axe-core
4.14.1 e Node 26.14, sempre com a CSP real do Nexhub (`style-src 'self' 'nonce-…'`, sem
`'unsafe-inline'`). Os experimentos de imagens, texto, dados e diretório (R6, R11, R17) são os
da primeira rodada e continuam válidos. Os riscos iniciais estão em
[research-notes.md](research-notes.md), escrito quando o Puck ainda era a escolha; o que ali
trata do Puck está superado por este documento.

**Medição oficial**: a primeira tarefa de implementação do editor repete no repositório as
medições de bundle (R4) e de CSP (R3). O `bundle.test.ts` e o e2e `editor-csp` passam a ser a
medição oficial. Se os números divergirem de forma relevante, este documento é atualizado antes
de seguir.

As pendências P6 a P15 foram aprovadas em 2026-12-04 (P14 com alteração). P1 a P5 foram
substituídas pela D1. As pendências novas, P16 a P20, estão no fim do documento (todas aprovadas em 2026-12-04, com a recomendação; P20 = opção (a), bloquear com aviso).

## R1. Divisão em módulos

- **Decisão**: dois módulos de servidor novos, registrados em `productModules()` depois de
  `backup`:
  - **`site`** cuida de páginas, versões, revisão, menu, cabeçalho, rodapé, **tema**, **seções
    salvas**, **modelos de página**, **sessões de edição**, imagens e as **folhas de estilo
    geradas** (R4).
  - **`directory`** cuida de categorias, departamentos, sistemas, visibilidade dos campos e CSV.
  - O bloco Diretório guarda só a sua configuração (o que exibir e quais categorias). Os dados
    vêm de `GET /public/directory`, que é do módulo `directory`.
  - Os dois módulos fornecem `areaUsage`: as páginas e os departamentos podem apontar para uma
    área.
  - As interfaces `SiteService` e `DirectoryService` ficam em
    `apps/server/src/modules/service-contracts.ts`. O `SiteService` expõe
    `registerBlockValidator(type, fn)`. No `onBoot`, o `directory` registra ali o validador das
    categorias do bloco Diretório. Assim o `site` não depende do `directory`, e os blocos das
    fases futuras seguem o mesmo caminho (FR-014).
  - Só as partes genéricas de CSV vão para `apps/server/src/core/http/csv.ts`, porque um módulo
    não importa outro: `csvField` (saído de `modules/audit/routes.ts`), um `csvRow(fields:
    string[])` e o leitor RFC 4180. O `csvLine(AuditEventDto)`, que conhece a auditoria
    (`OUTCOME_LABEL`), continua em `modules/audit` e passa a usar o `csvRow`. O núcleo não ganha
    lógica de nenhum módulo (Constituição III).
  - O `SessionService` do módulo `auth` ganha `registerPublicLoginDemand(fn: () => boolean)` e
    `publicLoginAvailable()`. No `onBoot`, o `site` registra "existe página publicada somente com
    login", e o `directory` registra "algum campo tem visibilidade `login`". O `auth` não conhece
    nenhum dos dois: a dependência vai do produto para a 001, nunca ao contrário (R15).
  - O formato do documento, o esquema de estilos, o gerador de CSS e o cálculo de contraste são
    **funções puras** em `packages/shared/src/site/`. O servidor e o editor usam o mesmo código,
    então a prévia do editor e a folha servida ao público saem idênticas por construção.
- **Justificativa**: o ciclo de vida é diferente. O diretório não tem rascunho nem publicação
  (US4-1), e tem CSV e visibilidade próprios. Tema, seções e modelos compartilham o formato de
  documento e as permissões do site, por isso ficam no `site`. A Constituição III pede módulos
  verticais e já cita `site`. As fases 003 a 005 vão consumir o diretório.
- **Alternativas**: um módulo `site` único com o diretório (fica grande e mistura recursos da
  matriz); um módulo `theme` à parte (teria de ler documentos do `site` para checar contraste, o
  que cruza a fronteira de módulo); um módulo `images` já agora (a fase 005 cria `media`).

## R2. Motor do construtor: editor próprio sobre `@dnd-kit` (D1)

- **Decisão**: o construtor é um editor React **nosso**. Da biblioteca vem só o motor de
  arrastar e soltar (sensores de ponteiro e teclado, detecção de colisão, ordenação, anúncios
  acessíveis). Árvore de nós, comandos, histórico, painéis, campos, prévia e salvamento são
  código do projeto (arquitetura em R22).
  - **Dependências novas, todas MIT, com versão exata** (sem `^`), só em `apps/web` e só no
    chunk do construtor (carregado sob demanda no painel):

    | Pacote | Versão | Uso | Observação |
    |---|---|---|---|
    | `@dnd-kit/react` | 0.5.3 | `DragDropProvider`, `useDraggable`, `useDroppable`, `useSortable` | direta |
    | `@dnd-kit/dom` | 0.5.3 | `PointerSensor`, `KeyboardSensor`, plugins `StyleInjector` (nonce) e `Accessibility` (textos pt-BR) | direta |
    | `@dnd-kit/collision` | 0.5.3 | detectores para o detector próprio de colisão (R22) | direta |
    | `@dnd-kit/abstract`, `@dnd-kit/geometry`, `@dnd-kit/state` | 0.5.3 | núcleo interno das anteriores | transitivas, fixadas por `overrides` |

    Transitivas de fora do dnd-kit: `@preact/signals-core` 1.14.5 (MIT) e `tslib` 2.9.1 (0BSD).
    Não há binário nativo (`check:native` continua limpo). O `@dnd-kit/helpers` **não** é usado:
    as operações de árvore são nossas (`packages/shared/src/site/tree.ts`), porque o `move()` da
    biblioteca trabalha com listas planas por grupo e não conhece profundidade nem regras de
    aninhamento.
  - Um `overrides` na raiz fixa os seis pacotes `@dnd-kit/*` em 0.5.3. Como as dependências
    internas declaram `^0.5.3`, sem isso uma instalação limpa poderia misturar versões.
    `npm ci` com lockfile no CI e `npm audit` limpo continuam como gate.
  - **Adaptador**: todo uso do dnd-kit fica em `apps/web/src/admin/modules/site/editor/dnd/`
    (cerca de 200 a 300 linhas). O resto do editor fala com o adaptador por uma interface nossa
    (`useNodeDrag`, `useSlotDrop`, `usePaletteDrag`, `DndRoot`). O Biome
    (`noRestrictedImports`) proíbe importar `@dnd-kit/*` fora dessa pasta. Atualizar o dnd-kit é
    uma tarefa deliberada, com os e2e de CSP e de teclado como contrato.
- **Justificativa (medida em protótipos, com a CSP real)**:

  | Abordagem | Liberdade | CSP no editor | CSP no site | Teclado / axe no editor | Esforço do construtor | Risco |
  |---|---|---|---|---|---|---|
  | **Editor próprio + `@dnd-kit`** (escolhida) | sem teto: o formato é nosso | **0 violações** com `StyleInjector.configure({ nonce })`; 3 a 5 sem o nonce | **0**, 0 `style=""`, 69,5 KB gzip | arrasto por teclado funcionando, anúncios em pt-BR; axe **0** | 37–57 pd | médio: biblioteca 0.x e código nosso para manter |
  | Puck 0.24.2 + carimbador de nonce | boa, limitada a campos e slots | 0 com o carimbador, 55 sem ele | 0, 60,1 KB | Enter e Espaço na gaveta não inserem; axe com `select-name` e `aria-prohibited-attr` | ≈ 31–48 pd para liberdade equivalente | alto: carimbador e troca de textos dependem de internos de dois pacotes 0.x; CLI fixada num canary |
  | Puck + `'unsafe-inline'` só no `editor.html` | igual à anterior | 0, mas **afrouxa a CSP** do painel | 0, 61,2 KB | igual à anterior; axe com 3 tipos de erro | igual | médio; exige exceção constitucional |
  | Craft.js 0.2.12 | muito alta, interface toda nossa | 0 | 0, 69,6 KB | **nenhum suporte a teclado** (0 elementos focáveis no canvas) | ≈ Puck +17–25 pd | muito alto: sem lançamento há 22 meses |
  | GrapesJS 0.23.9 | alta, mas por HTML e CSS livres (proibidos) | **343 violações**, sem opção de nonce | 0 (com renderizador nosso) | 0 de 11 controles focáveis | ≈ Puck +15–22 pd | alto; modelo baseado em HTML |

  Dois avaliadores independentes deram o primeiro lugar ao editor próprio (83,75 e 76 pontos), à
  frente do Puck com carimbador (72 e 68,5). O Puck usa o **mesmo** `@dnd-kit`, fixado na 0.4.0
  e fora do nosso controle; ele não resolvia melhor a CSP, só escondia o problema atrás do
  carimbador. Com o editor próprio, o risco do 0.x fica num adaptador pequeno e nosso. A
  superfície de dependências cai de cerca de 141 pacotes (Puck, TipTap, `happy-dom`,
  `@puckeditor/cli` em canary, `zustand`…) para 8 (seis `@dnd-kit/*`, `@preact/signals-core` e
  `tslib`), mais os do texto (R6).
- **Alternativas consideradas** (registro; nenhuma volta sem nova decisão do responsável):
  - **Puck com carimbador de nonce**: mais barato no curto prazo, mas frágil (monkey-patch de
    `createElement` e `cloneNode`, plugin de build que troca textos do dnd-kit, CLI em canary),
    sem teclado no canvas e com teto de liberdade imposto pelo modelo do Puck.
  - **Puck com `'unsafe-inline'` em `style-src` num `editor.html`**: exige exceção registrada na
    constituição de segurança. Pela CSP3, um nonce na diretiva anula o `'unsafe-inline'`, então
    o documento do editor teria de abrir mão do nonce.
  - **Craft.js**: tecnicamente limpo sob a CSP, mas abandonado (issue #747 sem resposta, issue
    de React 19 aberta); exigiria fork interno, e a interface teria de ser toda feita, sem
    teclado.
  - **GrapesJS**: não roda com a CSP estrita e não tem opção de nonce; o modelo é HTML, o texto
    rico aceita HTML colado e nenhum controle do painel recebe foco.
  - `@dnd-kit/core` 6.3.1 (API clássica): parado desde 12/2024; a série nova (`@dnd-kit/react`)
    é a mantida e tem o `StyleInjector` com nonce.
  - Arrastar e soltar nativo do HTML5 (sem dependência): sem teclado, sem anúncios e com
    comportamento diferente entre navegadores; refazer isso custaria mais que o adaptador.

## R3. CSP estrita sem exceção, no editor e no site (D1)

- **Decisão**: a CSP global **não muda** e não ganha exceção por rota. Em particular, continua
  `style-src 'self' 'nonce-<aleatório por resposta>'`, sem `'unsafe-inline'`.
  - **dnd-kit**: o adaptador registra os plugins assim:
    `plugins={(defaults) => [...defaults, StyleInjector.configure({ nonce: cspNonce() }),
    Accessibility.configure({ announcements, screenReaderInstructions })]}`. O `cspNonce()` é o
    de `apps/web/src/csp.ts`, que já lê o nonce desta resposta para a Radix. As regras que o
    `StyleInjector` injeta são três (`user-select`, posicionamento de `[data-dnd-dragging]` e
    `cursor`). O resto do feedback de arrasto usa `element.style.setProperty`, que é CSSOM e a
    CSP não bloqueia. O dnd-kit não usa `setAttribute("style")`.
  - **Canvas do editor**: os blocos aparecem no canvas com as **mesmas classes** do site
    público. O CSS dos nós do rascunho é gerado no navegador pelo **mesmo gerador puro** do
    servidor (`packages/shared/src/site/style/generate.ts`, R4) e colocado num único
    `<style nonce>` gerenciado pelo editor (`canvas/CanvasStyles.tsx`). Um `<style>` criado por
    script com o nonce desta resposta é aceito pela CSP; é o mesmo mecanismo da Radix e do
    `StyleInjector`. O CSS do tema do rascunho entra no mesmo elemento.
  - **Sem iframe**: o canvas é parte do documento do painel. Isso evita o espelhamento de
    estilos (a causa das violações do Puck) e combina com `frame-ancestors 'none'`. O
    isolamento é por escopo de classe: o canvas é um `.nx-site` como o site público, e a prévia
    responsiva usa consultas de contêiner (R22), não a largura da janela.
  - **Nosso código não usa `style`**: nenhum componente de `src/site/**` nem do editor usa a
    prop `style`, `setAttribute("style")`, `innerHTML` ou `dangerouslySetInnerHTML`. Um teste
    estático falha se algum aparecer. Ele olha os **módulos-fonte**: o AST dos arquivos de
    `src/site/**`, `src/public/**` e `src/admin/modules/site/editor/**` e, no build, os
    `moduleIds` do grafo do Rollup que vêm dessas pastas (fora de `node_modules`). Procurar o
    texto nos chunks não funciona: o `react-dom` contém `innerHTML` (suporte a
    `dangerouslySetInnerHTML`) em todos os bundles, e o `prosemirror-view` 1.44.1 faz
    `elt.innerHTML = …` ao colar HTML, num documento destacado criado com `createHTMLDocument`,
    só para o parser do esquema (conferido no código-fonte; não injeta nada no DOM do painel e não
    é afetado pela CSP). Essas duas são as exceções de terceiros registradas no teste
    ([contracts/blocks.md](contracts/blocks.md), "Regras de exibição"). O único CSS dinâmico do
    painel é o `<style nonce>` do canvas.
  - **Texto formatado**: o ProseMirror (R6) não injeta `<style>`; o CSS dele é um arquivo
    importado pelo build (servido por `'self'`) e os ajustes que ele faz em execução usam
    `element.style` (CSSOM), conferido no código-fonte de `prosemirror-view` 1.44.1.
  - **Site público**: zero `style=""` e zero `<style>`. As folhas geradas são servidas por
    `'self'` (R4) e ligadas por `<link rel="stylesheet">`, o que `style-src 'self'` já aceita
    sem nonce.
- **Justificativa (medida no protótipo `alt-proprio`)**:
  - editor com `StyleInjector.configure({ nonce })`: carga, arrasto com mouse e arrasto com
    teclado com **0 violações**;
  - editor sem o nonce: 3 violações (`style-src-elem`) no arrasto com mouse e 5 no total; o
    arrasto funciona, mas perde o feedback visual. Isso confirma que o nonce é necessário e
    suficiente;
  - site público: 0 violações e 0 elementos com `[style]`.
- **Teste de regressão** (`apps/server/test/e2e/editor-csp.spec.ts`, Playwright contra o
  **servidor real**, porque o `vite dev` não aplica CSP), no Chromium e no Firefox (o projeto
  `firefox` do Playwright roda só `editor-csp`, `editor-keyboard` e `editor-dnd`; ver R21):
  - roteiro normal: carregar o editor, arrastar um bloco novo da paleta, arrastar entre colunas
    (inclusive para uma coluna **vazia**), arrastar pelo teclado, editar campos, aplicar cor
    livre, editar texto com negrito e link, editar a tabela, trocar a largura da prévia,
    desfazer, salvar, pré-visualizar e publicar;
  - o teste falha com qualquer evento `securitypolicyviolation` ou mensagem "Content Security
    Policy" no console, exceto nos casos negativos que ele mesmo provoca: `<style>` por
    `innerHTML` e `setAttribute("style")` continuam bloqueados no painel e no site;
  - confere que o cabeçalho CSP de todas as respostas HTML não contém `'unsafe-inline'`;
  - no site público, confere 0 elementos `[style]` e 0 `<style>` no DOM depois de navegar por
    a página de referência "todos os blocos".
- **Alternativas**: carimbador de nonce (desnecessário: a opção nativa existe); `'unsafe-inline'`
  por rota (afrouxa a política); canvas em iframe (`frame-ancestors 'none'` e espelhamento de
  estilos); `adoptedStyleSheets` com `CSSStyleSheet.replaceSync` (o tratamento pela CSP varia
  entre navegadores; o `<style nonce>` tem comportamento definido e já é usado no projeto).

## R4. Renderizador público, folhas de estilo geradas e divisão do bundle

- **Decisão**:
  - **Renderizador próprio** em `apps/web/src/site/render/`: `renderDoc(doc, ctx)` percorre a
    árvore de nós (R5) com um registro fechado `type → componente`. Tipo desconhecido, props que
    não são objeto ou filhos que não são lista fazem o nó ser ignorado, sem quebrar a página. O
    mesmo `renderDoc` aceita um gancho `wrapNode`/`renderSlot` que o editor usa para pôr a moldura
    de seleção e as zonas de soltura; o site passa a identidade.
  - **Classes, nunca estilo**: cada nó recebe a classe `nx-n-<id>` (o id segue
    `^[a-z0-9]{8,16}$`, então não colide com classes do Tailwind) e cada documento é envolvido por
    `nx-s-<escopo>` (`page`, `header`, `footer`). O conteúdo nunca escolhe classes livres.
  - **Folhas geradas no servidor** pelo gerador puro de `packages/shared/src/site/style/`:
    - **folha de nós** de um documento publicado: uma regra por nó com estilo, no formato
      `.nx-s-page .nx-n-ab12cd34{padding-block:var(--nx-space-4);background-color:#12ab34}`, mais
      blocos `@container nx (max-width: …)` para as opções por tamanho de tela (R23);
    - **folha do tema** publicado: `.nx-site{--nx-c-primary:#3a3fb8;…}` com as variáveis de cor,
      as cores "sobre" e os véus derivados (`--nx-veil-<token>-<60|75|90>`), a fonte, a escala de
      cantos, de sombras, de espaçamento e de tamanho de texto (R26). A folha do tema (com a
      semente) já é gerada e servida na **etapa 1**, porque as folhas de nós e o casco usam as
      variáveis dela; a etapa 2 traz só a edição, a publicação e o histórico do tema;
    - a **folha de nós não depende do tema**: o gerador não recebe o tema e emite todo token
      como `var(--nx-…)`; só `{ hex }` vira cor literal. Inclusive o véu de imagem de fundo com
      cor do tema usa `var(--nx-veil-<token>-<opacidade>)`. Por isso a folha de uma versão
      publicada continua certa depois de uma nova publicação do tema.
  - **Valores desconhecidos são descartados, nunca escapados**: o gerador só emite pares
    propriedade/valor de **tabelas fechadas** (token → texto CSS fixo), cor que casa
    `^#[0-9a-f]{6}$` e `url("/media/site/<sha256>.<ext>")` montado a partir de uma imagem que
    existe em `site_images`, com o nome conferido por
    `^[0-9a-f]{64}\.(png|jpg|webp)$`. Qualquer outra coisa não gera declaração. Um id de nó fora
    do padrão não gera regra. Nada vindo do documento é interpolado como texto livre.
  - **Endereço versionado e com conteúdo no nome**:
    `/site-css/<escopo>-<id da versão>-<hash>.css`, com `escopo` ∈ `page`, `header`, `footer`,
    `theme` e `hash` = 16 primeiros hex do SHA-256 do CSS gerado. A resposta pública da página e a
    de `/public/chrome` trazem os endereços (`styles`). O casco cria o `<link>` e só troca o
    conteúdo da página quando a folha nova carregou (até 1,5 s; depois disso mostra assim mesmo).
  - **Sem estado no servidor**: a folha é recalculada a partir da versão publicada (imutável) a
    cada pedido. Um cache LRU em memória de até 256 folhas é chaveado pelo **hash do conteúdo de
    entrada** (documento + versão do gerador; o tema não entra, porque a folha de nós não depende
    dele), por isso continua correto depois de uma restauração de backup e de uma publicação do
    tema. A folha do tema é chaveada pelo `ThemeDoc` da versão + versão do gerador. Se o hash do nome não bate com o recalculado (versão do gerador mudou),
    a resposta é `404` e o casco busca os endereços de novo.
  - **Entrega**: a rota fica fora de `/api` para ter cache longo. Ela é montada pela extensão
    genérica `publicFiles` do contrato de módulo, que ganha a variante **gerada**
    (`produce(name, session)`), além da variante em disco das imagens (R12). Acesso igual ao das
    imagens: tema, cabeçalho e rodapé são públicos; a folha de uma página segue a página (pública
    → `Cache-Control: public, max-age=31536000, immutable`; "somente com login" → exige sessão e
    sai com `no-store` e `Vary: Cookie`; despublicada ou excluída → `404`).
  - **Tamanho**: no protótipo, 300 blocos estilizados geraram 1,8 KB e a compilação levou
    0,29 ms. Limite duro: 128 KiB por folha de nós (cabe com folga nos 200 nós da FR-012) e
    4 KiB para o tema; acima disso o gerador para e registra erro (não acontece com documentos
    válidos).
  - **Fuzz**: `generate.fuzz.test.ts` gera, com semente fixa, 20.000 documentos aleatórios e
    hostis (valores com `;`, `}`, `{`, `@import`, `url(`, `expression(`, `\`, `/*`, `<`,
    `javascript:`, `__proto__`, ids inválidos, hex com 3 ou 8 dígitos, imagem de outro domínio)
    e confere que **toda** a saída casa a gramática fechada do contrato
    ([contracts/blocks.md](contracts/blocks.md)). Sem dependência nova: o gerador aleatório é
    próprio.
  - **Divisão do bundle**: o site público não importa nada do editor. O construtor é um
    `lazy()` próprio dentro do chunk do painel. Pastas neutras, usadas pelo editor e pelo site:
    `src/site/blocks/`, `src/site/chrome/` (cabeçalho, menu e rodapé) e `src/site/render/`. Elas
    não podem importar `@dnd-kit/*`, `prosemirror-*`, `src/admin/**`, `radix-ui` nem
    `lucide-react` (Biome e teste). O gerador de CSS fica no `shared` e entra só no chunk do
    editor; o site público usa as folhas servidas.
- **Justificativa (medida)**: público com renderizador próprio = **69,5 KB** gzip no protótipo
  (React 68,8 + renderizador 0,17 + CSS 0,59), com 0 ocorrências de dnd-kit; editor = +39,7 KB
  gzip com dnd-kit e o editor do protótipo. O ProseMirror soma cerca de 66 KB gzip (medido com
  esbuild, minificado) só no chunk do construtor. O casco atual do Nexhub tem cerca de 78 KB
  gzip (JS mais CSS), ou 126 KB com a fonte Inter. A meta da SC-005 é 500 KiB na primeira visita.
- **Verificação do bundle** (`apps/web/test/bundle.test.ts`):
  - (a) `publicReachable(bundle)` calcula o fecho de `imports` mais os `dynamicImports` que não
    levam a chunks com `/src/admin/`. Nenhum módulo do fecho pode casar
    `node_modules/(@dnd-kit|prosemirror-|orderedmap|rope-sequence|w3c-keyname|@preact/signals-core|@radix-ui|radix-ui|lucide-react|zod)`
    nem vir de `src/admin/` ou de
    `packages/shared/src/(site/(style/(generate|contrast)|migrations|tree|richtext-convert|nodes/|doc|richtext\.ts)|schemas/|i18n/pt-BR)`
    (o que é só do servidor e do editor, inclusive tudo o que importa Zod). O casco público só
    pode usar do `shared` módulos puros e sem Zod: `site/link-check.ts` (montagem e conferência
    do `href`, R8), `site/slug.ts` e `i18n/site-messages.ts` (mensagens de sistema do site);
  - (b) **orçamento público**: JS mais CSS gzip do casco ≤ **150 KB**, **sem** os arquivos de
    fonte (o casco atual tem ≈ 78 KB nessa conta; a folga é de ≈ 72 KB). As fontes (`woff2`,
    já comprimidas) têm orçamento próprio de ≤ 60 KB (Inter hoje ≈ 48 KB);
  - (b2) **primeira visita** (SC-005), medida no e2e `site.spec.ts` e não só à mão: soma dos
    bytes transferidos ao abrir `#/` com cache limpo (HTML, JS, CSS, fontes, JSON de
    `/public/chrome`, `/public/site` e da página inicial, e as folhas `/site-css/*`), sem as
    imagens de conteúdo, ≤ **500 KiB**;
  - (c) **orçamento do construtor**: os chunks do construtor somados ≤ **250 KB** gzip
    (estimativa: dnd-kit e editor ≈ 40 + ProseMirror ≈ 66 + código do editor ≈ 60–80).
- **Alternativas**: classes utilitárias fixas para tudo (não cobrem a cor livre da D2); estilo
  inline (proibido pela decisão e pela CSP); CSS gerado gravado em tabela na publicação (duplica
  dados e complica a restauração, sem ganho, porque gerar custa menos de 1 ms); uma folha única
  por página que inclua cabeçalho, rodapé e tema (a chave de cache viraria a combinação das
  quatro versões).

## R5. Formato do documento: árvore de nós própria, versões e limites (FR-011 a FR-014)

- **Decisão**:
  - Todo conteúdo montado no construtor (página, cabeçalho, rodapé, seção salva e modelo) é um
    **documento nosso**: `{ format: 1, scope, types: { "<tipo>": <versão> }, nodes: Node[] }`.
    Cada nó é `{ id, type, props, style?, responsive?, children? }`. O formato completo está em
    [contracts/blocks.md](contracts/blocks.md).
  - **Árvore aninhada**, não mapa plano: `children` dentro do próprio nó. Assim não existem
    ciclos, órfãos nem nós compartilhados por construção, e a validação é um esquema Zod
    recursivo. O editor monta em memória um índice `id → { pai, posição, profundidade }`.
  - **Contêineres**: `Section` (filhos são exatamente as `Column` do layout), `Column` e `Grid`.
    Os demais tipos são folhas.
  - O menu tem formato próprio, versionado (`{ v: 1, items }`). O tema também (`{ v: 1, … }`,
    R26).
  - Cada tipo tem um número de versão de formato. As **migrações são funções puras** em
    `packages/shared/src/site/migrations.ts`, aplicadas **pelo servidor ao ler**, para o painel
    e para o site público. O bundle público não leva código de migração (o `bundle.test.ts`
    proíbe `migrations.ts` no fecho público, R4). O conteúdo convertido
    só é gravado no próximo salvamento. Versões publicadas guardadas nunca são reescritas.
  - **Duas validações**:
    - **de gravação do rascunho** (manual ou automática): estrutura, tipos, lista fechada,
      lugares permitidos, links, valores de estilo, contraste (R24) e limites. Campos
      obrigatórios **vazios** são aceitos e viram aviso `incomplete`, para o salvamento
      automático (R25) nunca perder trabalho por um campo ainda não preenchido;
    - **de publicação**: a anterior mais completude (textos obrigatórios, imagem existente,
      texto alternativo ou "decorativa"). Falha dá `400 validation/content_invalid` com o
      caminho do nó.
  - **Ao servir** (FR-047): o servidor valida de novo. Nó inválido é retirado; valor de estilo
    inválido é descartado e o nó continua sem aquele estilo. O servidor registra um aviso no log
    só com o tipo do documento (`page`, `header`, `footer`, `section`, `template`), o id da
    versão ou do documento, o caminho do nó e o código do motivo; nunca o valor recusado, o
    conteúdo do documento nem dados pessoais (Constituição V). A mesma regra vale para a folha
    gerada com valor descartado (R4) e para o login do site, que não registra nomes de usuário
    nem senhas fora do evento de auditoria da 001.
  - **Limites** (FR-012): até 200 nós (contagem recursiva; `Column` não conta, porque é parte da
    `Section`); até 4 níveis (o nível de um nó é 1 mais o número de `Section` e `Grid` acima
    dele); até 1 MiB (`Buffer.byteLength` do JSON). A rota de gravação usa a opção genérica de
    núcleo `bodyLimitBytes` (1,25 MiB).
  - **Novos blocos (FR-014)**: um tipo é registrado em três lugares: esquema e versão em
    `packages/shared/src/site/nodes/`; componente em `apps/web/src/site/blocks/`; campos do
    editor em `apps/web/src/admin/modules/site/editor/blocks/`. Um teste confere que os três
    registros têm o mesmo conjunto de tipos. Editor, renderizador e validação não mudam.
- **Justificativa**: o formato é 100% nosso, independente de qualquer biblioteca 0.x. Uma versão
  por tipo basta, porque a migração converte o documento inteiro. Migrar ao ler cobre backups
  antigos restaurados. A validação em dois níveis concilia o salvamento automático com "nada
  incompleto vai ao público".
- **Alternativas**: mapa plano `id → nó` (formato do Craft; exige checar ciclos, órfãos e
  alcance); campo `_v` em cada nó (polui o nó; a versão por tipo basta); migrar no boot (não
  alcança restaurações posteriores e reescreveria versões imutáveis); validação única com
  obrigatórios (o salvamento automático falharia a cada bloco recém-inserido).

## R6. Texto formatado sem HTML (FR-008)

- **Decisão**: o bloco Texto grava uma **AST JSON própria e mínima**, versionada (`v: 1`),
  validada por Zod em `packages/shared/src/site/richtext.ts` (formato em
  [contracts/blocks.md](contracts/blocks.md)).
  - **Elementos**: parágrafo, título de nível 2 a 4 e listas com e sem numeração.
  - **Marcas**: negrito, itálico e link (R8).
  - **Fora da v1** (P6 aprovada): listas aninhadas, sublinhado, tachado, citação, código,
    alinhamento por trecho, tabelas e imagens. O alinhamento do bloco inteiro é um estilo do nó
    (R23).
  - O site monta a árvore com `createElement`, **nunca** com `dangerouslySetInnerHTML`.
  - **Edição — reavaliada com a saída do Puck**: o TipTap vinha de graça com o Puck; sem ele, a
    escolha passa a ser o **ProseMirror direto**, sem a camada do TipTap:
    `prosemirror-model` 1.25.13, `prosemirror-state` 1.4.4, `prosemirror-view` 1.44.1,
    `prosemirror-transform` 1.12.8, `prosemirror-commands` 1.7.2, `prosemirror-keymap` 1.2.3,
    `prosemirror-history` 1.5.3 e `prosemirror-schema-list` 1.6.1, todos MIT e com versão exata
    (transitivas: `orderedmap` 2.1.1, `rope-sequence` 1.3.4 e `w3c-keyname` 2.2.8, MIT). Só
    no chunk do construtor, dentro de `editor/richtext/`, a única pasta que pode importá-los
    (Biome).
    - o **esquema do ProseMirror espelha a AST** (doc, paragraph, heading 2–4, bullet_list,
      ordered_list, list_item sem aninhamento, text, hard_break; marcas strong, em e link com o
      `Link` tipado como atributo). Colar de outros programas passa pelo `DOMParser` desse
      esquema, que descarta tudo o que não existe nele; o servidor revalida;
    - as conversões `pmToAst` e `astToPm` são puras e ficam em
      `packages/shared/src/site/richtext-convert.ts`, sobre JSON (sem importar o ProseMirror),
      com testes de ida e volta e de propriedade;
    - barra de ferramentas própria (`aria-pressed`, rótulos em pt-BR, Ctrl+B e Ctrl+I),
      diálogo de link próprio (o mesmo `LinkField` dos outros blocos), `role="textbox"`,
      `aria-multiline="true"` e rótulo associado;
    - o histórico do ProseMirror cuida do desfazer **dentro** do campo; ao sair do campo, a
      alteração vira um passo do histórico do editor (R22).
- **Justificativa (medida)**:
  - a AST elimina HTML gravado: a exigência constitucional de "HTML sanitizado" é atendida por
    construção, porque o servidor valida a AST e o cliente nunca interpreta marcação;
  - o renderizador da AST custa +0,35 KB no bundle público;
  - o ProseMirror mínimo mede cerca de **66 KB gzip** (esbuild, minificado), só no painel;
  - `prosemirror-view` não cria `<style>`; os ajustes em execução usam `element.style` (CSSOM),
    que a CSP não bloqueia. Na rodada anterior, o TipTap (que é ProseMirror por baixo, com
    `injectCSS: false`) digitou e aplicou negrito sob a CSP real com 0 violações. O e2e
    `editor-csp` repete a medição com o ProseMirror direto como primeira tarefa;
  - são 8 pacotes de um mantenedor, estáveis na série 1.x há anos, contra cerca de 13 do TipTap
    (que embute os mesmos `prosemirror-*` em `@tiptap/pm`).
- **Alternativas**:
  - **editor próprio sobre `contenteditable`**: sem dependência, mas seleção, IME, colar,
    desfazer e leitores de tela são caros e frágeis de acertar; rejeitado;
  - **edição estruturada sem WYSIWYG** (cada parágrafo num `textarea`, marcas por sintaxe tipo
    Markdown): leve, mas fere a SC-001 (pessoa da comunicação sem treinamento) e é ambígua de
    validar e converter;
  - **TipTap 3.35.1**: funciona (medido), mas é uma camada a mais sobre o mesmo ProseMirror;
    fica como alternativa se o ProseMirror direto custar mais que o previsto;
  - **Lexical**: outra dependência de porte parecido, sem vantagem para um esquema tão pequeno;
  - gravar o JSON do editor (preso ao formato da biblioteca) ou HTML sanitizado (superfície de
    XSS e parser no servidor).

## R7. Bloco Tabela (FR-008a)

- **Decisão** (P7 aprovada): formato próprio, sem texto rico:
  - `{ v: 1, caption, header: string[1..8], rows: Cell[][0..100], rowHeaders: boolean }`, com
    `Cell = { text, link? }` e **um link por célula**, que cobre o texto todo.
  - **Exibição**: `<div role="region" aria-labelledby tabindex="0" class="overflow-x-auto">`
    envolvendo `<table>` com `<caption>` e `<th scope="col">`. Com `rowHeaders`, a primeira
    coluna vira `<th scope="row">` (desligado por padrão). O `tabindex` permite rolar pelo
    teclado.
  - **Edição**: campo próprio do editor (`TableField`) com uma grade de `<input>`. Cada campo tem
    rótulo do tipo "Linha 3, coluna Telefone". Há botões para inserir, remover e mover linhas e
    colunas. Colar um trecho do Excel (texto separado por tabulação) preenche a grade, com
    pré-visualização.
- **Justificativa**: a forma mínima que atende "só texto simples e links". É fácil de validar e
  de converter para CSV. Com o editor próprio, a grade usa os mesmos componentes de campo
  acessíveis do resto do painel.
- **Alternativas**: células com texto rico (vai além da spec); tabela do ProseMirror
  (`prosemirror-tables`: grava estrutura com células mescladas e é mais uma dependência).

## R8. Links seguros (FR-009)

- **Decisão** (P8 aprovada): um `linkSchema` único em `packages/shared/src/site/link.ts`, usado
  pelo texto, pela tabela, pelo botão, pela barra de links, pelo menu e pelo rodapé:
  - `{ kind: "url", href }`: validado com `new URL()`; só `http:`/`https:`, sem usuário e senha,
    até 2.048 caracteres;
  - `{ kind: "email", address }`: exibido como `mailto:`;
  - `{ kind: "tel", number }`: aceita `[+0-9 ()-]`;
  - `{ kind: "page", pageId }`: exibido como `#/p/<slug atual>`, ou `#/` se for a página
    inicial.

  O `href` final é montado **só no renderizador**, nunca vem gravado do navegador. O renderizador
  confere de novo o esquema do `href` montado, uma defesa em profundidade da FR-047. Essa
  montagem e conferência (`hrefFor`, `isSafeHttpUrl`, `isEmail`, `isTel`) ficam num módulo puro
  **sem Zod**, `packages/shared/src/site/link-check.ts`, que o `linkSchema` (Zod, só servidor e
  editor) também usa por dentro. Assim as regras são as mesmas dos dois lados e o casco público
  não carrega o Zod (R4, `bundle.test.ts`).
  Links externos ganham `target="_blank" rel="noopener noreferrer"` e o texto oculto "(abre em
  nova aba)".

  Um link para uma página despublicada, excluída ou "somente com login" (para anônimos) **não é
  exibido**: o botão some, o item de menu some, e no texto e na tabela fica só o texto, sem link.
  O painel avisa sobre links quebrados ao salvar e ao publicar (US3-2, FR-024).
- **Justificativa**: gravar o tipo do link elimina por construção `javascript:`, `data:` e as
  variações de maiúsculas e entidades (SC-007). Gravar o id da página sobrevive à troca do
  endereço antes da primeira publicação. A mesma validação por `URL` (de `link-check.ts`) roda
  no Node e no navegador.
- **Alternativas**: `href` em texto livre com expressão regular (frágil).

## R9. Acessibilidade do editor (FR-043, FR-045, SC-006)

- **Decisão**: como toda a interface é nossa, a acessibilidade é requisito de projeto de cada
  peça, não um remendo.
  - **Dois caminhos completos para cada ação de arrastar** (FR-043):
    1. **Painel Estrutura** (caminho principal do teclado): árvore no padrão ARIA *treeview*
       (`role="tree"`, `treeitem`, `aria-level`, `aria-setsize`, `aria-posinset`,
       `aria-expanded`, foco itinerante). Comandos em R22: inserir, mover antes e depois,
       recuar e avançar (entrar e sair de colunas e seções), mover para um destino escolhido,
       recortar e colar, duplicar, excluir, desfazer e refazer.
    2. **Arrasto por teclado no canvas**: cada nó tem uma alça "Arrastar <rótulo>" (`button`)
       ativada pelo `KeyboardSensor` do dnd-kit: Espaço pega, setas movem, Espaço solta, Esc
       cancela, com instruções e anúncios em pt-BR.
  - **Anúncios**: uma região `role="status" aria-live="polite"` única do editor. Os textos são
    montados a partir do **nosso modelo depois do comando**, e não do alvo do dnd-kit, o que
    corrige o defeito do protótipo ("solto em <ele mesmo>"): "Texto 'Bem-vindo' movido para a
    coluna 2 da seção 'Destaques', posição 1 de 3"; "Imagem excluída. Use Desfazer (Ctrl+Z) para
    recuperar."; "Não é possível colocar aqui: limite de 4 níveis".
  - **Foco**: depois de cada comando, o foco fica no nó afetado (no seguinte, ou no anterior, ou
    no pai, quando há exclusão). Seleção sincronizada entre canvas, Estrutura e Propriedades.
  - **Paleta**: os itens da paleta são botões; Enter insere depois do nó selecionado (ou na zona
    focada). O arrasto com mouse da paleta continua (FR-006).
  - **Campos**: todos com `<label>` associado, mensagens de erro ligadas por
    `aria-describedby`, `select` nativo, grupos com `fieldset`/`legend`. O campo de cor mostra o
    contraste atual e o mínimo em texto (não só por cor).
  - **Canvas**: o conteúdo do canvas é o nosso DOM e **entra na porta do axe** (a antiga P5 sai).
    A moldura do editor (seleção, alça, rótulos) não aninha elementos interativos dentro de
    `role="button"` e respeita `target-size` (24×24 px).
  - **Menos animação (FR-045)**: `editor.css` (servido por `'self'`) tem
    `@media (prefers-reduced-motion: reduce)` zerando transições e animações do editor, e o
    adaptador desliga a animação de soltura do dnd-kit quando
    `matchMedia("(prefers-reduced-motion: reduce)")` é verdadeiro.
  - **Porta do axe**: `wcag2a/aa`, `wcag21a/aa` e `wcag22aa` em todas as telas do construtor,
    **com o canvas**, nas três larguras de prévia; mais os roteiros e2e só com teclado de cada
    ação da FR-043 (`editor-keyboard.spec.ts`), incluindo o arrasto por teclado no canvas.
  - **Antes de concluir cada etapa**: roteiro manual com NVDA e Chrome no editor e no site.
- **Justificativa (medida no protótipo)**: arrasto por teclado entre colunas funcionou com
  anúncios em pt-BR; o item arrastável recebeu `role=button`, `aria-roledescription` e
  `aria-describedby` com as instruções em pt-BR; desfazer e refazer funcionaram com mouse,
  teclado e botões; axe **0** no editor. Os dois defeitos do protótipo (soltar em coluna vazia e
  o anúncio final) viram testes de regressão (R22, R28).
- **Alternativas**: só o arrasto por teclado do dnd-kit (navegar em estruturas aninhadas por
  geometria é confuso; a árvore é mais previsível); só botões na moldura do canvas (não cobrem
  "mover para outro contêiner" de forma clara).

## R10. pt-BR no editor (FR-044)

- **Decisão**: todo texto do editor é nosso, em `apps/web/src/admin/modules/site/editor/i18n.ts`
  (rótulos, ajuda, atalhos, erros, anúncios). Da biblioteca só vêm quatro textos (instruções do
  arrastável e os anúncios de início, sobre e fim do arrasto), que o adaptador substitui pela
  configuração do plugin `Accessibility` com versões em pt-BR. Os rótulos das larguras de prévia
  são "Celular", "Tablet" e "Computador".
- **Verificação**: um e2e confere que o texto das instruções (`aria-describedby`) e o da região
  de anúncios estão em pt-BR durante um arrasto por teclado, e que nenhum texto padrão em inglês
  do dnd-kit ("draggable", "Picked up", "dropped") aparece no DOM.
- **Justificativa**: o protótipo já traduziu os quatro textos; o esforço extra é cerca de meio
  dia, contra as 73 chaves do dicionário do Puck mais a troca de textos no build.
- **Alternativas**: nenhuma necessária.

## R11. Imagens: tipo, metadados e limites (FR-015, FR-016)

- **Decisão** (P9 aprovada):
  - **Tipo pelos bytes**: um parser próprio em JS puro (`apps/server/src/modules/site/images/`,
    cerca de 100 linhas) identifica o tipo pelos bytes iniciais e ignora a extensão e o
    `Content-Type`:
    - PNG: assinatura e IHDR como primeiro chunk;
    - JPEG: `FF D8 FF`, com as dimensões do SOFn;
    - WebP: `RIFF…WEBP`, com VP8X, `VP8 ` ou VP8L.

    O parser confere se os tamanhos de chunk e segmento cabem no arquivo. Qualquer outro conteúdo
    é recusado com `unsupported_type` (SVG, HTML disfarçado e assim por diante).
  - **Remoção de metadados sem recodificar**:
    - JPEG: descarta APP1–APP15 e COM. Mantém APP0, ICC e APP14. Se a foto tinha `Orientation`
      diferente de 1, grava um APP1 mínimo só com essa tag.
    - PNG: guarda só os chunks de uma lista permitida.
    - WebP: remove `EXIF` e `XMP ` e limpa as flags no VP8X.
    - Nos três formatos, descarta os bytes depois do fim lógico. Isso neutraliza arquivos
      poliglotas.
  - **Limites**: tamanho até `NEXHUB_IMAGE_MAX_BYTES` (padrão 5 MiB), lado até 8.192 px e
    largura × altura até 40 MP. **Animações são recusadas** (APNG com `acTL` e WebP animado).
  - **No painel** (código só do admin): a imagem é reduzida no navegador antes do envio **só
    quando o lado passa de 2.560 px** (`createImageBitmap` e canvas, depois WebP ou JPEG com
    qualidade 0,85). O painel **não** reduz para caber no limite de tamanho: se o arquivo (já
    reduzido, quando for o caso) passa do limite efetivo, a tela recusa antes de enviar com a
    mensagem "A imagem tem X MB; o limite é Y MB". O limite efetivo vem de `maxBytes` em
    `GET /site/images` (o valor configurado de `NEXHUB_IMAGE_MAX_BYTES`, padrão 5 MiB, faixa
    1–20 MiB), nunca de um valor fixo no código. Na mensagem, "MB" é a unidade de 1.048.576 bytes
    (MiB), com uma casa decimal truncada (5 MiB → "5,0 MB"), para que a tela e o servidor usem o
    mesmo limite. `img.decode()` precisa dar certo antes
    de enviar. O servidor valida e saneia tudo de novo, e um envio direto pela API acima do
    limite recebe `413`.
  - A mesma imagem serve ao bloco Imagem, ao logo e ao **fundo de nó** (R23).
- **Justificativa (medida)**:
  - Os três formatos foram lidos corretamente, inclusive WebP VP8X com alfa.
  - Um SVG renomeado para `.png` foi recusado, e um JPEG truncado também.
  - O marcador "GPSLAT" inserido no EXIF sumiu nos três formatos. O PNG e o WebP saneados ficaram
    com o SHA-256 idêntico ao do original sem EXIF, ou seja, nenhum pixel mudou.
  - O JPEG com `Orientation=6` continuou girado no Chromium.
  - Um PNG de 16 KB que declarava 50000×50000 foi recusado.
  - 10.000 leituras levaram 71 ms.
  - Não há dependência nova nem nativa (Constituição II).
- **Alternativas**: `sharp` (nativo, proibido); `image-size` e `exifr` (só leem, dependência a
  mais); recusar fotos com EXIF (atrapalha quem envia do celular); codec WASM no servidor (CPU e
  memória; fica para a 005).

## R12. Imagens: armazenamento, entrega e limpeza

- **Decisão** (P9 aprovada):
  - **Envio**: `POST /api/v1/site/images` com `streamingBody` e limite próprio. O corpo são os
    bytes brutos, sem multipart. O texto alternativo vai num `PATCH` separado ou nas props do
    bloco.
  - **Gravação**: o arquivo é montado em `data/tmp`, recebe fsync e é renomeado para
    `data/uploads/site/<sha256>.<png|jpg|webp>`. O hash é calculado sobre os bytes já saneados,
    o que também elimina duplicatas. A pasta `uploads` já está nos `backup.paths` (módulo
    `backup`), então o backup da 001 continua compatível.
  - **Entrega**: `GET /media/site/<sha256>.<ext>`, **fora de `/api`**. Todo `/api/*` recebe
    `no-store` e passa pela sessão. Para isso, o contrato de módulo ganha uma extensão
    **genérica**, `publicFiles` (ver [contracts/api.md](contracts/api.md)), com duas variantes:
    arquivo em disco (`dir` + `lookup`, usada aqui) e conteúdo gerado (`produce`, usada pelas
    folhas de estilo, R4). O núcleo monta as rotas sem conhecer o módulo (Constituição III).
    Regras da rota de imagens:
    - o nome é validado por uma regex estrita;
    - o `Content-Type` vem do banco e não da extensão;
    - cabeçalhos: `Content-Security-Policy: default-src 'none'; frame-ancestors 'none';
      sandbox`, `Content-Disposition: inline`, `nosniff`, `CORP same-origin` e
      `Referrer-Policy: same-origin`, mais o `Cache-Control` de cada caso abaixo
      (`frame-ancestors` não herda do `default-src`, por isso vem explícito; Constituição I).
  - **Acesso pelo uso**: o `lookup` recebe a sessão resolvida pelo núcleo e classifica a imagem
    com uma consulta indexada em `site_refs`:
    - **pública**: referenciada pela versão publicada de uma página sem "somente com login" ou
      pela versão publicada de `header`/`footer`. Sem sessão, com
      `Cache-Control: private, max-age=31536000, immutable`;
    - **restrita**: fora da anterior e referenciada pela versão publicada de uma página "somente
      com login". Exige sessão válida (qualquer canal, sem troca de senha pendente) e sai com
      `Cache-Control: no-store` e `Vary: Cookie` (FR-037a, FR-037c);
    - **interna**: só em rascunhos, histórico, seções salvas, modelos ou sem referência. Exige
      sessão `panel` com `site.pages: view` (ou `site.layout: view` quando a referência é de
      `header`/`footer`), também com `no-store`.

    Quem não tem acesso recebe o mesmo `404` de uma imagem inexistente.
  - **Cabeçalhos sem interferência da CSP global**: o `secureHeaders` do Hono grava depois de
    `next()` com `overwrite` ligado, o que trocaria a CSP `sandbox` pela global. O núcleo registra
    o `secureHeaders` global com exceção dos `mount` de `publicFiles`, e essas rotas aplicam o
    próprio conjunto fixo. Um teste de integração confere os cabeçalhos exatos.
  - **Exibição**: a `<img>` usa `width` e `height` do banco, `loading="lazy"` e
    `decoding="async"`. Fundo de nó vira `background-image` na folha gerada (R4).
  - **Limpeza**: um job diário (`site.images.gc`) apaga as imagens sem nenhuma referência em
    `site_refs` (rascunho, versão guardada, cabeçalho ou rodapé, seção salva ou modelo; o tema
    não referencia imagens) há mais de 30 dias (`site_images.unused_since`). Também apaga arquivos sem linha no banco com mais de 1 h. A exclusão manual de uma
    imagem com referência é recusada (`409 conflict/image_in_use`), e a tela mostra onde ela é
    usada. Toda exclusão é auditada.
  - **Migração para a 005**: a fase 005 move a linha e o arquivo para o módulo `media` e mantém a
    URL por um redirecionamento, ou pelo mesmo caminho. Isso fica registrado como requisito
    herdado.
- **Justificativa**: compatível com `img-src 'self'` sem mudar a CSP. O service worker só
  intercepta a navegação e o pré-cache, então nunca guarda imagens; com `no-store`, o cache HTTP
  também não guarda as restritas (FR-037c). As imagens públicas mantêm o cache imutável (SC-005).
- **Alternativas**: servir sob `/api` (sem cache, pesa na SC-005); `data:` no JSON (pesa no
  orçamento); BLOB no SQLite (banco e snapshot maiores); URL de capacidade sem sessão para todas
  as imagens (descumpre a FR-037a/c e a Constituição I).

## R13. Rascunho, revisão, publicação e versões (FR-017 a FR-022)

- **Decisão**:
  - **Situação derivada das colunas**, sem uma coluna `status` (detalhes em
    [data-model.md](data-model.md)):
    - Rascunho, Publicada, Com alterações não publicadas e Despublicada vêm de `live_version_id`,
      `first_published_at` e da comparação entre `draft_rev` e a revisão publicada;
    - Em revisão é um eixo separado (`review_state`).
  - **Toda escrita exige o `version` da linha**. Se estiver desatualizado, a resposta é
    `409 conflict/version_mismatch` (FR-022). Vale também para o salvamento automático (R25).
  - **Publicar exige também o `draftRev` pré-visualizado**: se o rascunho mudou desde a
    pré-visualização (inclusive por salvamento automático), a resposta é
    `409 conflict/rev_mismatch`. Isso garante "exatamente o conteúdo pré-visualizado" (US1-2).
  - **Publicar é uma transação**:
    1. valida o documento com a validação de publicação (R5) e o contraste com o tema publicado
       (R24);
    2. cria a versão n+1, que é uma cópia imutável de título, "somente com login" e documento;
    3. aponta `live_version_id` para ela;
    4. limpa a revisão e encerra as sessões de edição abertas da página (R25);
    5. apaga as versões com número ≤ n+1−50 (FR-021).

    A versão publicada é sempre a de maior número, então a poda nunca a remove.
  - **Título e "somente com login" fazem parte da versão** (P11 aprovada). O site público lê só
    a versão publicada.
  - **Salvar** (manual ou automático) incrementa `draft_rev`. Se a página estava `pending`, volta
    a `none` (FR-020a). Um comentário de devolução continua visível até o próximo envio.
  - **Restaurar a versão n** copia o conteúdo dela para o rascunho e incrementa `draft_rev`. É
    uma nova edição do rascunho, então também tira a página da revisão. Se a versão n tem
    combinações de cor que o tema publicado atual não permite, a restauração é recusada com a
    lista (`400 validation/contrast_insufficient`).
  - **Ordem das verificações ao publicar**: `draftRev` primeiro (`rev_mismatch`), depois
    `version` (`version_mismatch`), depois o documento.
  - **Menu, cabeçalho, rodapé e tema** seguem o mesmo modelo, sem revisão nem dono.
  - **Salvamento automático no servidor** (P14 aprovada com alteração, FR-017a): ver R25. O
    editor também guarda uma cópia do rascunho não salvo no `localStorage` do painel, com a
    chave do documento, da pessoa e o `version` de base, para sobreviver ao fechamento da aba, à
    manutenção da restauração (caso-limite) e a um conflito (R25). O site público nunca grava
    conteúdo de página no navegador (R16).
  - **Página inicial**: exatamente uma, garantida por um índice único parcial. Excluir ou
    despublicar a página inicial é recusado (`409 conflict/is_home`). Trocar a página inicial
    acontece numa transação e exige que a página-alvo esteja publicada e não seja "somente com
    login".
  - **Endereço**:
    - o formato é verificado por CHECK e Zod: 2 a 60 caracteres, `[a-z0-9-]`, sem hífen no
      início, no fim nem duplicado;
    - palavras reservadas são recusadas (lista em [data-model.md](data-model.md));
    - o endereço fica fixo depois da primeira publicação, garantido por um gatilho de banco e
      pelo serviço;
    - a sugestão a partir do título é uma função pura em `packages/shared` ("Serviços Gerais" →
      `servicos-gerais`).
- **Justificativa**: com colunas separadas, a situação nunca fica incoerente. O `version` da
  linha segue o padrão da fase 001.
- **Alternativas**: uma coluna `status` (estados combinados e incoerências); título vivo fora da
  versão (um Autor poderia mudar o que o público vê sem permissão de publicar).

## R14. Permissões (FR-031 a FR-036)

- **Decisão**:

  | Recurso | Ações | Dono / área | Editor | Autor |
  |---|---|---|---|---|
  | `site.pages` | view, create, edit, delete, publish | com dono e com área | view, create, edit, publish e **delete** `all` | view `all`, create `all`, edit `own` |
  | `site.navigation` | view, edit, publish | não | todas `all` | nenhuma |
  | `site.layout` | view, edit, publish | não | todas `all` | nenhuma |
  | `directory.entries` | view, create, edit, delete | não | view, create, edit e **delete** `all` | nenhuma |
  | `directory.settings` | view, edit (só Administrador) | não | — | — |

  - **Editor com `delete`** em páginas e no diretório: P12 aprovada, FR-034 emendada.
  - `site.layout` cobre cabeçalho, rodapé e **tema** (FR-010d), e também a **gestão de modelos
    e de seções salvas compartilhadas** (FR-010c).
  - **Seções salvas pessoais**: quem tem `site.pages: edit` (qualquer alcance) cria, renomeia e
    exclui as próprias; só ela as vê. Compartilhar, editar e excluir uma compartilhada exige
    `site.layout: edit`. Inserir uma seção salva ou criar página a partir de modelo exige só o
    que a operação de destino já exige (`edit` na página; `create` para página nova).
  - A verificação por item usa `authz.filter`: `ownerId` e `areaIds` precisam bater. Uma página
    sem área é negada a perfis restritos a áreas, e quem tem perfil restrito precisa escolher uma
    das suas áreas ao criar uma página. Mudar a área exige a permissão nas duas áreas.
  - A lista "Aguardando publicação" é `filter(publish)` sobre as páginas com
    `review_state = pending`.
  - Enviar e editar imagens exige `site.pages: edit` (`own` basta para enviar). Excluir imagens
    exige `site.pages: delete`.
  - Visibilidade dos campos do diretório só pelo Administrador (`directory.settings`,
    `adminOnly`; P13 aprovada).
  - Os 403 seguem o padrão da 001: um evento `denied` por recusa (FR-036).
- **Justificativa**: segue a FR-031 a FR-034 (emendada) e a forma de declarar recursos da 001.
  Usar `site.layout` para tema, modelos e seções compartilhadas evita recursos novos na matriz:
  são todos "aparência global do site".
- **Alternativas**: recursos próprios para tema, modelos e seções (matriz maior sem ganho real);
  um recurso próprio para imagens (adiado para `media`, na 005).

## R15. Login no site público (FR-037a, FR-037b)

- **Decisão** (P10 aprovada):
  - **Rotas próprias do site**, com `ipRestricted: false`: `POST /public/auth/login`,
    `POST /public/auth/logout`, `GET /public/auth/session` e `POST /public/auth/password`. Elas
    reaproveitam as funções do módulo `auth`, extraídas dos handlers atuais sem duplicar a
    lógica de bloqueio. As rotas `/auth/*` do painel continuam sob as faixas de IP.
  - **O que `/public/auth/session` devolve**: só `{ authenticated, displayName, csrfToken,
    mustChangePassword }`, sem a lista de permissões.
  - **Canal da sessão**: `auth_sessions.channel` (`panel` | `site`). Cada rota declara os canais
    aceitos pela opção genérica `sessionChannels` (padrão `["panel"]`; `["panel", "site"]` nas
    rotas `{ public: true }`). `/public/auth/logout` declara `["panel", "site"]` e
    `/public/auth/password` declara `["site"]`. Uma sessão `site` numa rota que não a aceita é
    tratada como ausente. Uma sessão `panel` vale também no site.
  - **Contas de Administrador não entram pelo site**: recusa com o mesmo `401` genérico de senha
    errada, no mesmo tempo, contando falha na chave `s:`.
  - **Troca de senha pelo site só quando obrigatória**; encerra as outras sessões `site` da
    conta e mantém as `panel`.
  - **Bloqueio e fila do scrypt**: chave `s:<usuário>`, separada de `u:<usuário>`, com os mesmos
    parâmetros; o site ocupa no máximo 10 lugares da fila de 20 do scrypt (acima disso,
    `429 locked` com `retryAfterSeconds: 1`).
  - **Superfície mínima**: `POST /public/auth/login` e `/password` respondem
    `404 not_found/site_login_disabled` enquanto não existe página publicada "somente com login"
    nem campo do diretório com visibilidade `login` (`SessionService.publicLoginAvailable()`).
    `logout` e `session` ficam sempre ativas.
  - **Troca obrigatória pendente** conta como "sem login" para conteúdo restrito
    (`401 must_change_password`).
  - **Página restrita para quem não entrou**: `401 unauthenticated/login_required`, sem título nem
    blocos. **Inexistente, rascunho ou despublicada**: `404` para todos (FR-038).
  - **Emenda documental**: a FR-010a da spec 001 ganha a ressalva "login do painel".
  - **Token CSRF no login**: `POST /public/auth/login` exige o token CSRF pré-sessão, como o
    `POST /auth/login` do painel (R15a); não há isenção do token em nenhuma rota.
- **Justificativa**: a FR-037b diz "MUST NOT conceder acesso a nada além das páginas somente com
  login". Sem o canal, quem entra pelo site de dentro da rede já estaria logado no painel.
- **Alternativas**: abrir `/auth/*` fora das faixas (expõe o login do painel); sessão única
  confiando nas faixas (não atende a FR-037b); bloqueio por IP (rejeitado por causa de NAT).

## R15a. Token CSRF pré-sessão nos dois logins (Princípio I)

- **Decisão** (do responsável, 2026-12-04; substitui a isenção do token no login, antes
  registrada na Complexity Tracking): os dois logins exigem um token CSRF **pré-sessão**, além do
  `Origin`/`Sec-Fetch-Site` e do `SameSite=Strict` que já existiam. Double-submit assinado, sem
  estado no servidor e sem dependência nova (`node:crypto`):
  - cada `GET` gera um par novo (sem reaproveitar o anterior): grava `issuedAt.nonce` (segundos
    desde a época e 32 bytes aleatórios) no cookie `__Host-nexhub_precsrf` (HttpOnly, `Secure` com
    HTTPS e prefixo `__Host-` só nesse caso, como o cookie de sessão; SameSite=Strict, Path=/,
    Max-Age 2 h) e devolve
    `csrfToken = HMAC-SHA256(NEXHUB_SESSION_SECRET, "precsrf:" + issuedAt + "." + nonce)`;
  - o login manda `X-CSRF-Token`; o núcleo recalcula o HMAC a partir do cookie, compara em tempo
    constante e **recusa pares com mais de 2 h** (ou `issuedAt` no futuro): o prazo vale no
    servidor, não só no navegador; sem cookie, sem cabeçalho, diferente ou vencido →
    `403 forbidden/csrf`, auditado `auth.csrf`;
  - no sucesso, o cookie pré-sessão é apagado e o token da sessão assume (`logout` e `password`
    seguem com ele). A opção de rota `preSessionCsrf` substitui `csrfTokenExempt`, que sai do
    núcleo (só os logins a usavam).
- **Rotas**: **duas**, `GET /auth/csrf` (painel, sob as faixas de IP) e `GET /public/auth/csrf`
  (site, fora das faixas), sobre a **mesma função** do núcleo e o mesmo cookie. Uma rota única
  pública obrigaria o painel a depender de uma rota `/public/*` e abriria um pedaço de `/auth/*`
  fora das faixas; com duas, cada superfície fica inteira no seu canal (R15: "as rotas `/auth/*`
  do painel continuam sob as faixas de IP"), e o custo é uma linha de rota a mais.
- **Justificativa**: o Princípio I diz "requisições que alteram estado MUST validar um token
  CSRF", sem exceção; o `Origin` cobre o mesmo ataque, mas o token dá a segunda camada exigida
  (por exemplo, contra um proxy ou navegador que omita `Origin` e `Sec-Fetch-Site`) e tira a
  única exceção do Princípio I do plano. O que barra a requisição entre sites é o `Origin` e o
  cabeçalho próprio `X-CSRF-Token`, que outro site não consegue enviar (o servidor não habilita
  CORS) nem ler a partir da resposta do `GET`. O HMAC não impede que alguém obtenha um par válido
  no próprio navegador; ele só garante que o servidor aceita apenas pares que ele emitiu e que
  vencem em 2 h. Contra cookie plantado por subdomínio, a proteção é o prefixo `__Host-`, que só
  existe com HTTPS; em instalação sem HTTPS (`nexhub_precsrf`) um subdomínio pode sobrescrever o
  cookie, mas sem conseguir mandar o cabeçalho a partir de outra origem isso só invalida o login
  (o usuário busca outro par), como já acontece com o cookie de sessão nessas instalações.
- **Alternativas**: manter a isenção (rejeitada pelo responsável); guardar o token pré-sessão no
  banco (estado e limpeza a mais, sem ganho sobre o HMAC); double-submit sem assinatura (aceita
  qualquer valor que o cliente escolha e não tem prazo no servidor); HMAC só do nonce (o par
  valeria para sempre, porque o Max-Age só limita o navegador).

## R16. Cache, PWA e conteúdo restrito (FR-037c, FR-041)

- **Decisão**:
  - `Cache-Control: no-store` continua em todo `/api/*`. As respostas que dependem da sessão
    (página, menu e diretório) ganham também `Vary: Cookie`.
  - O service worker continua sem tocar em `/api/`, `/media/` e `/site-css/`, e o pré-cache
    continua gerado por `publicShell()`. Um teste garante que nenhuma rota de página, imagem ou
    folha gerada entra no pré-cache.
  - Imagens e folhas de estilo de páginas restritas saem com `no-store` e `Vary: Cookie` (R4,
    R12), então não ficam no cache HTTP.
  - Conteúdo de página **nunca** vai para `localStorage`, `sessionStorage` nem Cache Storage no
    site público. Só o nome do site continua guardado (`nexhub.site.name`, FR-041). A regra vale
    para o casco público: o **painel** (`#/admin`, sessão `panel`) guarda a cópia local do
    rascunho em edição no `localStorage` (R25), apagada nos casos da FR-017a (salvamento
    confirmado, saída da conta, entrada com outra conta, descarte da recuperação e 7 dias); o casco
    público nunca lê essas chaves.
  - **Ao sair**, ou ao receber `401` em conteúdo restrito: o estado em memória é limpo (e o
    `<link>` da folha da página restrita é removido); as outras abas são avisadas por
    `BroadcastChannel("nexhub-sessao")`; a sessão é relida em `visibilitychange` e em `pageshow`
    com `persisted`.
  - **Sem rede**: o casco mostra o nome guardado e "Sem conexão. Verifique a rede e tente de
    novo." quando a busca da página ou do menu falha.
  - **Nonce no casco offline**: o fallback offline do service worker serve o `index.html`
    guardado com o cabeçalho CSP guardado, que contém o mesmo nonce. Um teste e2e cobre isso.
- **Justificativa**: guardar páginas offline não é pedido nesta fase (FR-041) e traria o risco de
  guardar conteúdo restrito.
- **Alternativas**: cache offline de páginas públicas (fica para a 003, só para notícias).

## R17. Diretório: dados, visibilidade e busca (FR-027 a FR-030)

- **Decisão** (P13 aprovada):
  - **Tabelas**: `directory_categories`, `directory_departments` (sigla **obrigatória e única**),
    `directory_systems` (nome **único**) e `directory_field_visibility`, preenchida pela migração
    com o responsável oculto e os demais campos públicos. O nome é sempre público.
  - **Projeção no servidor** em `GET /public/directory`: anônimo recebe só os campos públicos;
    com sessão, recebe os públicos e os "só com login"; campos ocultos nunca saem do servidor;
    só itens ativos, e a referência a um departamento inativo é omitida; `url` e `email` são
    revalidados com o `linkSchema` ao servir e omitidos se inválidos (FR-047). Campos vazios não
    são enviados.
  - **Busca no navegador**: o texto é normalizado com NFD, sem diacríticos e em minúsculas, e
    comparado com `includes` sobre os campos recebidos. O resultado é anunciado numa região
    `aria-live` ("12 resultados").
  - **Carregamento**: o bloco e os dados são carregados sob demanda, quando o bloco entra na
    tela.
- **Escopo da medida** (FR-028): o limite de 500 ms vale para a função pura de busca
  (`packages/shared/src/site/directory-search.ts`: normalização e filtragem dos itens já
  recebidos), medida em Node no CI com 2.000 itens; a renderização da lista e o anúncio
  `aria-live` ficam fora da medida (o teste do bloco só confere que a lista muda a cada tecla).
- **Justificativa (medida)**: 2.000 itens levam 0,088 ms por tecla (SC-004 pede < 500 ms). A
  resposta com 2.000 itens sintéticos tem 18 KB com gzip (medido); com dados reais, a
  **estimativa** é de 60 a 100 KB gzip.
- **Alternativas**: FTS5 (fica para a busca de conteúdo das fases futuras); `LIKE` no servidor
  (uma requisição por tecla).

## R18. Importação e exportação CSV (FR-027a)

- **Decisão**: fluxo **sem estado no servidor**, descrito em
  [contracts/csv-diretorio.md](contracts/csv-diretorio.md):
  - `POST /directory/import/preview` lê o arquivo e valida cada linha com o **mesmo esquema Zod**
    do formulário. A resposta traz as contagens, as linhas recusadas com o motivo e um `planHash`.
  - `POST /directory/import/commit` reenvia o arquivo com o `planHash`. O servidor refaz o plano
    e grava tudo numa transação `BEGIN IMMEDIATE`. Se o plano mudou, responde
    `409 conflict/plan_changed`.
  - Só cria e atualiza, nunca apaga.
  - Uma categoria desconhecida é **criada automaticamente** e aparece na pré-visualização (P13
    aprovada).
  - Exportação com BOM, `;` como separador e proteção contra fórmulas.
  - **Um** evento de auditoria por importação, com as contagens (P15 aprovada; FR-035 e SC-008
    emendadas), e um por exportação.
  - Permissões: a rota exige `view`, e o serviço exige `create` se há criações (inclusive
    categorias) e `edit` se há atualizações, pelo `authz.check`, que audita a ação certa.
- **Justificativa**: sobrevive a reinício e a restauração e não guarda nada em memória.
- **Alternativas**: guardar a prévia no servidor com um token e prazo (estado em memória, perdido
  no reinício); recusar a linha com categoria desconhecida.

## R19. Backup, restauração e auditoria (FR-035, FR-036, FR-046)

- **Decisão**:
  - As tabelas dos dois módulos (inclusive tema, seções salvas, modelos e sessões de edição)
    entram no snapshot do banco. As imagens ficam em `uploads/site`, que já está nos
    `backup.paths`. Não é preciso `onRestore`. As folhas de estilo não são gravadas: são
    recalculadas a partir das versões restauradas (R4).
  - **Semente por migração**: a migração `site` 002 cria a página inicial padrão publicada
    (FR-005), o menu, o cabeçalho, o rodapé e o **tema padrão** (identidade Nexhub), todos com a
    versão 1 publicada, e o modelo "Página de serviço", com `INSERT … WHERE NOT EXISTS`. O nome
    do site é lido na hora de exibir (FR-026). Um backup da 001 restaurado na 002 também ganha a
    semente.
  - **Índices e gatilhos** são criados só por migração.
  - **Sem cache em memória com chave de identidade**: o único cache do site público é o LRU de
    folhas, chaveado pelo hash do conteúdo, então uma restauração não serve nada antigo.
  - **Auditoria**: um evento por operação (lista em [data-model.md](data-model.md)), com as
    exceções da FR-035: uma sessão de salvamentos automáticos gera um evento (R25) e uma
    importação CSV gera um evento. `itemId` é o id. O resumo traz `{ slug, versao, rev }` ou as
    contagens, nunca o conteúdo. Todas as ações entram em
    `apps/server/test/audit-coverage.test.ts`.
- **Justificativa**: usar `uploads/` evita um caminho novo de backup e mantém os backups da 001
  restauráveis.
- **Alternativas**: semente no `onBoot` (não roda depois de uma restauração sem reiniciar); um
  caminho `site/` novo no backup (sem ganho).

## R20. Roteamento e casco do site público (FR-037 a FR-042)

- **Decisão**:
  - `PublicApp` passa a ser um roteador por hash: `#/` (página inicial), `#/p/<endereço>`,
    `#/entrar`, `#/trocar-senha` e "Página não encontrada" para o resto.
  - **Casco**: link "Pular para o conteúdo", cabeçalho, menu, `<main tabindex="-1">` que recebe
    o foco a cada navegação, e rodapé. Tudo dentro de `<div class="nx-site">`, que é o contêiner
    de consulta (`container-type: inline-size; container-name: nx`) e recebe as variáveis do
    tema.
  - **Componentes de cabeçalho, menu e rodapé** ficam em `src/site/chrome/` (neutros), para a
    pré-visualização do painel usar os mesmos. Eles e os blocos usam **só variantes de contêiner**
    do Tailwind v4 (`@sm:`, `@md:`…), nunca de janela (`sm:`, `md:`…), para responder à largura
    da prévia (R22). Um teste falha se uma variante de janela aparecer em `src/site/**`.
  - **Título da aba**: `document.title = "<título> — <nome do site>"` a cada navegação (FR-040).
  - **Menu**: em tela larga, `nav` com grupos em botões `aria-expanded` (padrão "disclosure", sem
    Radix); em tela estreita, um botão "Menu" que abre a mesma lista; Esc fecha e o foco volta
    ao botão.
  - **Foco visível em qualquer fundo**: o anel de foco do site tem duas cores (contorno escuro e
    sombra clara), visível sobre qualquer cor livre escolhida.
  - **Menos animação (US6-2, FR-045)**: `@media (prefers-reduced-motion: reduce)` zera
    transições e animações do casco.
  - **Nada institucional fixo (SC-003)**: o casco só traz o nome guardado do site e as mensagens
    de sistema em pt-BR. Todo o resto vem do banco. Um teste confere que os textos visíveis de
    `src/public/**` e `src/site/**` estão na lista de mensagens de sistema.
  - **Cores**: vêm do tema publicado (R26) e dos estilos dos nós (R23); o contraste é garantido
    pela verificação bloqueante (R24). A antiga paleta fechada de fundo de seção sai.
- **Justificativa**: mantém o roteador próprio da 001, sem dependência. As consultas de
  contêiner fazem a mesma folha valer no site e na prévia sem iframe.
- **Alternativas**: React Router (mais do que o necessário); menu com `role="menu"` (padrão
  errado para navegação de site); media queries de janela (a prévia exigiria iframe, proibido por
  `frame-ancestors 'none'`).

## R21. Testes (Constituição V)

- **Decisão**:
  - **Vitest no `shared`**: esquema de nós e limites; operações de árvore (`insert`, `move`,
    `remove`, `duplicate`, `cloneWithNewIds`) com testes de propriedade (a árvore continua
    válida e o número de nós se conserva); migrações; conversão ProseMirror ⇄ AST; contraste
    (vetores conhecidos da WCAG e casos de borda: 4,499 falha, 4,5 passa; legenda de `Image`;
    véu com token e com hex); gerador de CSS com o **fuzz** (R4), com saídas de referência e com
    a independência do tema (mesmo documento, temas aleatórios, mesmos bytes).
  - **Vitest no servidor**: serviços de página, revisão, versões, `409`, limites, contraste ao
    gravar, publicar e restaurar (`contrast-save.test.ts`, inclusive a legenda de uma `Image`
    com cor livre ilegível); publicação do tema com recusa por contraste em documentos
    existentes (`theme-publish.test.ts`, inclusive legenda de `Image`, véu com token, a
    reconferência dentro da transação e a resposta filtrada para um perfil restrito a área);
    seções salvas e modelos (ids novos, permissões); sessões de edição (um evento por sessão,
    encerramento por publicação, por envio, por inatividade, por duração máxima, por mudança de
    área/endereço/"somente com login" e por Salvar manual; no máximo uma sessão aberta);
    produção das folhas (acesso, cabeçalhos exatos, hash, `404` com hash errado); validação
    recursiva com casos hostis (SC-007); projeção da visibilidade; imagens; canal da sessão;
    `site_refs` com todas as origens.
  - **Fixtures** `routes-site.ts` e `routes-directory.ts`, cobradas pela varredura de
    autorização (anônimo, sessão `site`, sem permissão, com permissão e **perfil restrito a
    área**: as respostas que listam documentos, como `theme/check`, a recusa da publicação do
    tema, `GET /site/images/:id` e `GET /site/pages/:id/refs`, não trazem id nem título de
    página fora da área nem de seção pessoal de outra pessoa).
  - **`audit-coverage.test.ts`** com todas as ações da FR-035.
  - **Backup**: ida e volta com páginas, tema, seções, modelos, imagens e diretório (SC-009),
    mais a restauração de um backup da 001, que deve gerar a semente.
  - **Web**: modelo do editor (comandos, histórico com agrupamento, foco depois de cada
    comando), `renderDoc` (sem `innerHTML` nem `style`, nós inválidos ignorados, `href`
    recomposto), três registros coerentes, teste estático contra `style`/`innerHTML`/variantes de
    janela, `bundle.test.ts` (R4).
  - **e2e** (Playwright, servidor real): montar e publicar; revisão e devolução; página "somente
    com login"; 404 sem revelar rascunho; menu sem páginas despublicadas; CSV; sem rede;
    `editor-csp` (R3); `editor-keyboard` (R9), inclusive arrasto por teclado no canvas e todos os
    comandos da Estrutura; **soltar numa coluna vazia** (regressão do protótipo); **anúncio final
    com posição e coluna** (regressão do protótipo); salvamento automático e conflito entre duas
    abas; contraste bloqueado na interface e na API; tema publicado mudando duas páginas; seção
    salva reutilizada; página por modelo; ocultar no celular nas três larguras, ocultar no tablet (conferido em 800 px) e recusa de ocultar nos três tamanhos; soma da
    primeira visita ≤ 500 KiB (R4).
  - **Navegadores no CI**: todos os e2e e o axe rodam no Chromium. O Firefox entra num segundo
    projeto do Playwright (`apps/server/test/e2e/env.ts`, `testMatch` só com `editor-csp`,
    `editor-keyboard` e `editor-dnd`), onde estão os riscos que dependem do navegador (CSP,
    teclado, arrastar e soltar). O `.github/workflows/ci.yml` passa a instalar e guardar em cache
    o Firefox também (`npx playwright install --with-deps chromium firefox`, chave do cache com
    os dois). O Safari fica no roteiro manual.
  - **axe `wcag22aa`** no site e no construtor, **com o canvas**, nas três larguras.
- **Justificativa**: segue o padrão da 001 e cobre os riscos que só aparecem com a CSP real, o
  build real e a interação real.

## R22. Arquitetura do editor

- **Decisão**: editor em `apps/web/src/admin/modules/site/editor/`, carregado com `lazy()` só nas
  telas do construtor. O mesmo editor serve a páginas, cabeçalho e rodapé (com o `scope` do
  documento) e, na etapa 2, a seções salvas e modelos.
  - **Modelo** (`model/`): estado imutável `{ doc, selection, clipboard, history, dirty, saved }`
    num `useReducer` com contexto, sem biblioteca de estado. Os comandos chamam as operações puras
    de `packages/shared/src/site/tree.ts` e validam as regras de lugar e os limites antes de
    aplicar; um comando inválido não muda nada e gera o anúncio do motivo. O índice
    `id → { pai, posição, profundidade }` é derivado com `useMemo`. Compartilhamento estrutural
    mantém a identidade dos nós não alterados, e cada nó do canvas é memorizado por identidade
    (renderização de 200 nós sem custo perceptível).
  - **Comandos**: `insert(tipo | seção salva, destino)`, `move(id, destino)`,
    `indent(id)` (entra no contêiner anterior: na última coluna da seção anterior, ou no fim da
    grade anterior), `outdent(id)` (sai para logo depois do contêiner pai), `moveUp`/`moveDown`
    (dentro da mesma zona), `cut`/`paste` (área de transferência interna do editor; colar entra
    depois do nó selecionado ou dentro da zona vazia focada), `duplicate` (cópia com ids novos,
    logo depois), `remove`, `updateProps`, `updateStyle`, `updateResponsive`, `undo` e `redo`.
  - **Histórico**: pilha de até 100 estados (documento e seleção). Edições seguidas do mesmo
    campo do mesmo nó em menos de 1 s viram um passo só. Dentro do campo de texto, o desfazer é o
    do ProseMirror; ao sair do campo, a mudança vira um passo. Salvar (manual ou automático) não
    limpa o histórico.
  - **Canvas** (`canvas/`): renderiza o documento com o `renderDoc` do site e o gancho do editor,
    que envolve cada nó numa moldura (`NodeFrame`: contorno de seleção, rótulo do tipo, alça
    "Arrastar <rótulo>", botão "Ações") e cada zona de filhos (`SlotZone`) numa área de soltura.
    Uma **zona vazia** mostra "Solte um bloco aqui" com altura mínima.
  - **Arrastar e soltar** (pelo adaptador `dnd/`): os nós são `useSortable` com `group` = id da
    zona e `type` = categoria do nó; as zonas são `useDroppable`; a paleta usa `useDraggable`. O
    **modelo só muda no fim do arrasto**: o adaptador lê a zona e a posição finais da operação e
    emite um único comando `move` ou `insert` (um passo de desfazer); cancelar não muda nada.
    `accept` de cada zona aplica as regras de lugar e de profundidade.
  - **Detector de colisão próprio** (`dnd/collision.ts`), para o defeito do protótipo (soltar
    numa coluna vazia caía na vizinha): primeiro escolhe a **zona mais interna** que contém o
    ponteiro (as zonas têm prioridade crescente com a profundidade, e a zona vazia ocupa a área
    inteira da coluna); depois, dentro dela, o item mais próximo pelo centro. Teste e2e: arrastar
    para a coluna vazia da direita, da esquerda e de uma seção aninhada.
  - **Painel Estrutura** (`structure/`): árvore ARIA (R9). Teclas: ↑/↓ navegam, →/← expandem e
    recolhem (ou vão ao primeiro filho e ao pai), Home/End; Alt+↑/↓ movem dentro da zona;
    Alt+→ recua para dentro (`indent`); Alt+← sai (`outdent`); Shift+F10 (ou a tecla de menu de
    contexto) abre o menu "Ações", que inclui "Mover para…" (diálogo com a lista de destinos
    válidos, por exemplo "Seção Destaques › Coluna 2, posição 1"); letras digitadas fazem a busca
    por rótulo do padrão *treeview*; Ctrl+X e
    Ctrl+V recortam e colam; Ctrl+D duplica; Delete exclui; Insert (ou o botão "Inserir bloco")
    abre o diálogo de inserção; Ctrl+Z, Ctrl+Shift+Z e Ctrl+Y desfazem e refazem. Cada item tem
    também o botão "Ações" com os mesmos comandos, para quem não conhece os atalhos. A ajuda do
    editor (F1 ou botão "Atalhos") lista tudo. O mesmo componente de árvore (`TreeView`) serve ao
    editor de menu.
  - **Painel de propriedades** (`properties/`): abas "Conteúdo" (props do tipo), "Aparência"
    (estilo, R23) e "Tamanho de tela" (opções responsivas). **Tipos de campo** (`fields/`):
    texto curto, texto longo, número, seleção (`select` nativo), alternância (checkbox),
    **cor** (paleta do tema como grupo de opções mais "Cor personalizada" com campo `#RRGGBB` e
    `input type="color"`, com o contraste resultante e o mínimo exigido), **espaçamento** (escala
    do tema), **imagem** (escolher da lista de imagens ou enviar), **link** (tipo e destino, com
    seletor de página), **texto formatado** (ProseMirror, R6), **tabela** (R7), **lista** (itens
    com adicionar, remover, mover para cima e para baixo) e **categorias do diretório**.
  - **Contraste na interface** (R24): uma mudança de cor ou de fundo que deixaria algum texto do
    nó ou dos descendentes abaixo do mínimo **não é aplicada**; o campo mostra "Contraste
    3,12:1; o mínimo é 4,5:1" e oferece "Usar cor de texto automática". Assim o rascunho do
    editor nunca fica com combinação proibida, e o salvamento automático não falha por isso,
    salvo quando o tema é publicado durante a edição (tratado em R25).
  - **Prévia responsiva**: grupo de opções "Celular (390 px)", "Tablet (768 px)" e "Computador
    (1280 px)", que troca a **classe** de largura do canvas (sem `style`). Como blocos e folha
    gerada usam consultas de contêiner, o canvas mostra exatamente o que o site mostra naquela
    largura, inclusive nós ocultos (no canvas, o nó oculto aparece esmaecido com o selo "Oculto no
    celular"; na pré-visualização, some).
  - **Salvamento automático** (`autosave/`, R25): indicador "Salvo às 14:32", "Salvando…" ou
    "Alterações não salvas".
  - **Pré-visualização** (FR-018): tela própria que usa `POST /site/preview` e o mesmo
    `renderDoc`, com cabeçalho, menu, rodapé e tema em rascunho ou publicados, nas três
    larguras.
- **Justificativa**: estimativa medida pelo protótipo (R2) e defeitos conhecidos tratados por
  desenho. Modelo puro e testável; dnd-kit isolado; o mesmo renderizador no editor e no site
  atende o princípio IV ("o mesmo componente renderiza no editor e no site").
- **Alternativas**: atualizar o modelo durante o arrasto (`onDragOver`, como no protótipo: vários
  passos de histórico e anúncios errados); biblioteca de estado (Zustand, Redux): desnecessária
  para um editor por tela; edição de texto direto no canvas (fora da v1, Assumptions da spec).

## R23. Estilos por nó: tokens, cor livre e opções por tamanho de tela (FR-010, FR-010a, FR-010b)

- **Decisão**: cada nó pode ter `style` e `responsive`, com esquema fechado em
  `packages/shared/src/site/style/style.ts` (formato em [contracts/blocks.md](contracts/blocks.md)):
  - **Cor** (`Color`): `{ token }` da paleta do tema (`primary`, `secondary`, `accent`,
    `surface`, `surface-alt`, `text`, `white`, `black`) ou `{ hex }` livre, normalizado para
    `#rrggbb` minúsculo (D2). Sem transparência, sem nomes de cor, sem `rgb()`.
  - **Fundo**: cor e/ou imagem própria (`imageId`, com ajuste `cover`/`contain` e posição
    `center`/`top`/`bottom`), com **véu** opcional (cor e opacidade 60, 75 ou 90 %) para texto
    sobre imagem (R24, P18). Véu com cor do tema vira `var(--nx-veil-<token>-<opacidade>)`,
    definida na folha do tema; véu com cor livre vira `rgb(R G B / A)` literal. A folha de nós
    continua independente do tema (R4).
  - **Texto**: cor; tamanho da escala (`sm`, `base`, `lg`, `xl`, `2xl`, `3xl`); alinhamento
    (`start`, `center`, `end`).
  - **Caixa**: espaçamento interno vertical e horizontal e margem superior e inferior na escala
    do tema (`0`, `1`, `2`, `3`, `4`, `6`, `8`, `12`); borda (largura `1`, `2` ou `4`, cor);
    cantos (`none`, `sm`, `md`, `lg`, `xl`, `full`); sombra (`none`, `sm`, `md`, `lg`).
  - **Layout** (props dos contêineres): `Section` com proporções `1`, `1-1`, `1-2`, `2-1`,
    `1-3`, `3-1`, `1-1-1`, `1-2-1` e `1-1-1-1` (o `2-1` aparece como "Conteúdo + barra lateral"),
    largura "contida" ou "total", espaçamento entre colunas; `Grid` com 1 a 4 colunas por
    tamanho de tela.
  - **Por tamanho de tela** (FR-010b): `responsive.hide` com `mobile`, `tablet` e `desktop`;
    `Section` com `stackOn` (`mobile`, `tablet` ou `never`; `never` só em layouts de até 2
    colunas, senão `content_invalid`, para que nada exija rolagem horizontal em 360 px) e
    `mobileOrder` (ordem das colunas quando empilhadas). Larguras de contêiner: celular < 640 px, tablet 640–1023 px, computador
    ≥ 1024 px. Valores de estilo por tamanho de tela (ex.: espaçamento diferente no celular) ficam
    fora da v1.
  - **Fora da v1** (Assumptions da spec): posicionamento livre, redimensionar colunas arrastando,
    `:hover`, animações, CSS livre.
  - **Aplicação**: só por classes (R4). No servidor, valor inválido ao gravar recusa
    (`content_invalid`); ao servir, é descartado.
- **Justificativa**: cobre a lista da FR-010 com escalas fechadas, que mantêm o site coeso e
  tornam o contraste verificável. A cor livre atende a D2 sem abrir CSS livre.
- **Alternativas**: só paleta (D2 escolheu a cor livre); valores livres de espaçamento em px
  (incoerência visual e validação mais difícil); estilos por tamanho de tela em todas as
  propriedades (multiplica a interface e os testes sem pedido da spec).

## R24. Contraste: algoritmo e aplicação (D2, FR-010, FR-042)

- **Decisão**: verificação **bloqueante**, com a mesma função pura no servidor e na interface
  (`packages/shared/src/site/style/contrast.ts`):
  - **Algoritmo WCAG 2.x**: cada canal sRGB `c` (0–255) vira `s = c/255`, linearizado como
    `s ≤ 0,04045 ? s/12,92 : ((s + 0,055)/1,055)^2,4`; luminância relativa
    `L = 0,2126 R + 0,7152 G + 0,0722 B`; razão `(L1 + 0,05)/(L2 + 0,05)` com `L1 ≥ L2`. A
    comparação usa o valor **sem arredondar** (4,499 falha). A tela mostra o valor truncado com
    duas casas ("4,49:1").
  - **Mínimos**: 4,5:1 para texto normal; 3:1 para texto grande. "Grande" = tamanho do nó `xl`
    (24 px) ou maior. Negrito não reduz o mínimo (conservador); títulos dentro de um Texto contam
    como texto normal.
  - **Contraste não textual (WCAG 1.4.11)**: não há verificação bloqueante de 3:1 para o fundo
    do `Button` contra o fundo do pai nem para bordas. Justificativa: o `Button` é identificado
    pelo próprio rótulo, que passa pela verificação de texto (4,5:1, ou 3:1 se grande) contra o
    fundo efetivo do botão; pela WCAG (Understanding 1.4.11), um controle identificado pelo
    texto não exige contraste do limite. Bordas e sombras são decorativas (nenhum bloco depende
    delas para indicar estado ou função), e os indicadores de foco e de estado do site e do
    painel usam o anel de foco de duas cores do casco, fora do estilo do conteúdo. Se um bloco
    futuro usar borda ou fundo para indicar estado, ele entra no `textBearing`/contraste por
    regra própria no registro.
  - **Cores efetivas**: percorre a árvore levando o fundo e a cor de texto herdados. Fundo
    efetivo = o do próprio nó, senão o do ancestral mais próximo com fundo, senão `surface` do
    tema. Texto efetivo = a cor do próprio nó, senão a herdada, senão a cor "sobre" automática
    do fundo efetivo quando o fundo é token (`on-<token>`), senão `text` do tema. Tokens são
    resolvidos com o **tema publicado**.
  - **Quais nós**: os que exibem texto visível, pelo predicado `textBearing(node)` do registro
    de cada tipo (não por lista fixa no `contrast.ts`). Na v1: Text, Button, Table, LinkBar,
    SiteLogo com nome, FooterContacts, Directory e **Image com legenda** (`caption` não vazia).
    Um teste do registro falha se um tipo renderiza texto visível com as props de exemplo e não
    está marcado (blocks.md, "Contraste"). Links dentro de texto herdam a cor do texto e são sublinhados,
    então não há par separado. O Botão usa o próprio fundo (padrão `primary` com `on-primary`).
  - **Fundo com imagem**: o contraste de uma foto não é calculável. Se um nó com imagem de fundo
    tem texto (nele ou nos descendentes sem fundo próprio), o **véu é obrigatório** (P18), e o
    contraste é conferido no **pior caso**: o véu de cor `C` e opacidade `a` composto sobre um
    pixel preto e sobre um pixel branco (`a·C + (1−a)·P`); os dois resultados precisam passar.
  - **Cores "sobre" automáticas**: para cada cor do tema, `on-<token>` é branco ou preto, o que
    der maior contraste. Para qualquer cor, a melhor entre branco e preto dá pelo menos 4,58:1
    (calculado), então a cor automática sempre passa.
  - **Onde bloqueia**:
    - **interface**: a mudança não é aplicada (R22);
    - **gravação do rascunho** (manual e automática), **publicação**, **restauração de versão**,
      **seção salva** e **modelo**: `400 validation/contrast_insufficient`, com `fields` de
      `{ path, ratio, minimum, foreground, background }`;
    - **publicação do tema**: o novo tema é aplicado em todos os documentos guardados que
      seriam afetados (rascunhos e versão publicada atual de páginas, cabeçalho e rodapé, seções
      salvas e modelos; o histórico não entra). Se algum par falha, a publicação é recusada com a lista
      ("Página Serviços, bloco Texto 'Horários': 3,9:1, mínimo 4,5:1"). `POST
      /site/globals/theme/check` (`site.layout: publish`) faz a mesma verificação sem publicar.
      O próprio tema também precisa passar: `text` sobre `surface` e sobre `surface-alt`, e
      `primary` sobre `surface` (usado em links de navegação e contornos), todos ≥ 4,5:1.
      - **Fora da transação de escrita**: a verificação pesada (ler, migrar, validar e conferir
        cada documento) roda numa leitura (WAL: não bloqueia quem salva) e anota, de cada
        documento verificado, a marca de mudança (`draft_rev` das páginas e globais, `version`
        das seções e modelos; versões publicadas são imutáveis). Depois, a transação de
        publicação confere numa consulta por tabela se alguma marca mudou ou se surgiu documento
        novo, e só esses são verificados de novo lá dentro. A transação fica curta e não trava os
        salvamentos automáticos.
      - **O que a resposta mostra** (FR-032 e privacidade das seções pessoais): os problemas
        trazem `doc: { kind, id, title }` só para documentos que quem pede pode ver (páginas no
        alcance e nas áreas dele pelo `authz.filter`, globais com `view`, seções compartilhadas,
        seções pessoais dele e modelos). Os demais aparecem agregados, sem id, título nem caminho
        (`{ hidden: { pages: 3, personalSections: [{ owner: "Maria Souza", count: 1 }] } }` →
        "3 páginas de outras áreas e 1 seção pessoal de Maria Souza também têm problemas"; só o
        nome de exibição da dona, para que ela seja avisada). A recusa continua valendo. Ver a
        P20 (aprovada, opção (a)).
- **Justificativa**: a D2 pede bloqueio no servidor e na interface. Uma função só evita
  divergência. Bloquear a publicação do tema em vez de deixar documentos inválidos impede o
  impasse de um rascunho que deixaria de poder ser salvo depois da troca de tema. O pior caso do
  véu torna a regra determinística sem analisar pixels.
- **Alternativas**: só avisar (a D2 pede bloqueio); APCA (ainda não é norma da WCAG 2.2);
  analisar a imagem de fundo no servidor (exigiria decodificar pixels, o que a Constituição II e
  o orçamento de memória evitam); permitir texto sobre imagem sem véu com "responsabilidade do
  editor" (fere a FR-042).

## R25. Salvamento automático e sessões de edição (FR-017a, FR-035)

- **Decisão** (P14 aprovada com alteração):
  - **No navegador** (`autosave/useAutosave.ts`, para páginas, menu, cabeçalho, rodapé e tema):
    quando há alterações não salvas, salva a cada **30 s** de edição; também salva ao sair do
    editor (troca de rota no painel, `visibilitychange` para `hidden`, `pagehide`). Na saída por
    fechamento da aba, usa `fetch` com `keepalive` (que aceita o cabeçalho CSRF) quando o corpo
    tem até 60 KiB; acima disso, o navegador não garante o envio, então vale a cópia local
    (abaixo), que sobrevive ao fechamento da aba, e o aviso `beforeunload` de alterações não
    salvas. Não salva enquanto um salvamento anterior está em andamento, e nunca publica.
  - **Cópia local das alterações não salvas** (`autosave/draft-storage.ts`, FR-017a, decisão da
    análise 2): fica no **`localStorage`** do painel, com a chave
    `nexhub.draft.<userId>.<kind>.<id|key>` (documento e pessoa) e o valor `{ version, savedAt,
    doc }` (`version` = versão de base no servidor). É gravada a cada mudança do modelo, com
    espera de 1 s, e de forma síncrona em `pagehide` e `beforeunload`. É apagada quando o
    servidor confirma um salvamento cujo conteúdo é igual ao da cópia, quando a pessoa descarta a
    recuperação, ao sair da conta (o `logout` do painel apaga todas as chaves `nexhub.draft.*`) e
    ao entrar com outra conta no mesmo navegador (apaga as chaves de outro `userId`). Cópias com
    mais de 7 dias são descartadas ao abrir o editor. Ao reabrir o documento, se há cópia mais
    nova que o rascunho do servidor, o editor oferece "Recuperar alterações não salvas". Se a
    cota acabar (`QuotaExceededError`), o editor avisa que a cópia local não pôde ser guardada e
    mantém o aviso `beforeunload`.
    - **Por que `localStorage`, e não IndexedDB**: a gravação é síncrona, então termina dentro de
      `pagehide`/`beforeunload`, quando a aba está fechando; o IndexedDB é assíncrono e a
      transação pode não terminar antes de a aba fechar. O documento tem no máximo 1 MiB de JSON,
      dentro da cota de cerca de 5 MiB por origem; o painel guarda só os documentos com
      alterações não salvas. O `sessionStorage` (desenho anterior) é apagado ao fechar a aba e
      não cumpria a FR-017a.
    - **Privacidade**: só o painel (sessão `panel`, sob as faixas de IP) grava essas chaves; o
      casco público não as lê (R16). A limpeza no `logout` e na troca de conta protege máquinas
      compartilhadas; quem fecha o navegador sem sair deixa a cópia até a próxima entrada nesse
      navegador, o mesmo risco do rascunho aberto na tela.
  - **No servidor**: `PUT …/draft` com `{ …, version, autosave: true }`, mesma validação da
    gravação manual (R5, inclusive contraste) e mesmo controle de versão. Campos obrigatórios
    vazios viram aviso `incomplete`, nunca recusa.
  - **Conflito**: `409 version_mismatch` num salvamento automático **para** o salvamento
    automático e mostra o aviso "Outra pessoa (ou outra aba) salvou esta página. Recarregue para
    ver a versão atual; suas alterações ficam guardadas neste navegador." com a ação
    "Recarregar". A cópia das alterações fica no `localStorage` e, ao reabrir o documento, o
    editor oferece "Recuperar alterações não salvas": a cópia local substitui o rascunho no
    editor, com o aviso de que vai sobrescrever o que a outra pessoa salvou, e só é gravada
    quando a pessoa confirma. Não há mesclagem automática.
  - **Contraste recusado num salvamento automático** (o tema foi publicado enquanto a pessoa
    editava): o editor confere o contraste com o tema publicado que recebeu ao abrir o documento
    (as leituras para edição trazem `theme: { versionId, doc }`, api.md), e cada `PUT …/draft`
    envia `themeVersionId`. Se o tema publicado mudou, a resposta (de sucesso ou o `400
    contrast_insufficient`) traz o `theme` atual. O `useAutosave` então: troca o tema do editor
    e recalcula o contraste de todos os nós; num `400` de contraste, **pausa** os salvamentos
    automáticos (não repete a cada 30 s), mantém a cópia no `localStorage`, marca os nós em
    falha na Estrutura e no canvas ("Contraste insuficiente com o tema atual") e mostra o aviso
    "O tema do site mudou e N blocos ficaram com contraste insuficiente. Ajuste-os para voltar a
    salvar." com a ação "Ir para o primeiro". Os salvamentos voltam sozinhos quando a
    verificação local passa de novo. O Salvar manual continua disponível e recebe o mesmo `400`
    enquanto houver falha. Não há `409` próprio para tema: o contraste já é a regra que importa.
  - **Sessão de edição** (tabela `site_edit_sessions`, data-model): agrupa os salvamentos
    automáticos de uma pessoa num documento. Uma sessão está **aberta** enquanto não foi
    encerrada, o último salvamento tem menos de 30 min **e** ela começou há menos de **8 h**
    (duração máxima). Ela é encerrada por: publicação, envio para revisão, devolução,
    restauração ou exclusão do documento (de qualquer pessoa); um **Salvar** manual da mesma
    pessoa; 30 min sem salvamento (`inactivity`); 8 h de duração (`max_duration`); ou um
    salvamento automático que muda **área, endereço ou "somente com login"** da página
    (`metadata`). O encerramento por tempo é gravado (`closed_at`, `close_reason`) pelo próximo
    salvamento da mesma pessoa no documento, **antes** de abrir a sessão nova, e pelo job diário
    para as que ninguém retomou; assim existe no máximo uma sessão com `closed_at IS NULL` por
    documento e pessoa (índice único parcial).
  - **Auditoria**: o **primeiro** salvamento automático de uma sessão grava o evento de
    alteração (`site.page.update`, `site.<chave>.update`) com `{ slug?, rev, sessao, origem:
    "auto" }`; os seguintes da mesma sessão não gravam evento e só atualizam a sessão (última
    revisão, quantidade de salvamentos). Cada **Salvar** manual grava o próprio evento
    (`origem: "manual"`), como antes, e encerra a sessão aberta. Assim a FR-035 vale à letra:
    exatamente um evento por sessão de salvamentos automáticos e um por gravação manual.
    - **Mudanças sensíveis nunca ficam sem evento**: um salvamento automático que muda área,
      endereço ou "somente com login" encerra a sessão aberta (`metadata`) e abre outra, cujo
      evento traz `campos` com `{ de, para }` desses campos. Mudar a área tira a página do
      alcance de outros perfis (FR-032), por isso precisa de rastro próprio.
    - **Janela sem evento limitada**: com a duração máxima de 8 h, quem só usa o salvamento
      automático gera pelo menos um evento a cada 8 h de edição, sempre em nome de quem edita.
    - **O que a auditoria imutável não guarda** (aceito pela FR-035 emendada, P19 aprovada): a
      quantidade de salvamentos e a última revisão de cada sessão ficam só em
      `site_edit_sessions` (mutável, 180 dias). O conteúdo do rascunho nunca foi auditado (nem no
      Salvar manual, FR-035 "sem o conteúdo inteiro"), e o `rev` publicado entra no evento de
      publicação. Gravar um evento também no encerramento daria dois eventos por sessão e
      exigiria emendar a FR-035.
  - **Retenção**: um job diário encerra as sessões vencidas (`inactivity`, `max_duration`) e
    apaga as encerradas há mais de 180 dias (o evento de auditoria continua).
- **Justificativa**: gravar o evento no início da sessão o torna imediato e à prova de queda do
  servidor, sem reescrever eventos de auditoria (que são imutáveis na 001). O limite de 60 KiB do
  `keepalive` é do navegador; a cópia local no `localStorage` cobre o resto, inclusive depois de
  fechar a aba.
- **Alternativas**: evento no encerramento da sessão (perde o evento se o servidor cair e atrasa
  a trilha); um evento por salvamento automático (fere a FR-035 emendada); `sendBeacon` (não
  envia o cabeçalho CSRF); identificador de sessão vindo do navegador (o servidor deve decidir o
  agrupamento).

## R26. Tema global (FR-010d)

- **Decisão**:
  - O tema é mais uma chave dos globais (`theme`), com o **mesmo fluxo** de cabeçalho e rodapé:
    rascunho, pré-visualização, publicação atômica, 50 versões, restauração e salvamento
    automático. Permissão `site.layout`.
  - **Formato** (`ThemeDoc` v1, em [contracts/blocks.md](contracts/blocks.md)): seis cores
    (`primary`, `secondary`, `accent`, `surface`, `surface-alt`, `text`) em `#rrggbb`; fonte
    (`inter` ou `system`, P17); cantos (`none`, `small`, `medium`, `large`), que escalam os
    tokens de raio; espaçamento base (`compact`, `normal`, `relaxed`), que escala os tokens de
    espaçamento.
  - **Folha do tema**: variáveis em `.nx-site` (não em `:root`), então o tema em rascunho pode ser
    aplicado só ao canvas ou à prévia, sem afetar o painel. Gerada pelo mesmo gerador, com as
    mesmas regras de descarte (R4). Entra na **etapa 1** com a semente (`generateThemeCss`,
    `/site-css/theme-…` e `styles.theme` de `/public/chrome`), porque as folhas de nós dependem
    das variáveis dela; a etapa 2 acrescenta o editor do tema, o rascunho, a publicação, o
    histórico e a verificação global de contraste.
  - **Fontes**: só as que já vêm no build e são servidas por `'self'` (`font-src 'self'`). Inter
    já está no casco; "Fonte do sistema" não baixa nada. Nenhuma fonte externa.
  - **Semente**: a identidade Nexhub atual (`apps/web/src/styles/index.css`): `primary`
    `#3a3fb8`, `secondary` `#1b1d5c`, `accent` `#22ccee`, `surface` `#ffffff`, `surface-alt`
    `#f4f6fb`, `text` `#141634`, fonte Inter, cantos `medium`, espaçamento `normal`. Contrastes
    calculados: `text` sobre `surface` 17,59:1, sobre `surface-alt` 16,26:1; `primary` sobre
    `surface` 8,13:1.
  - **Publicar** verifica o contraste em todos os documentos guardados (R24).
  - **Editor do tema** (etapa 2): formulário com os campos acima, uma página de amostra (texto,
    botões, seções com cada cor) renderizada com o tema em rascunho, e o botão "Verificar
    contraste".
- **Justificativa**: reaproveita versões, histórico, auditoria e permissões dos globais. Escopo
  por classe permite a prévia sem iframe.
- **Alternativas**: tabela própria de tema (duplicaria o fluxo de versões); tema como props do
  documento raiz de cada página (o tema é do site, não da página); fontes do Google (proibidas
  pela CSP e pela privacidade).

## R27. Seções salvas e modelos de página (FR-010c)

- **Decisão**:
  - **Seção salva**: documento com `scope: "section"` cuja raiz é **exatamente um** nó `Section`
    (com os descendentes). Tabela `site_sections` (nome, descrição, dono, compartilhada ou
    pessoal, documento, `version`). Criada a partir do menu "Ações" de uma seção no editor
    ("Salvar como seção salva").
  - **Inserir** uma seção salva é uma **cópia independente**: o editor recebe o documento
    (migrado), gera **ids novos** para todos os nós (`cloneWithNewIds`) e insere como qualquer
    bloco. Mudar a cópia não muda a seção salva nem as outras páginas, e mudar a seção salva não
    muda as páginas que já a usaram (US7-3).
  - **Modelo de página**: documento com `scope: "page"` em `site_templates` (nome, descrição,
    documento, `version`). "Nova página" oferece "Página em branco" e os modelos; criar a partir
    de um modelo copia o documento com ids novos no servidor. A migração semeia "Página de
    serviço" (seção de título, seção 2-1 com texto e barra de links, seção de contatos).
  - **Gestão**: seções pessoais pela dona; compartilhadas e modelos por `site.layout: edit`
    (R14). Sem histórico de versões (YAGNI); edição com `version` e `409`.
  - **Validação**: as mesmas de rascunho (R5) e o contraste (R24). Imagens usadas por seções e
    modelos entram em `site_refs`, então a limpeza não as apaga.
  - **Limites**: até 200 seções salvas pessoais por pessoa, 500 pessoais no total da instalação e
    500 compartilhadas; até 100 modelos. Mudar `shared` conta como criar no grupo de destino.
- **Justificativa**: a cópia independente é o que a US7-3 pede e evita o problema de
  "componente global" que muda várias páginas sem publicação.
- **Alternativas**: seções vinculadas (instâncias que mudam juntas: fere a US7-3 e o fluxo de
  publicação por página); modelos como páginas marcadas (misturaria modelos na lista de páginas e
  nas permissões de página).

## R28. Riscos conhecidos e mitigação

| Risco | Efeito | Mitigação |
|---|---|---|
| Estimativa otimista (os dois avaliadores apontaram) | atraso da fase | entrega em duas etapas com aceite próprio (e2e de CSP, teclado e axe); folga de 20 % registrada no plano |
| `@dnd-kit/*` 0.x, com versões a cada ~2 semanas | quebra ao atualizar | versão exata e `overrides`; adaptador único; e2e como contrato; atualização só deliberada |
| Defeitos do protótipo: soltar em coluna vazia, anúncio final | arrasto errado e anúncio confuso | detector de colisão próprio e anúncios do nosso modelo (R9, R22); testes de regressão |
| Código próprio do editor (≈ 4–6 mil linhas) para manter | custo contínuo | modelo puro testado, componentes pequenos, sem biblioteca de estado |
| ProseMirror direto ainda não medido sob a CSP real | violação inesperada | **Resolvido (T065, 2026-12-05)**: medido no repositório, 0 violações no Chromium e no Firefox (decisão abaixo); o e2e `editor-csp` segue como contrato |
| Consultas de contêiner (`@container`) | navegador antigo sem suporte | navegadores evergreen são o alvo da 001 (Chrome 105+, Firefox 110+, Safari 16+) |
| Troca de tema recusada por contraste em muitos documentos | atrito para quem cuida do tema | "Verificar contraste" antes de publicar, com a lista de onde corrigir |
| `keepalive` com teto de 64 KiB no navegador (usado só até 60 KiB, R25) | perder o último salvamento ao fechar a aba com documento grande | cópia no `localStorage` (sobrevive ao fechamento da aba), aviso `beforeunload` e "Recuperar alterações não salvas" (FR-017a) |
| Canvas com 200 nós e 4 níveis | lentidão ao arrastar | memorização por identidade; meta de desempenho no plano; medição no e2e |

### Decisão: ProseMirror direto × TipTap 3.35.1 (T065, 2026-12-05)

- **Decisão**: **ProseMirror direto** (os 8 pacotes `prosemirror-*` de R6, versões exatas). O
  TipTap 3.35.1 fica descartado; a tabela "Primary Dependencies" e o Constitution Check VI do
  plan.md e as listas de pacotes de T002, T003, T005 e T170 não mudam.
- **Medição no repositório** (spike `editor/spike/CspProbe.tsx`, rota `#/admin/site/sonda-csp`,
  com o `DndRoot` mínimo e o `RichTextField` mínimo; `apps/server/test/e2e/editor-csp.spec.ts`
  contra o servidor real instalado pelo `setup.mjs`, CSP global sem mudança):
  - Chromium e Firefox: **0 `securitypolicyviolation`** e 0 mensagens de CSP no console na carga
    da tela, no arrasto com mouse, no arrasto com teclado e na digitação com negrito (Ctrl+B),
    itálico (barra), novo parágrafo e desfazer no campo; repetido 3 vezes em cada navegador;
  - durante o arrasto com mouse, as regras do `StyleInjector` entram num `<style>` **com** o
    nonce da resposta (o e2e confere), o que confirma o caminho do nonce nativo (R3);
  - casos negativos no painel e no site: `<style>` por `innerHTML` e `setAttribute("style")`
    continuam bloqueados (`style-src-elem` e `style-src-attr`) e o estilo não se aplica;
    nenhuma resposta tem CSP com `'unsafe-inline'`;
  - orçamento do construtor (`bundle.test.ts`): dnd-kit + ProseMirror + spike ≈ **105 KB** gzip
    (JS 104,4 KB + CSS 0,4 KB), contra o teto de 250 KB.
- **Achado do spike (corrigido)**: a primeira medição acusou uma violação de `script-src`
  (`eval`) já na carga do painel, que **não vinha** do dnd-kit nem do ProseMirror: o Zod 4, ao
  criar cada esquema de objeto, testa `Function("")` para decidir se compila o validador (JIT).
  A correção é desligar o JIT no painel (`z.config({ jitless: true })` em
  `packages/shared/src/schemas/zod-config.ts`, primeiro import de `apps/web/src/admin/index.tsx`,
  antes de qualquer esquema ser criado). O servidor não importa o módulo e mantém o JIT. A CSP
  não ganhou `'unsafe-eval'`.
- **Por que não o TipTap**: o resultado sob a CSP é o mesmo (0 violações), então o critério de
  desempate de R6 vale: uma camada a mais (≈ 13 pacotes, com os mesmos `prosemirror-*` dentro
  de `@tiptap/pm`) sem ganho de segurança nem de tamanho para o esquema pequeno da AST.
- **Atenção para as próximas tarefas**: o teste estático `no-inline-style.test.ts` olha os
  chunks com código do editor e o que eles importam estaticamente. Importar `admin/modules/
  common.tsx` ou `ui/index.ts` no editor traz junto o chunk com a Radix (`@radix-ui/react-select`
  usa `dangerouslySetInnerHTML` num `<style nonce>`), fora das exceções registradas de terceiros;
  o spike evitou esses imports. Quando o editor precisar desses componentes, a exceção (ou a
  divisão do chunk) tem de ser decidida e registrada no teste e em contracts/blocks.md.

## Pendências do responsável

| # | Decisão | Situação |
|---|---|---|
| P1–P5 | Carimbador de nonce, canvas do Puck em iframe, troca dos textos do dnd-kit no build, Outline do Puck trocado pela Estrutura, canvas fora da porta do axe | **Substituídas pela D1 (2026-12-04).** Eram específicas do Puck. As decisões equivalentes do editor próprio estão em R3 (nonce nativo do `StyleInjector`, sem iframe), R9 (teclado no canvas e Estrutura, canvas dentro da porta do axe) e R10 (textos pt-BR pela configuração do plugin) |
| P6 | Texto como AST JSON, sem listas aninhadas, sublinhado, tachado, citação, código nem alinhamento por trecho | **Aprovado (2026-12-04)** (R6) |
| P7 | Tabela com um link por célula, cabeçalho de linha opcional (desligado) e colar do Excel | **Aprovado (2026-12-04)** (R7) |
| P8 | Link interno gravado pelo id da página e omitido no site quando o destino não está disponível | **Aprovado (2026-12-04)** (R8) |
| P9 | Imagens: EXIF e GPS removidos, animações recusadas, 8.192 px e 40 MP, redução no navegador só acima de 2.560 px, carência de 30 dias, `publicFiles` com `lookup` que recebe a sessão, acesso pelo uso | **Aprovado (2026-12-04)** (R11, R12) |
| P10 | Login do site fora das faixas de IP, canal de sessão próprio, chave `s:`, cota de 10 na fila, login desligado sem demanda, Administrador recusado no site, troca de senha pelo site só a obrigatória | **Aprovado (2026-12-04)** (R15) |
| P11 | Título e "somente com login" só valem ao publicar | **Aprovado (2026-12-04)** (R13) |
| P12 | `delete: all` ao Editor em páginas e no diretório | **Aprovado (2026-12-04)**; FR-034 emendada (R14) |
| P13 | Visibilidade dos campos só pelo Administrador; sigla e nome únicos; categoria desconhecida do CSV criada automaticamente | **Aprovado (2026-12-04)** (R14, R17, R18) |
| P14 | Salvamento automático | **Aprovado com alteração (2026-12-04)**: no servidor, a cada 30 s de edição com alterações e ao sair, um evento de auditoria por sessão de edição, com controle de versão (FR-017a, R25) |
| P15 | Um evento de auditoria por importação CSV | **Aprovado (2026-12-04)**; FR-035 e SC-008 emendadas (R18) |
| **P16** (**aprovado 2026-12-04**) | **Emenda 1.0.3 → 1.1.0 da constituição** (publicada como PATCH 1.0.4 e reclassificada como MINOR na 2ª análise): no Princípio IV, "construtor visual (Puck)" passa a "construtor visual próprio do painel"; em Restrições Técnicas, "Construtor visual: Puck (licença MIT)" passa a "Construtor visual: editor próprio (React) sobre `@dnd-kit` (licença MIT), com versões exatas". Nenhum princípio muda de sentido | **Aprovado (2026-12-04).** Recomendação aceita: aprovar como PATCH. A Governança exige proposta escrita e aprovação; sem ela, a constituição continua citando uma ferramenta que a D1 descartou (plan.md, gate 1) |
| **P17** (**aprovado 2026-12-04**) | Fontes oferecidas pelo tema: **Inter** (já no casco, padrão) e **"Fonte do sistema"** (sem download). Nenhuma fonte externa; outras fontes só embarcadas no build em fase futura | **Aprovado (2026-12-04).** Recomendação aceita: aprovar. Cada fonte embarcada soma ~25–50 KB à primeira visita (SC-005) e precisa vir de `'self'` (R26) |
| **P18** (**aprovado 2026-12-04**) | Texto sobre imagem de fundo **exige véu** (camada de cor do tema ou livre, com opacidade 60, 75 ou 90 %), com o contraste conferido no pior caso (pixel preto e pixel branco). O véu com cor do tema acompanha a publicação do tema (variável da folha do tema); o com cor livre é fixo | **Aprovado (2026-12-04).** Recomendação aceita: aprovar. É a única forma determinística de bloquear contraste insuficiente sobre fotos (R24); sem véu, só imagens sem texto por cima |
| **P19** (**aprovado 2026-12-04**) | Definição da **sessão de edição** para a auditoria: termina com 30 min sem salvamento, com **8 h de duração**, com publicação, envio, devolução, restauração ou exclusão, com um Salvar manual, ou com um salvamento automático que muda **área, endereço ou "somente com login"** (que abre sessão nova com evento próprio e `campos`); o evento é gravado no primeiro salvamento automático da sessão; cada Salvar manual continua gerando o próprio evento. A quantidade de salvamentos e a última revisão de cada sessão ficam só na tabela de sessões (180 dias), não na auditoria imutável | **Aprovado (2026-12-04).** Recomendação aceita: aprovar. Detalha a FR-017a e a FR-035 sem mudar o texto delas (R25); depois emendadas na análise de 2026-12-04 (definição curta da sessão de edição na FR-017a). Alternativa mais rastreável: um evento também no encerramento da sessão, com `{ ultimaRev, salvamentos }`, o que exige emendar a FR-035 (dois eventos por sessão) |
| **P20** (**aprovado 2026-12-04**) | **Documentos que o responsável pelo tema não vê** e que bloqueiam a publicação do tema: páginas de outras áreas e seções salvas pessoais de outras pessoas entram na verificação global (invariante 6), mas a resposta só os mostra agregados ("3 páginas de outras áreas e 1 seção pessoal de outra pessoa"). Quem publica o tema pode ficar travado por um documento que não consegue abrir nem corrigir (por exemplo, a seção pessoal de um usuário excluído) | **Aprovado (2026-12-04), opção (a).** Recomendação aceita: (a) manter o bloqueio (invariante 6) e a resposta agregada, como está nos artefatos; o Administrador, que tem `all` em páginas, vê as páginas de todas as áreas, e o agregado diz quantas seções pessoais e de quem é cada uma (nome de exibição da dona), para a pessoa ser avisada. Alternativa (b): seções pessoais não bloqueiam o tema; ficam marcadas "precisa de ajuste" e só podem ser inseridas depois de corrigidas (a gravação da página já confere o contraste), o que exige mudar a invariante 6 e o data-model. Seção pessoal de usuário excluído continua sendo o risco do dono órfão (plan.md, riscos) |
