# Implementation Plan: Construtor Visual e Site Público

**Branch**: `002-site-builder` | **Date**: 2026-12-04 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-site-builder/spec.md`

**Note**: Este plano foi preenchido pelo `/speckit-plan` e revisado em 2026-12-04 depois das
decisões do responsável: **D1** (editor próprio sobre `@dnd-kit/react`; o Puck sai por completo;
CSP estrita sem nenhuma exceção), **D2** (cores do tema mais cor livre, com contraste
bloqueante) e **D3** (camada de liberdade na 002, em duas etapas). As decisões técnicas estão em
[research.md](research.md) (R1–R28). P6 a P15 foram aprovadas; P1 a P5 foram substituídas pela
D1. P16 a P20 foram **aprovadas em 2026-12-04** com a recomendação (P20 = opção (a)); lista no
fim do research. As decisões da análise de 2026-12-04 (MVP interno, limites de seções salvas,
FR-037b, Diretório na pasta neutra, cabeçalhos de `publicFiles`) e as da segunda análise (mínimo
da US5 e da US6 na US1, cópia local no `localStorage`, `stackOn: "never"` só até 2 colunas,
`content_limits` para a `Grid`) estão em spec.md, "Clarifications".

## Summary

A fase troca o site público provisório por um site montado no painel. As páginas ficam em `#/`
e `#/p/<endereço>` e são montadas num **construtor próprio**: um editor React nosso, com o
`@dnd-kit` (versão exata, isolado num adaptador) só como motor de arrastar e soltar. O documento
é uma **árvore de nós em formato nosso**, validada por Zod no servidor, com lista fechada de
blocos (seção com colunas, grade, texto, imagem, botão, tabela, barra de links, logo, rodapé e
contatos, diretório). Menu, cabeçalho, rodapé e **tema** são globais, com rascunho, publicação e
histórico. O diretório de departamentos e sistemas tem busca, visibilidade por campo e CSV. A
fase também traz revisão, publicação atômica, histórico de 50 versões, **salvamento automático
no servidor**, imagens próprias e login no site para páginas "somente com login".

A **camada de liberdade** (FR-010 a FR-010e) dá a cada nó estilos por tokens do tema e cor livre
`#RRGGBB`, com **contraste bloqueante** (4,5:1; 3:1 para texto grande) na interface e no
servidor; opções por tamanho de tela (ocultar, empilhar, ordem) com prévia em três larguras;
seções salvas, modelos de página e tema global.

A abordagem técnica cumpre a constituição **com duas exceções justificadas na Complexity Tracking (isenção do token CSRF no login do site; bloco Diretório na pasta neutra)**:

1. **CSP**: a política global não muda e não ganha exceção por rota. O `StyleInjector` do
   dnd-kit recebe o nonce da resposta pela opção nativa; o canvas usa um único `<style nonce>`
   com o CSS do mesmo gerador do servidor; o site público não tem nenhum `style=""` nem
   `<style>` (R3).
2. **Aparência sem CSS livre**: o servidor valida cada valor de estilo e gera classes `.nx-…` e
   variáveis do tema em folhas versionadas servidas por `'self'` (`/site-css/…`, cache imutável
   por hash). Valor desconhecido é descartado, nunca escapado; o gerador tem fuzz (R4, R23).
3. **Bundle**: o site público tem renderizador próprio e não carrega nada do editor; o
   construtor é um `lazy()` no painel (R4).
4. **Acessibilidade e pt-BR nativos**: painel Estrutura em árvore ARIA com comandos de teclado
   para tudo o que o arrastar faz, arrasto por teclado no canvas com anúncios em pt-BR, e axe
   incluindo o canvas (R9, R10, R22).

São dois módulos novos de servidor, `site` e `directory` (R1), com tabelas STRICT, auditoria
completa e integração ao backup da 001 (R19). O login do site usa canal de sessão próprio que
não abre o painel e não aceita contas de Administrador (R15).

## Technical Context

**Language/Version**: TypeScript (`strict`) sobre Node.js 26 LTS (`engines >= 26`), igual à 001.

**Primary Dependencies**:

- **Mantidas da 001**: Hono 4.13.23 + @hono/node-server 2.1.11; Zod 4.x; React 19.3; Vite 8;
  Tailwind CSS 4 (inclusive as variantes de contêiner, nativas na v4); Radix UI e lucide-react
  (só no painel); `get-nonce` 1.0.1; service worker próprio.
- **Novas, só em `apps/web`, só no chunk do construtor** (nada novo no servidor nem no site
  público). Justificativa completa em [research.md](research.md) R2 e R6 (Constituição VI):

  | Pacote | Versão exata | O que resolve | Alternativa nativa considerada | Manutenção / licença |
  |---|---|---|---|---|
  | `@dnd-kit/react`, `@dnd-kit/dom`, `@dnd-kit/collision` | 0.5.3 | Arrastar e soltar com mouse e teclado, anúncios acessíveis e `StyleInjector` com nonce | DnD nativo do HTML5 (sem teclado nem anúncios; comportamento diferente entre navegadores) | Ativo (versão a cada ~2 semanas, série 0.x) / MIT |
  | `prosemirror-model` 1.25.13, `prosemirror-state` 1.4.4, `prosemirror-view` 1.44.1, `prosemirror-transform` 1.12.8, `prosemirror-commands` 1.7.2, `prosemirror-keymap` 1.2.3, `prosemirror-history` 1.5.3, `prosemirror-schema-list` 1.6.1 | exatas | Campo de texto formatado (WYSIWYG) que grava a AST própria (R6) | `contenteditable` próprio (seleção, IME, colar e desfazer caros e frágeis) | Ativo, série 1.x estável / MIT |

  Transitivas (Constituição VI; nenhuma com binário nativo):

  | Pacote | Versão | O que resolve / por que entra | Alternativa nativa considerada | Manutenção / licença |
  |---|---|---|---|---|
  | `@dnd-kit/abstract`, `@dnd-kit/geometry`, `@dnd-kit/state` | 0.5.3, fixadas por `overrides` na raiz | Núcleo, geometria e estado do `@dnd-kit/dom`; fixadas para a série 0.x não mudar sem revisão | Nenhuma: são partes internas do dnd-kit escolhido acima | Ativo, mesmo repositório e ritmo do `@dnd-kit/*` / MIT |
  | `@preact/signals-core` | 1.14.5 | Reatividade interna do `@dnd-kit/state` | Nenhuma: dependência fixa do dnd-kit; o projeto não a usa direto | Ativo (equipe do Preact) / MIT |
  | `tslib` | 2.9.1 | Funções auxiliares do TypeScript compilado do dnd-kit | Nenhuma: gerada pelo compilador do pacote | Ativo (Microsoft) / 0BSD |
  | `orderedmap`, `rope-sequence`, `w3c-keyname` | 2.1.1, 1.3.4, 2.2.8 | Estruturas e nomes de teclas internos do ProseMirror | Nenhuma: partes do ProseMirror escolhido acima | Mesmo mantenedor do ProseMirror, estáveis / MIT |
- **Saem do plano**: `@puckeditor/core`, `@puckeditor/cli` (e o `overrides` dele), `@tiptap/*`,
  `happy-dom`, o carimbador de nonce e o plugin de build `puck-a11y`.
- **Sem dependência nova no servidor**. O parser e o saneador de imagens (R11), o leitor de CSV
  (R18), o gerador de CSS e o cálculo de contraste (R4, R24) são próprios, em JS puro; os dois
  últimos ficam no `shared` e servem ao servidor e ao editor.

**Storage**: SQLite via `node:sqlite` (WAL), no mesmo `data/db/app.sqlite`. Tabelas `site_*`
(inclusive `site_sections`, `site_templates` e `site_edit_sessions`) e `directory_*`, todas
STRICT ([data-model.md](data-model.md)). O tema é a chave `theme` de `site_globals`. As folhas de
estilo não são gravadas (geradas das versões). As imagens ficam em
`NEXHUB_DATA_DIR/uploads/site/<sha256>.<ext>`, que já está no backup. Nova variável
`NEXHUB_IMAGE_MAX_BYTES` (padrão 5 MiB, faixa de 1 a 20 MiB).

**Testing**:

- Vitest no `shared`: esquema de nós, limites, operações de árvore (com testes de propriedade),
  migrações, conversão ProseMirror ⇄ AST, contraste (vetores da WCAG) e **gerador de CSS com
  fuzz** de 20.000 documentos contra a gramática fechada.
- Vitest no servidor: serviços de página, revisão, versões, limites, contraste ao gravar,
  publicar, restaurar e publicar o tema; seções salvas e modelos; sessões de edição e auditoria;
  produção das folhas; validação recursiva com casos hostis (SC-007); imagens; CSV; visibilidade;
  canal da sessão. Varredura de autorização, `audit-coverage` e ida e volta do backup.
- Vitest no web: modelo do editor (comandos, histórico, foco), `renderDoc`, registros coerentes,
  teste estático contra `style`/`innerHTML`/variantes de janela, `bundle.test.ts` com os dois
  orçamentos.
- Playwright contra o servidor real, no Chromium: site, login, CSV, **editor sob a CSP real**,
  **roteiros só com teclado** (Estrutura e canvas), soltar em coluna vazia, anúncio final,
  salvamento automático e conflito, contraste, tema, seções, modelos, responsivo e a soma da
  primeira visita (≤ 500 KiB). Um segundo projeto, `firefox`, roda só `editor-csp`,
  `editor-keyboard` e `editor-dnd` (onde o comportamento depende do navegador), para limitar o
  tempo de CI (research R21).
- axe `wcag22aa` no site e no construtor **com o canvas**, nas três larguras (Chromium).
- Roteiro manual com NVDA ao fim de cada etapa.

**Target Platform**: igual à 001: Windows Server 2019+ e Linux x64/arm64; navegadores evergreen
com consultas de contêiner (Chrome 105+, Firefox 110+, Safari 16+; Chromium em todo o e2e e
Firefox nos roteiros do editor no CI, Safari só no roteiro manual).

**Project Type**: aplicação web (servidor + SPA) no monorepo da 001, com os mesmos três pacotes.

**Performance Goals**:

- **SC-005**: páginas de referência (inicial da semente em `#/` e página de referência "todos os
  blocos") completas em < 2 s (medida no e2e com cache limpo e rede emulada pelo CDP do
  Chromium: 10 Mbit/s e 20 ms de RTT; "completa" = evento `load` com as imagens do conteúdo
  (`/media/site/*`) fora da medida, bloqueadas no e2e, mais 500 ms sem requisição pendente); primeira visita a `#/` ≤ 500 KiB
  sem as imagens de conteúdo, **medida no e2e** (soma de HTML, JS, CSS, fontes, JSON e folhas
  transferidos com cache limpo). Orçamentos verificados no `bundle.test.ts`: JS + CSS gzip do
  casco público ≤ **150 KB**, **sem** as fontes (hoje ≈ 78 KB; protótipo do renderizador:
  +0,4 KB; folga ≈ 72 KB); fontes `woff2` ≤ 60 KB (Inter hoje ≈ 48 KB, o que dá os ≈ 126 KB
  citados antes). O Zod não entra no casco público (R4, R8).
- **Folhas geradas**: tema ≤ 4 KiB; folha de nós de uma página comum estimada em < 5 KB (estimativa
  informativa, não verificada: medido 1,8 KB para 300 blocos estilizados), limite duro 128 KiB; geração < 5 ms para 200 nós (medido: 0,29 ms para 300).
  Três folhas pequenas por página, com cache imutável.
- **Construtor**: chunks somados ≤ **250 KB** gzip (estimativa ≈ 170–190 KB: dnd-kit e editor
  do protótipo 39,7 KB medidos; ProseMirror ≈ 66 KB medidos; código do editor ≈ 60–80 KB);
  abrir uma página de 200 nós em < 1 s; cada comando da Estrutura ou mudança de campo com o
  canvas atualizado em < 50 ms (p95) com 200 nós.
- **Salvamento automático**: `PUT …/draft` < 300 ms (p95) para documentos até 256 KiB, a cada
  30 s no máximo por pessoa e documento.
- **Publicar o tema**: verificação de contraste no **pior caso da escala** (2 × 200 páginas,
  que é o dimensionamento e não um teto do serviço, mais 4 globais e os tetos de 100 modelos,
  500 seções compartilhadas e 500 pessoais ≈ 1.500 documentos; medida
  com documentos de 200 nós, 10 % deles perto de 1 MiB) < 5 s, **fora** da transação de
  escrita; a reconferência dentro da transação (só os documentos que mudaram) < 50 ms, para não
  travar os salvamentos automáticos (R24).
- **SC-004**: busca do diretório < 500 ms para 2.000 itens (medido: 0,088 ms por tecla).
- Ações do painel < 300 ms (p95), como na 001; publicar é uma transação de < 50 ms para 1 MiB.

**Constraints**:

- Zero dependências nativas na árvore de produção (`check:native`).
- CSP global inalterada, **sem `'unsafe-inline'` e sem exceção por rota**; zero `style=""` e zero
  `<style>` no site público; no painel, `<style>` só com o nonce da resposta.
- Nenhum CSS, HTML ou JS livre para ninguém; `url()` só para `/media/site/<sha256>.<ext>`.
- Bundle público sem `src/admin`, `@dnd-kit`, `prosemirror-*`, `zod`, gerador de CSS, contraste,
  migrações, operações de árvore, conversão do texto formatado, Radix e lucide (lista exata em
  R4).
- `@dnd-kit/*` só em `editor/dnd/`; `prosemirror-*` só em `editor/richtext/` (Biome).
- Documento ≤ 1 MiB, ≤ 200 nós (`Column` não conta), ≤ 4 níveis e ≤ 48 filhos por `Grid`
  (FR-012); imagens ≤ `NEXHUB_IMAGE_MAX_BYTES` (padrão 5 MiB), ≤ 8.192 px e ≤ 40 MP;
  CSV ≤ 2 MiB e ≤ 2.000 linhas; seções salvas pessoais ≤ 200 por pessoa e ≤ 500 no total,
  compartilhadas ≤ 500, modelos ≤ 100.
- Corpo ≤ 1 MB, exceto documentos (1,25 MiB), imagem e CSV (em stream).
- Toda a interface em pt-BR e WCAG 2.2 AA; contraste de **texto** do conteúdo garantido por
  bloqueio (1.4.3); o contraste não textual (1.4.11) de botões e bordas é tratado em research
  R24 (o rótulo do botão identifica o componente; bordas são decorativas).
- Memória do processo dentro do orçamento da 001 (< 300 MB): o servidor nunca decodifica pixels.

**Scale/Scope**:

- Dezenas de páginas (dimensionado para até 200), no máximo 50 versões por item, até 2.000
  itens no diretório, centenas de imagens, até 100 modelos e algumas centenas de seções salvas
  (tetos no serviço: 500 compartilhadas; 200 pessoais por pessoa e 500 pessoais no total da
  instalação).
- Centenas de visitantes e dezenas de editores simultâneos.
- 2 módulos de servidor novos, cerca de 65 rotas, 11 tipos de nó, cerca de 16 telas novas no
  painel e 5 rotas no site público.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Verificação | Status |
|---|---|---|
| I. Segurança por padrão | Toda rota nova declara acesso e tem fixture na varredura de autorização. Zod em toda entrada; o documento é validado recursivamente ao gravar **e** ao servir (FR-011, FR-047). Sem HTML gravado: texto é AST e links têm tipo, então o "HTML sanitizado" é atendido por construção (R6, R8). Estilo só por tokens e hex validados; o gerador descarta valor desconhecido e tem fuzz (R4). **CSP global inalterada, sem `'unsafe-inline'` e sem exceção por rota**: o dnd-kit usa o nonce nativo e o canvas um `<style nonce>` (R3). Uploads verificados pelos bytes, SVG proibido, metadados removidos (R11); o CSV do diretório também tem os bytes iniciais conferidos (só texto: sem NUL, sem controles fora de TAB/CR/LF e sem assinaturas binárias conhecidas; csv-diretorio.md, "Formato"). Imagens e folhas com cabeçalhos próprios, inclusive CSP com `frame-ancestors 'none'`, `nosniff` e `Referrer-Policy: same-origin`; as de páginas restritas, rascunhos e histórico só com sessão e `no-store` (R4, R12). Endpoints públicos mínimos (R15, R17). Login do site com limite de tentativas e bloqueio; `Origin` obrigatório; isento só do token CSRF no `login`, como o `/auth/login` da 001 (justificado na tabela de complexidade); `logout` e `password` exigem o token; Administrador recusado no site (FR-037b) | ✅ com exceção justificada |
| II. Instalação mínima e portável | Nenhuma dependência nativa nem nova no servidor; dnd-kit e ProseMirror são JS puro e só entram no build do web. Dados em `data/` (`uploads/site`). Backup e restauração cobrem tudo; folhas regeneradas de forma determinística | ✅ |
| III. Arquitetura modular | Dois módulos verticais (`site` e `directory`), tabelas com prefixo, sem FK entre módulos. Validador do bloco Diretório registrado pelo `directory` no `site`. **Exceção registrada**: o widget público do Diretório (`apps/web/src/site/blocks/Directory.tsx`) e o esquema do nó (`packages/shared/src/site/nodes/directory.ts`) ficam nas pastas neutras do `site`, e não numa pasta do `directory`, porque os três registros de tipos são **fechados** (o servidor recusa o que não está no `nodeRegistry`) e o casco público precisa de um único ponto de divisão de bundle (`siteBlocks` com `lazy()`); o `directory` continua dono dos dados, das rotas, da projeção pública e do validador (Complexity Tracking). Extensões do núcleo genéricas: `publicFiles` (variantes `dir` e `generated`), `bodyLimitBytes`, `sessionChannels`; provedores de demanda de login no `SessionService`. Formato, gerador e contraste no `shared`, fonte única para servidor e cliente. Migrações versionadas e idempotentes, inclusive a semente | ✅ com exceção justificada |
| IV. Construção visual por componentes | Site montado pelo construtor do painel; nada institucional fixo no código (SC-003). Cada bloco é um componente React tipado, com esquema Zod e versão; **o mesmo componente e o mesmo `renderDoc` aparecem no editor e no site**. JSON validado no servidor contra o registro fechado. Rascunho, publicação e histórico com restauração. O site não carrega o editor (teste do bundle). O texto da constituição citava o Puck (Princípio IV e Restrições Técnicas): a D1 o substitui pelo editor próprio, e a emenda 1.1.0 foi feita em 2026-12-04 (P16, gate 1) | ✅ |
| V. Qualidade verificável | TS strict; Vitest nos serviços e no modelo do editor; teste de autorização de toda rota, inclusive dos mounts `/media/site` e `/site-css` fora de `/api`; Biome com `noRestrictedImports` para `src/site/**`, `editor/dnd/` e `editor/richtext/`; e2e e axe; logs sem conteúdo de página nem dados pessoais (os avisos novos de descarte trazem só tipo do documento, id da versão, caminho do nó e código do motivo, R5; testado em T037, T040 e T096) | ✅ |
| VI. Simplicidade e independência | Nada do legado. Dependências novas justificadas na tabela acima, com versões exatas; a superfície cai de ≈ 141 pacotes (Puck) para 19 no construtor (8 do arrastar e 11 do texto). Sem biblioteca de estado, sem FTS, sem miniaturas no servidor, sem histórico de seções salvas e modelos (YAGNI). O editor próprio é a maior peça nova e está justificado na tabela de complexidade | ✅ |
| VII. Acessível e pt-BR | WCAG 2.2 AA no site e no construtor, **com o canvas** na porta do axe; Estrutura em árvore ARIA com comandos de teclado, arrasto por teclado no canvas e menu "Ações" por clique como alternativa por ponteiro simples ao arrasto (WCAG 2.5.7, FR-043); anúncios em pt-BR montados do nosso modelo; `prefers-reduced-motion`; contraste bloqueante (R9, R10, R24). Site responsivo com menu "disclosure", tabela com rolagem própria. Continua instalável como PWA | ✅ |

**Gates para começar a implementação**:

1. **Feito (2026-12-04).** **P16** aprovada e a constituição emendada (1.0.3 → 1.1.0, MINOR (publicada como 1.0.4 e reclassificada): Princípio IV e Restrições
   Técnicas trocam "Puck" pelo editor próprio sobre `@dnd-kit`), com o Sync Impact Report. Sem
   isso, o código contrariaria o texto da constituição. **Feito (2026-12-04, segunda análise, achado 45)**: a emenda foi
   reclassificada como MINOR (1.1.0), a Governança passou a prever a alteração material de uma
   exigência como MINOR e o Sync Impact Report registra o impacto (nenhum código).
2. **Feito (2026-12-04).** P17, P18, P19 e P20 aprovadas (P20: opção (a)).
3. **Feito (2026-12-04).** A emenda documental da FR-010a da spec 001 ("login **do painel** só nas faixas de IP"),
   decorrente da P10 aprovada, é registrada na spec 001.
4. **Primeira tarefa da implementação** (`/speckit-tasks`): `NEXHUB_IMAGE_MAX_BYTES` entra em `contracts/config.md` da 001; `publicFiles` (variantes `dir`
   com `lookup(name, session)` e `generated` com `produce(name, session)`), `bodyLimitBytes`,
   `sessionChannels`, `registerPublicLoginDemand`/`publicLoginAvailable` e as extensões do
   `AccessService` (`areaExists(id)`, `listActiveAreas()` com id e nome, e `displayNames(ids)`,
   inclusive de usuários desativados; Princípio III: `site` e `directory` não leem as tabelas de
   `access`/`auth`) entram em `contracts/module-contract.md` da 001 e em `docs/arquitetura.md`.
5. **Feito (2026-12-04).** As referências ao Puck fora desta pasta são atualizadas junto com a P16: `README.md:213`
   (linha da fase 002); a constituição (`.specify/memory/constitution.md`, Princípio IV e
   Restrições Técnicas, pela própria emenda do gate 1); e notas de "superado pela D1 da 002" em
   `specs/001-platform-foundation/plan.md:68` (P2 do Princípio VI), em
   `specs/001-platform-foundation/research.md:153` (decisão do Puck, que fica como histórico) e
   em `specs/001-platform-foundation/checklists/requirements.md:36`. O `docs/arquitetura.md`
   não cita o Puck: ele só **ganha** a descrição do construtor próprio, junto com o gate 4.

As emendas de spec das aprovações (FR-017a, FR-034, FR-035 e SC-008) já estão na spec. A
análise de 2026-12-04 emendou também a FR-002, FR-007, FR-010, FR-010a, FR-010b, FR-010e, FR-012, FR-016,
FR-017, FR-017a (sessão de edição e saída do editor), FR-020b (nova), FR-021, FR-027a, FR-028,
FR-030, FR-031, FR-035, FR-037b (P10), FR-037c, FR-042, FR-045, FR-046, FR-047, SC-005, SC-008 e
SC-009 (spec.md, "Session 2026-12-04 (análise)"). A segunda análise emendou a US1 (cenários 8 e
9), a US2-3, a FR-010b, FR-010c, FR-010e (nota de rastreio), FR-012, FR-013, FR-015, FR-016,
FR-017a, FR-027a, FR-028, FR-030, FR-037, FR-037c, FR-042, FR-043, FR-044, FR-045, SC-001,
SC-004 e SC-005 (spec.md, "Session 2026-12-04 (análise 2)"). A terceira análise emendou a US4
(narrativa), a US5-1, a FR-007, FR-010, FR-014, FR-017a, FR-018, FR-021, FR-024a (nova), FR-028,
FR-031, FR-034, FR-037, FR-042, FR-043, SC-002 e SC-005 (spec.md, "Session 2026-12-04
(análise 3)").

## Entrega em duas etapas e esforço (D3)

A fase é entregue em duas etapas dentro da 002. Cada etapa só fecha com o próprio aceite: e2e
`editor-csp` sem violações, roteiros `editor-keyboard` completos, axe sem violações (com o
canvas) e roteiro manual com NVDA.

**Liberação** (decisão da segunda análise de 2026-12-04, que substitui a da primeira): a US1 traz
o mínimo da US5 e da US6, para que tudo o que entra na `main` cumpra a constituição em todo
momento (salvo as duas exceções justificadas citadas abaixo): a lista de versões publicadas de uma página e a restauração como rascunho (Princípio
IV) e os comandos de teclado da Estrutura e o menu "Ações" mínimo por clique para mover um nó
antes ou depois de um irmão e para dentro ou fora de um contêiner (Princípio VII; o menu por
clique é a alternativa por ponteiro simples da WCAG 2.5.7, o teclado a da FR-043), com o axe do
construtor, os alvos de 24 × 24 px e o `prefers-reduced-motion` do arrasto já na US1 (T063,
T066 e T079). O MVP de `tasks.md` (Setup,
Foundational, US1 e US2) pode entrar na `main` pelo merge automático. Ele carrega as **duas exceções justificadas na Complexity Tracking (isenção do token CSRF no login do site; bloco Diretório na pasta neutra)**; a decisão de liberação em si não cria exceção nova e, por isso, não
ganha linha na tabela de complexidade. A **tag de versão** (`vX.Y.Z`) da
002 só é criada no fim da fase, depois do aceite das duas etapas (T151 e T165) e do Polish.

| Etapa | Conteúdo do construtor | Esforço (pessoa-dia) |
|---|---|---|
| **1** | Formato de nós, operações de árvore, validação e migrações (2–3); canvas com zonas aninhadas e detector de colisão próprio (7–10); Estrutura com comandos de teclado e anúncios (5–7); histórico e salvamento automático com sessões de edição (2–3); painel de propriedades e campos, inclusive ProseMirror, tabela, link, imagem e cor com contraste (7–10); gerador de folhas (de nós **e do tema**), folha do tema da semente servida em `/site-css/theme-…` e em `styles.theme` de `/public/chrome`, renderizador público por classes, contraste no servidor e fuzz (3–5); opções por tamanho de tela e prévia em três larguras (2–3); endurecimento de acessibilidade e e2e da etapa (2–5) | **30–46** |
| **2** | Editor do tema global com rascunho, publicação, histórico e verificação de contraste em todos os documentos (3–5); seções salvas e modelos de página (3–4); acessibilidade e e2e da etapa (1–2) | **7–11** |
| **Total do construtor** | | **37–57** |

- **O que a estimativa cobre**: o construtor e a camada de liberdade (editor próprio, folhas,
  contraste, tema, seções e modelos). As demais partes da fase (módulos `site` e `directory` no
  servidor, páginas, revisão, versões, menu, site público, login do site, imagens, diretório e
  CSV) não mudam com a D1 e são estimadas no `tasks.md`.
- **Nota de risco**: os dois avaliadores independentes consideraram a faixa **otimista**, e o
  protótipo já mostrou dois defeitos (soltar em coluna vazia e o anúncio final), tratados por
  desenho (R22). Para o planejamento, usar a faixa com **20 % de folga (≈ 44–68 pd)**. Se a etapa
  1 passar de 46 pd, o responsável decide entre seguir com a etapa 2 na 002 ou movê-la para uma
  spec própria (a alternativa "b" da D3). Se a etapa 2 sair da 002, só as telas e as rotas da
  etapa 2 mudam de spec: as tabelas `site_sections` e `site_templates` e a semente do modelo
  "Página de serviço" ficam na 002 (já entram na Foundational, T034 e T035), sem mudar
  data-model.md, a migração nem o quickstart 44 e 45.
- **Ordem dentro da etapa 1**: formato e gerador primeiro (destravam servidor e site público em
  paralelo); depois canvas e Estrutura; depois propriedades e responsivo. O e2e `editor-csp` e o
  `bundle.test.ts` são a **primeira tarefa** do editor, para confirmar no repositório as medições
  do protótipo (inclusive o ProseMirror direto sob a CSP).

## Project Structure

### Documentation (this feature)

```text
specs/002-site-builder/
├── plan.md              # este arquivo
├── research.md          # Fase 0: R1–R28, decisões D1–D3, pendências P16–P20
├── research-notes.md    # riscos iniciais (histórico; a parte do Puck está superada)
├── data-model.md        # Fase 1: tabelas, situação, sessões de edição, permissões, auditoria, backup
├── quickstart.md        # Fase 1: 52 cenários de validação (etapa 1 e etapa 2)
├── contracts/
│   ├── api.md           # rotas novas (painel, público, login do site, imagens, folhas, tema, seções, modelos)
│   ├── blocks.md        # formato de nós, estilos, contraste, texto, links, menu, tema, gerador de CSS, migrações
│   └── csv-diretorio.md # colunas, codificação, casamento, erros, proteção contra fórmulas
├── checklists/
└── tasks.md             # Fase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
package.json                         # overrides: @dnd-kit/* em 0.5.3
packages/shared/src/
├── site/
│   ├── doc.ts                       # Doc, Node, limites (FR-012), contagem e profundidade
│   ├── nodes/                       # esquema + versão + allowedIn + obrigatórios ao publicar; nodeRegistry
│   │   └── section.ts column.ts grid.ts text.ts image.ts button.ts table.ts link-bar.ts
│   │       site-logo.ts footer-contacts.ts directory.ts
│   ├── tree.ts                      # find/insert/move/remove/duplicate/cloneWithNewIds (puras)
│   ├── style/
│   │   ├── style.ts                 # StyleSpec, Responsive, Color, escalas
│   │   ├── tokens.ts                # tabelas fechadas token → texto CSS
│   │   ├── generate.ts              # generateNodeCss / generateThemeCss (GENERATOR_VERSION)
│   │   └── contrast.ts              # luminância WCAG, cores efetivas, véu, verificação da árvore
│   ├── theme.ts                     # ThemeDoc, semente, derivados on-<token>
│   ├── richtext.ts                  # TextDoc (AST v1)
│   ├── richtext-convert.ts          # pmToAst / astToPm (sobre JSON, sem importar o ProseMirror)
│   ├── link.ts                      # linkSchema (Zod; servidor e editor), usa link-check.ts
│   ├── link-check.ts                # hrefFor e conferências de URL/e-mail/tel, puro e sem Zod (casco público)
│   ├── nav.ts  slug.ts  migrations.ts
│   ├── directory-search.ts          # busca pura do bloco Diretório (NFD, sem Zod; casco público e teste da SC-004)
│   └── fixtures/                    # documentos de versões antigas e documentos hostis
├── schemas/
│   ├── site.ts                      # corpos das rotas do site (páginas, globais, seções, modelos, imagens)
│   └── directory.ts                 # departamento, sistema, categoria, visibilidade, CSV
├── i18n/site-messages.ts             # mensagens de sistema do site, puras e sem Zod (o pt-BR.ts da 001 importa o Zod)
└── i18n/format.ts                    # datas, horas e números pt-BR (Intl), puro e sem Zod; liberado para o casco público (FR-044)
apps/server/src/
├── core/
│   ├── http/
│   │   ├── app.ts                   # + bodyLimitBytes por rota; monta publicFiles fora de /api;
│   │   │                            #   secureHeaders global com exceção dos mounts de publicFiles
│   │   ├── public-files.ts          # novo: variantes dir e generated; sessão; cabeçalhos fixos
│   │   ├── csv.ts                   # novo: csvField, csvRow, leitor RFC 4180
│   │   └── session-middleware.ts    # + canal: aplica sessionChannels da rota
│   └── modules/types.ts             # + publicFiles, bodyLimitBytes, sessionChannels, SessionInfo.channel
└── modules/
    ├── index.ts                     # + createSiteModule(), createDirectoryModule()
    ├── service-contracts.ts         # + SiteService (registerBlockValidator), DirectoryService,
    │                                #   SessionService.registerPublicLoginDemand/publicLoginAvailable,
    │                                #   AccessService.areaExists/listActiveAreas/displayNames
    ├── auth/                        # migrations/002 (channel, chave s:), public-routes.ts,
    │                                #   login-demand.ts (provedores de demanda do login do site)
    ├── audit/routes.ts              # csvLine passa a usar csvField/csvRow do núcleo
    ├── site/
    │   ├── index.ts                 # recursos, rotas, jobs (images.gc, edit_sessions.prune), publicFiles
    │   ├── migrations/001.ts 002.ts # tabelas, índices e gatilhos; semente (home, nav, header, footer, theme, modelo)
    │   ├── repo.ts
    │   ├── pages.service.ts         # rascunho, revisão, publicar, versões, home, criar por modelo
    │   ├── globals.service.ts       # nav, header, footer, theme (publicação do tema com contraste global)
    │   ├── sections.service.ts      # seções salvas (pessoais e compartilhadas)
    │   ├── templates.service.ts     # modelos de página
    │   ├── edit-sessions.ts         # sessões de edição e auditoria do salvamento automático
    │   ├── content.ts               # validação (rascunho/publicação), contraste, refs, resolução
    │   ├── stylesheets.ts           # produce() de /site-css/*: acesso, hash, LRU por conteúdo
    │   ├── public.routes.ts         # /public/chrome, /public/pages/*
    │   ├── routes.ts                # /site/* (inclui POST /site/preview)
    │   └── images/                  # parse.ts, sanitize.ts, store.ts, routes.ts, gc.ts, access.ts
    └── directory/
        ├── index.ts  migrations/001.ts  repo.ts  service.ts  visibility.ts  csv.ts
        ├── public.routes.ts         # /public/directory
        └── routes.ts                # /directory/*
apps/server/test/
├── fixtures/routes-site.ts routes-directory.ts images/ csv/ docs/
├── helpers/public-files-module.ts   # módulo de teste que registra publicFiles (T008)
├── helpers/site-docs.ts             # fábrica de documentos válidos
├── e2e/helpers.ts                   # + perfis, usuários, páginas publicadas, globais e diretório
├── site-content.test.ts  contrast-save.test.ts  theme-publish.test.ts  edit-sessions.test.ts
├── stylesheets.test.ts              # acesso, cabeçalhos exatos, hash, determinismo
├── sections-templates.test.ts  block-migrations.test.ts  directory-search.test.ts
├── media-access.test.ts  site-refs-migration.test.ts  backup-site.test.ts
├── site-seed.test.ts  site-perf.test.ts  directory-block-validator.test.ts
├── e2e/site.spec.ts site-login.spec.ts directory.spec.ts editor-csp.spec.ts
│   editor-keyboard.spec.ts editor-dnd.spec.ts autosave.spec.ts freedom.spec.ts
│   pages.spec.ts nav-layout.spec.ts history.spec.ts reduced-motion.spec.ts
└── a11y/site.spec.ts builder.spec.ts
packages/shared/src/**/*.test.ts       # ao lado do código (include do vitest do shared): tree, contrast, generate (+ fuzz), richtext-convert, migrations
apps/web/
├── test/bundle.test.ts               # publicReachable(), bibliotecas e módulos proibidos (inclusive zod), orçamentos 150 KB, fontes e 250 KB
├── test/public-shell-text.test.ts    # SC-003
├── test/blocks-registry.test.ts      # três registros coerentes (nodeRegistry, siteBlocks, editorBlocks)
├── test/pt-br-format.test.ts         # formatos pt-BR (FR-044)
├── test/pwa.test.ts                 # pré-cache sem /api, /media, /site-css nem chunks do painel (R16)
├── test/no-inline-style.test.ts      # AST dos módulos-fonte de src/site, src/public e do editor (e seus moduleIds no build):
│                                     #   sem style/innerHTML; exceções de terceiros registradas (react-dom, prosemirror-view)
└── src/
    ├── main.tsx                      # inalterado na essência: #/admin → lazy
    ├── public/                       # casco do site: roteador (#/, #/p/:slug, #/entrar,
    │   ├── index.tsx  PageView.tsx   #   #/trocar-senha, 404), aviso de login, sem rede,
    │   ├── LoginPage.tsx  ChangePasswordPage.tsx  session.ts  api.ts  styles.ts (<link> das folhas)
    ├── site/                         # NEUTRO: usado pelo site e pelo editor
    │   ├── blocks/                   # Section, Column, Grid, Text, Image, Button, Table, LinkBar,
    │   │                             #   SiteLogo, FooterContacts, Directory (lazy), brand-symbol
    │   ├── chrome/                   # Header, Nav (disclosure), Footer — variantes de contêiner
    │   └── render/                   # registry.ts, renderDoc.tsx (ganchos wrapNode/renderSlot),
    │                                 #   RichText.tsx, Link.tsx
    └── admin/modules/site/
        ├── api.ts                    # cliente tipado das rotas /site/*
        ├── index.ts                  # menu e rotas (Páginas, Aguardando publicação, Menu, Layout,
        │                             #   Tema, Seções salvas, Modelos, Imagens)
        ├── pages/                    # lista, criar (em branco ou por modelo), histórico, revisão
        ├── editor/                   # lazy() — o construtor
        │   ├── index.tsx             # EditorScreen (alvo `target`: page | header | footer | section | template;
        │   │                         #   o documento do modelo usa `scope: "page"`)
        │   ├── model/                # reducer, comandos, histórico com agrupamento, seleção, índice
        │   ├── dnd/                  # ADAPTADOR: único lugar que importa @dnd-kit/* (DndRoot,
        │   │                         #   useNodeDrag, useSlotDrop, usePaletteDrag, collision.ts,
        │   │                         #   announcements.ts, nonce via cspNonce())
        │   ├── canvas/               # Canvas, NodeFrame, SlotZone, larguras, CanvasStyles (<style nonce>)
        │   ├── structure/            # StructurePanel (treeview), keymap, MoveToDialog, InsertDialog
        │   ├── palette/              # BlockPalette (botões + arrastar), seções salvas
        │   ├── properties/           # abas Conteúdo, Aparência, Tamanho de tela
        │   ├── fields/               # Text, Textarea, Number, Select, Toggle, Color (contraste),
        │   │                         #   Spacing, Image, Link, RichText, Table, List, Categories
        │   ├── richtext/             # único lugar que importa prosemirror-*: esquema, toolbar, link
        │   ├── blocks/               # definição de campos por tipo (editorBlocks)
        │   ├── autosave/             # useAutosave, draft-storage (localStorage, R25), indicador
        │   ├── i18n.ts               # textos e anúncios em pt-BR
        │   ├── perf.test.tsx         # abrir 200 nós < 1 s; comando < 50 ms (p95)
        │   ├── spike/                # TEMPORÁRIA: protótipo do adaptador (T064), removida em T094
        │   └── editor.css            # estilos do editor (via 'self'), prefers-reduced-motion
        ├── shared/TreeView.tsx       # árvore ARIA usada pela Estrutura e pelo menu
        ├── nav/                      # editor de menu
        ├── layout/                   # cabeçalho e rodapé (mesmo editor com outro scope)
        ├── theme/                    # editor de tema (etapa 2)
        ├── sections/  templates/     # gestão de seções salvas e modelos (etapa 2)
        ├── preview/                  # pré-visualização com renderDoc + globais + tema, três larguras
        └── images/                   # biblioteca simples, envio com redução no navegador
    └── admin/modules/directory/      # departamentos, sistemas, categorias, visibilidade, CSV
docs/arquitetura.md                   # + módulos site/directory, publicFiles, canal de sessão, construtor
.github/workflows/ci.yml              # instala e guarda em cache Chromium e Firefox
scripts/bench-theme-publish.mjs       # benchmark da publicação do tema (pior caso da escala)
apps/server/test/e2e/env.ts           # + projeto firefox (testMatch: editor-csp, editor-keyboard, editor-dnd)
```

**Structure Decision**: o monorepo da 001 continua com três pacotes, `apps/server`, `apps/web` e
`packages/shared`. O que muda:

- dois módulos de servidor novos;
- o formato de nós, o gerador de CSS e o contraste no `shared`, fonte única para servidor e
  editor;
- as pastas neutras `apps/web/src/site/` (blocos, cabeçalho/menu/rodapé e renderizador),
  importadas pelo casco público e pelo editor (o inverso é proibido pelo Biome e por teste);
- o construtor isolado num `lazy()` dentro do chunk do painel, com o dnd-kit só no adaptador e o
  ProseMirror só no campo de texto.

O release continua sendo um zip com `dist/server.mjs` e `dist/public/`, sem `node_modules`.

## Complexity Tracking

| Item | Por que é necessário | Alternativa mais simples rejeitada porque |
|---|---|---|
| **Editor próprio** (≈ 4–6 mil linhas: modelo, canvas, Estrutura, propriedades, campos) | D1: é a única opção medida que roda com a CSP estrita sem truque, dá liberdade sem teto e nasce com teclado e pt-BR (R2) | Puck: exige carimbador de nonce (monkey-patch de internos 0.x) ou `'unsafe-inline'`, não tem teclado e limita a liberdade; Craft.js: abandonado e sem teclado; GrapesJS: 343 violações de CSP e modelo HTML |
| Adaptador do dnd-kit (`editor/dnd/`) | Isola uma biblioteca 0.x que muda a cada ~2 semanas; concentra nonce, textos pt-BR e o detector de colisão (R2, R22) | Usar o dnd-kit direto nos componentes espalharia o risco de atualização por todo o editor |
| Detector de colisão próprio | O padrão soltou na coluna vizinha quando a coluna alvo estava vazia (defeito do protótipo) | Aceitar o padrão quebraria um gesto básico da US1 |
| ProseMirror direto (8 pacotes) | WYSIWYG robusto com esquema igual à AST (R6) | `contenteditable` próprio é frágil (IME, colar, desfazer); TipTap é uma camada a mais sobre o mesmo ProseMirror |
| Gerador de folhas de estilo + extensão `publicFiles` com variante `generated` | Cor livre e estilos por nó sem `style=""` nem `<style>` no site, com cache imutável fora de `/api` e sem o núcleo conhecer o módulo (R4) | Classes utilitárias fixas não cobrem a cor livre (D2); estilo inline fere a CSP e a decisão; servir sob `/api` perde o cache (SC-005) |
| Contraste bloqueante, inclusive na publicação do tema | D2 exige bloqueio no servidor e na interface; sem a verificação global, trocar o tema criaria rascunhos que não poderiam mais ser salvos (R24) | Só avisar fere a D2; verificar só a página atual deixaria o tema quebrar outras páginas |
| Consultas de contêiner em vez de media queries | A prévia em três larguras precisa mostrar o mesmo que o site sem iframe (`frame-ancestors 'none'`) (R20, R22) | Media queries de janela não respondem à largura do canvas; iframe é proibido pela política e trazia o espelhamento de estilos |
| Sessões de edição (`site_edit_sessions`) | FR-017a e FR-035: salvamento automático com um evento de auditoria por sessão (R25) | Um evento por salvamento automático fere a FR-035; nenhum evento deixaria alterações sem trilha |
| Validação em dois níveis (rascunho e publicação) | O salvamento automático não pode falhar por campo obrigatório ainda vazio (R5) | Validação única recusaria o rascunho a cada bloco recém-inserido |
| Renderizador próprio + três registros de tipos coerentes | O mesmo componente no editor e no site, sem levar o editor ao site (FR-039, Constituição IV) | Um registro só obrigaria o site a importar definições do editor |
| Extensão `publicFiles` (variante `dir`) com `lookup(name, session)` e cabeçalhos próprios fora do `secureHeaders` global | Imagens públicas com cache longo e restritas com sessão e `no-store`, sem o núcleo conhecer o módulo (R12). O conjunto próprio repete os cabeçalhos do Princípio I (CSP com `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: same-origin`), então nada da política global se perde | Servir sob `/api` pesaria na SC-005; URL de capacidade serviria dado não público sem sessão |
| Bloco público Diretório na pasta neutra do `site` (widget em `apps/web/src/site/blocks/`, nó em `packages/shared/src/site/nodes/`), e não em pastas do módulo `directory` | Os registros de tipos (`nodeRegistry`, `siteBlocks`, `editorBlocks`) são fechados e coerentes por teste; o casco público tem um único ponto de divisão de bundle (`lazy()` em `siteBlocks`); o `directory` registra só o validador (`registerBlockValidator`) e continua dono de dados, rotas e projeção pública (Constituição III) | Pastas `directory/` que se registram sozinhas nos três registros exigiriam registro dinâmico no casco público (código de carga e risco de levar o módulo do painel ao site) e quebrariam a lista fechada verificada por teste |
| Canal de sessão (`site` \| `panel`), rotas `/public/auth/*` e provedores de demanda de login | A FR-037b proíbe que o login do site dê acesso ao painel (R15) | Abrir `/auth/*` fora das faixas exporia o login do painel |
| **Isenção do token CSRF em `POST /public/auth/login`** (Princípio I: "requisições que alteram estado MUST validar um token CSRF") | Antes do login não há sessão nem token para validar. A rota exige `Origin` igual ao do site (middleware global), o cookie criado é `SameSite=Strict` e `HttpOnly`, e o login tem limite de tentativas e bloqueio pela chave `s:`. É o mesmo desenho do `/auth/login` da 001; `logout` e `password` exigem o token | Um token pré-sessão (cookie duplo) acrescentaria estado e uma rota a mais sem proteção real além do `Origin` + `SameSite=Strict` |
| Migrações de formato aplicadas ao ler | FR-013 exige exibir o formato antigo e converter no editor, inclusive em backups restaurados (R5) | Migrar no boot reescreveria versões imutáveis e não alcançaria restaurações posteriores |

## Phase 0 / Phase 1 Outputs

- [research.md](research.md): R1–R28, sem NEEDS CLARIFICATION. P6–P15 aprovadas; P1–P5
  substituídas pela D1; P16–P20 aprovadas em 2026-12-04 (P20 = opção (a)).
- [data-model.md](data-model.md): tabelas dos módulos `site` (inclusive tema, seções salvas,
  modelos e sessões de edição) e `directory`, situação derivada e transições, retenção,
  invariantes, permissões (Editor com `delete`), auditoria (exceções da FR-035) e backup.
- [contracts/api.md](contracts/api.md), [contracts/blocks.md](contracts/blocks.md) (formato de
  nós, estilos, contraste, tema e contrato do gerador) e
  [contracts/csv-diretorio.md](contracts/csv-diretorio.md).
- [quickstart.md](quickstart.md): 52 cenários de validação (inclusive o roteiro manual no Safari), cobrindo US1–US7, as FR-010 a
  FR-010e, FR-017a, FR-030, FR-027a, FR-037a/b/c e as SC-001 a SC-009, separados por etapa.

## Constitution Check (pós-design)

Reavaliação depois do data-model e dos contratos: **todos os princípios ✅ no mérito, com duas exceções justificadas na Complexity Tracking (isenção do token CSRF no login do site; bloco Diretório na pasta neutra)**; I e III ficam "✅ com exceção justificada". A pendência textual (a constituição citava o Puck)
foi resolvida pela emenda 1.1.0 (P16, gate 1, 2026-12-04). O que a implementação precisa garantir para manter o resultado:

1. **I**: o e2e `editor-csp` falha com qualquer violação de CSP e com qualquer `'unsafe-inline'`
   no cabeçalho; o teste estático (sobre os módulos-fonte, não o texto dos chunks) proíbe
   `innerHTML`, `dangerouslySetInnerHTML`, a prop `style` e `setAttribute("style")` em
   `src/site/**`, `src/public/**` e no editor; o fuzz do gerador confere a gramática
   fechada; contraste testado no servidor em gravação, publicação, restauração, seções, modelos e
   tema; imagens com amostras hostis; `stylesheets.test.ts` e `media-access.test.ts` conferem
   acesso e cabeçalhos exatos.
2. **III**: `core/**` não importa `modules/**` e não contém prefixos de rota de módulos; `site` e
   `directory` não importam um ao outro; `auth` não importa nenhum dos dois; o gerador e o
   contraste só existem no `shared`.
3. **IV**: `bundle.test.ts` com o fecho público, as bibliotecas proibidas e os dois orçamentos;
   `blocks-registry.test.ts` com os três registros coerentes; o canvas usa o `renderDoc` do site.
4. **V**: fixtures de todas as rotas novas na varredura. Fora dos princípios (a constituição não
   tem regra de auditoria): `audit-coverage` com todas as ações do data-model, inclusive as
   sessões de salvamento automático, atende à FR-035, à FR-036 e à SC-008.
5. **VI**: `check:native` e `npm audit` limpos; versões exatas de `@dnd-kit/*` e `prosemirror-*`
   no lockfile; `@dnd-kit/*` só no adaptador e `prosemirror-*` só em `richtext/` (Biome).
6. **VII**: axe `wcag22aa` no site e no construtor com o canvas, nas três larguras; roteiros de
   teclado de cada ação da FR-043 na Estrutura e no canvas; anúncios conferidos em pt-BR; roteiro
   manual com NVDA ao fim de cada etapa.

**Riscos que continuam abertos** (monitorados, sem bloquear o início; detalhes em research R28):

- Estimativa do construtor provavelmente otimista; folga de 20 % e decisão do responsável se a
  etapa 1 passar de 46 pd.
- `@dnd-kit/*` em 0.x: versão exata, `overrides`, adaptador e e2e como contrato.
- ProseMirror direto ainda não medido sob a CSP real no repositório: primeira tarefa do editor;
  TipTap 3.35.1 como alternativa.
- Código próprio do editor para manter (≈ 4–6 mil linhas).
- Troca de tema recusada por contraste em muitos documentos: "Verificar contraste" antes de
  publicar.
- `keepalive` ao fechar a aba só até 60 KiB (teto do navegador: 64 KiB; decisão P14/R25):
  acima disso, cópia local no `localStorage` (sobrevive ao fechamento da aba; apagada quando o salvamento é confirmado,
  ao sair da conta, ao entrar com outra conta, ao descartar a recuperação e depois de 7 dias) e aviso `beforeunload` (FR-017a, R25).
- Se a troca para o TipTap 3.35.1 acontecer (T064), a tabela "Primary Dependencies", o
  Constitution Check VI e as listas de T002, T003, T005 e T169 são atualizados antes de seguir.
- Só o Chromium foi medido nos protótipos; o Firefox entra nos e2e do editor (CSP, teclado e
  arrastar) e o Safari no roteiro manual (quickstart, cenário 52).
- Os limites de texto (20.000 caracteres, 100 itens) ainda não foram medidos com conteúdo real.
- A fila do scrypt sob ataque externo: a cota de 10 só reduz o impacto no login interno.
- O pior caso de armazenamento é 50 versões de 1 MiB por página; os backups precisam ser
  acompanhados.
- O dono (`owner_id`) de um usuário excluído fica órfão, inclusive de seções salvas pessoais. Não
  há reatribuição nesta fase; o Administrador e os perfis com `all` continuam editando páginas.
