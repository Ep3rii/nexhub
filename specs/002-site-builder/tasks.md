---

description: "Task list for 002-site-builder"
---

# Tasks: Construtor Visual e Site Público

**Input**: Design documents from `specs/002-site-builder/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: INCLUÍDOS. A spec exige verificação automatizada (SC-004 a SC-009) e a Constituição V
exige testes de serviço, varredura de autorização de toda rota (fixtures em
`apps/server/test/fixtures/routes*.ts`), cobertura de auditoria, e2e, axe e teste do bundle. Os
testes de cada história são escritos primeiro e devem falhar antes da implementação.

**Organization**: tarefas agrupadas por história de usuário (US1–US7 da spec), em ordem de
prioridade (US1 e US2 P1; US3 e US4 P2; US5, US6 e US7 P3).

**Etapas do construtor (plan.md, D3)**: a **etapa 1** é o formato, o gerador e a folha do tema da
semente (Foundational), o construtor com estilos por nó, cor livre com contraste, opções por
tamanho de tela, prévia em três larguras e salvamento automático (US1), o mesmo editor para
cabeçalho e rodapé (US3) e o teclado completo (US6). A US1 já traz o mínimo da US6 (comandos
de mover pela Estrutura) e da US5 (lista de versões e restauração de páginas), para que tudo o
que entra na `main` cumpra os Princípios IV e VII (spec.md, Clarifications, "análise 2"). A
**etapa 2** é a US7: editor, publicação e histórico do tema, seções salvas e modelos. Os cenários de aceite US7-2 (contraste bloqueado) e
US7-4 (ocultar no celular) são entregues na etapa 1, dentro da US1, como manda o plano. US2, US4,
US5 e os serviços de servidor ficam fora da estimativa do construtor (ver "Esforço").

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivos diferentes, sem dependência pendente)
- **[Story]**: história atendida (US1…US7)
- Caminhos relativos à raiz do repositório; testes de unidade ao lado do código (`*.test.ts`; no
  `shared`, em `packages/shared/src/**`, que é o `include` do Vitest do pacote),
  integração em `apps/server/test/`, E2E em `apps/server/test/e2e/` e axe em
  `apps/server/test/a11y/`
- Cada tarefa cita os campos de `data-model.md` que implementa (`data-model.md` +
  `tabela.campo`, sempre com a identidade completa: `site_images.width`, `site_images.height`);
  as restrições não são repetidas aqui, salvo quando a tarefa as estreita

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: gate 4 do plano, dependências novas, isolamento do bundle e navegadores do CI

- [ ] T001 Cumprir o gate 4 do plano (primeira tarefa da implementação): acrescentar `NEXHUB_IMAGE_MAX_BYTES` (padrão 5 MiB, faixa 1–20 MiB, uso em `POST /site/images` e exposta ao painel em `maxBytes` de `GET /site/images`) em `specs/001-platform-foundation/contracts/config.md`; acrescentar `publicFiles` (variantes `dir` com `lookup(name, session)` e `generated` com `produce(name, session)`, cabeçalhos fixos por `mount`, `secureHeaders` global com exceção dos `mount`), `bodyLimitBytes`, `sessionChannels` (padrão `["panel"]`; `["panel","site"]` em `{ public: true }`; `SessionInfo.channel`) e `SessionService.registerPublicLoginDemand`, `SessionService.publicLoginAvailable` e as extensões do `AccessService` (`areaExists(id)`, `listActiveAreas()` com id e nome, `displayNames(ids)` inclusive de usuários desativados) em `specs/001-platform-foundation/contracts/module-contract.md`; descrever as mesmas extensões, os módulos `site` e `directory` e o construtor próprio em `docs/arquitetura.md` ([contracts/api.md](contracts/api.md), "Arquivos públicos fora de `/api`" e "Canal da sessão")
- [ ] T002 [P] Acrescentar em `apps/web/package.json` as dependências com versão **exata** (sem `^`): `@dnd-kit/react`, `@dnd-kit/dom` e `@dnd-kit/collision` 0.5.3; `prosemirror-model` 1.25.13, `prosemirror-state` 1.4.4, `prosemirror-view` 1.44.1, `prosemirror-transform` 1.12.8, `prosemirror-commands` 1.7.2, `prosemirror-keymap` 1.2.3, `prosemirror-history` 1.5.3, `prosemirror-schema-list` 1.6.1; `overrides` na raiz em `package.json` fixando `@dnd-kit/abstract`, `@dnd-kit/geometry` e `@dnd-kit/state` em 0.5.3; atualizar `package-lock.json` e conferir `npm run check:native` e `npm audit` limpos (plan.md, "Primary Dependencies")
- [ ] T003 [P] Configurar `noRestrictedImports` em `biome.json`: `apps/web/src/site/**` não importa `@dnd-kit/*`, `prosemirror-*`, `radix-ui`, `lucide-react`, `zod` nem `apps/web/src/admin/**`; `@dnd-kit/*` só em `apps/web/src/admin/modules/site/editor/dnd/**`; `prosemirror-*` só em `apps/web/src/admin/modules/site/editor/richtext/**`; `apps/server/src/modules/site/**` e `apps/server/src/modules/directory/**` não importam um ao outro; `apps/server/src/modules/auth/**` não importa nenhum dos dois (plan.md, Constitution Check pós-design, itens 2 e 5)
- [ ] T004 [P] Criar as pastas e os pontos de entrada da fase: `packages/shared/src/site/{nodes,style,fixtures}/`, `apps/server/src/modules/site/{migrations,images}/`, `apps/server/src/modules/directory/migrations/`, `apps/web/src/site/{blocks,chrome,render}/`, `apps/web/src/admin/modules/site/` (com `editor/{model,dnd,canvas,structure,palette,properties,fields,richtext,blocks,autosave}/`, `shared/`, `pages/`, `nav/`, `layout/`, `theme/`, `sections/`, `templates/`, `preview/`, `images/`), `apps/web/src/admin/modules/directory/` e `apps/server/test/fixtures/{images,csv,docs}/`; exportar os módulos do `shared` por subcaminho em `packages/shared/package.json` (`./site/*`, `./schemas/*`, `./i18n/*`), para o casco público importar só os módulos puros sem passar pelo `index.ts` que traz o Zod
- [ ] T005 [P] Ampliar `apps/web/test/bundle.test.ts` (research R4): `publicReachable(bundle)` com o fecho de `imports` e `dynamicImports` que não levam a chunks de `/src/admin/`; nenhum módulo do fecho casa `node_modules/(@dnd-kit|prosemirror-|orderedmap|rope-sequence|w3c-keyname|@preact/signals-core|@radix-ui|radix-ui|lucide-react|zod)` nem `packages/shared/src/(site/(style/(generate|contrast)|migrations|tree|richtext-convert|nodes/|doc|richtext\.ts)|schemas/|i18n/pt-BR)` nem `src/admin/`; orçamento JS + CSS gzip do casco ≤ 150 KB sem fontes; fontes `woff2` ≤ 60 KB (FR-039, SC-005). O orçamento do construtor entra em T064
- [ ] T006 [P] Criar `apps/web/test/no-inline-style.test.ts` (plan.md, Constitution Check pós-design item 1): análise da AST dos módulos-fonte de `apps/web/src/site/**`, `apps/web/src/public/**` e `apps/web/src/admin/modules/site/editor/**` (e dos `moduleIds` correspondentes no build) proibindo a prop `style`, `innerHTML`, `dangerouslySetInnerHTML` e `setAttribute("style")`, com as exceções de terceiros registradas (`react-dom`, `prosemirror-view`); e proibindo variantes de janela do Tailwind (`sm:`, `md:`, `lg:`, `xl:`, `2xl:`) em `apps/web/src/site/**` (research R20)
- [ ] T007 [P] Instalar e guardar em cache Chromium **e** Firefox no `.github/workflows/ci.yml` (`npx playwright install --with-deps chromium firefox`, chave do cache com os dois) e criar o projeto `firefox` em `apps/server/test/e2e/env.ts` e `apps/server/test/e2e/playwright.config.ts` com `testMatch` só de `editor-csp`, `editor-keyboard` e `editor-dnd` (research R21); o axe em `apps/server/test/a11y/playwright.config.ts` ganha as três larguras (390, 768 e 1280 px)

**Checkpoint**: `npm ci && npm run check` passa; `npm run build` passa com o bundle público ainda dentro dos orçamentos e sem módulos proibidos

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: extensões genéricas do núcleo, formato compartilhado (nós, estilos, contraste,
texto, links, tema, gerador de CSS, migrações), esqueletos dos módulos `site` e `directory` com
as tabelas e a semente, folhas `/site-css/*`, renderizador neutro e blocos do site

**⚠️ CRITICAL**: nenhuma história começa antes desta fase terminar. Pela ordem do plano, formato
e gerador vêm primeiro: destravam servidor e site público em paralelo

### Extensões do núcleo do servidor

- [ ] T008 [P] Testes de `publicFiles` em `apps/server/src/core/http/public-files.test.ts`: variante `dir` serve só arquivo regular dentro de `dir`, sem seguir links, nome fora do `namePattern` → `404`; `lookup`/`produce` recebem a sessão resolvida do cookie com o canal e a troca de senha pendente; `null` → `404` sem corpo útil; cabeçalhos fixos e **exatos** (`Content-Security-Policy` com `frame-ancestors 'none'`, `Cache-Control` de `immutable` e `no-store` + `Vary: Cookie`, `X-Content-Type-Options`, `Cross-Origin-Resource-Policy`, `Referrer-Policy: same-origin`) sem serem sobrescritos pelo `secureHeaders` global; `503` durante a manutenção; sem faixas de IP; o núcleo não conhece o módulo (esta tarefa cria o módulo de teste `apps/server/test/helpers/public-files-module.ts`, que registra um `publicFiles` de cada variante)
- [ ] T009 Implementar a extensão `publicFiles` em `apps/server/src/core/http/public-files.ts`, os tipos em `apps/server/src/core/modules/types.ts`, a coleta no registro em `apps/server/src/core/modules/registry.ts` e a montagem fora de `/api` em `apps/server/src/core/http/app.ts`, com o `secureHeaders` global pulando os `mount` (contracts/api.md, "Arquivos públicos fora de `/api`")
- [ ] T010 [P] Testes de `bodyLimitBytes` por rota (rota de teste com 1,25 MiB aceita 1,2 MiB e recusa 1,3 MiB com `413`; as demais continuam em 1 MB) em `apps/server/src/core/http/body-limit.test.ts`
- [ ] T011 Implementar a opção de rota `bodyLimitBytes` em `apps/server/src/core/http/app.ts` e `apps/server/src/core/modules/types.ts`
- [ ] T012 [P] Testes de `sessionChannels` em `apps/server/src/core/http/session-channels.test.ts`: sessão `site` em rota padrão → tratada como ausente (`401`); sessão `site` em rota `{ public: true }` → aceita; rota `["site"]` recusa sessão `panel` com `401`; sessão `panel` vale nas duas superfícies
- [ ] T013 Implementar `sessionChannels` e `SessionInfo.channel` em `apps/server/src/core/http/session-middleware.ts` e `apps/server/src/core/modules/types.ts`, e ampliar a varredura em `apps/server/test/authz-sweep.test.ts` e `apps/server/test/helpers/app.ts` para chamar toda rota também com uma sessão `site` (esperado `401` nas rotas do painel) e com um perfil restrito a área ("Editor Comunicação")
- [ ] T014 Criar a migração `auth` 002 em `apps/server/src/modules/auth/migrations/002.ts` (data-model.md `auth_sessions.channel`; data-model.md `auth_login_attempts.key` e `auth_lockouts.key` recriadas com o prefixo `s:`, copiando as linhas) e gravar o canal na criação da sessão em `apps/server/src/modules/auth/sessions.ts`, com teste de migração (sessões antigas ficam `panel`; CHECK recusa canal e prefixo desconhecidos) em `apps/server/src/modules/auth/migrations/002.test.ts`
- [ ] T015 Implementar `SessionService.registerPublicLoginDemand(provider)` e `publicLoginAvailable()` (verdadeiro se algum provedor declarou demanda) em `apps/server/src/modules/service-contracts.ts` e `apps/server/src/modules/auth/login-demand.ts` + teste `apps/server/src/modules/auth/login-demand.test.ts` (research R15); implementar também `AccessService.areaExists(id)`, `AccessService.listActiveAreas()` e `AccessService.displayNames(ids)` (inclusive usuários desativados) no módulo `access`, com teste, para que `site` e `directory` não leiam as tabelas de `access`/`auth` (Princípio III; usados por T069, T127 e as rotas `area-options`)
- [ ] T016 [P] Implementar `csvField`, `csvRow` (proteção contra fórmulas, `;`, BOM) e o leitor RFC 4180 em `apps/server/src/core/http/csv.ts` + teste `apps/server/src/core/http/csv.test.ts`; passar `apps/server/src/modules/audit/routes.ts` a usar `csvField`/`csvRow` sem mudar a saída (os testes da auditoria da 001 continuam passando)

### Formato compartilhado (`packages/shared`)

- [ ] T017 [P] Implementar `packages/shared/src/site/slug.ts` (formato e palavras reservadas de data-model.md `site_pages.slug`, `slugify` "Serviços Gerais" → `servicos-gerais`, puro e sem Zod) + teste `packages/shared/src/site/slug.test.ts`
- [ ] T018 [P] Implementar `packages/shared/src/site/link-check.ts` (`hrefFor` e conferências de `http`/`https`/`mailto`/`tel`, puro e sem Zod, para o casco público) e `packages/shared/src/site/link.ts` (`linkSchema` Zod com `url`, `email`, `tel` e `page`, usando `link-check.ts`) conforme [contracts/blocks.md](contracts/blocks.md), "Link" + testes `packages/shared/src/site/link.test.ts` (`javascript:`, `data:`, `//evil`, espaços e maiúsculas no esquema recusados; FR-009)
- [ ] T019 [P] Implementar `packages/shared/src/site/richtext.ts` (`TextDoc` AST v1 com parágrafos, títulos 2–4, listas, negrito, itálico e links; limites de blocks.md, "Texto formatado") e `packages/shared/src/site/richtext-convert.ts` (`pmToAst`/`astToPm` sobre JSON, sem importar o ProseMirror) conforme blocks.md, "Texto formatado" + teste de ida e volta `packages/shared/src/site/richtext-convert.test.ts` (FR-008, research R6)
- [ ] T020 [P] Implementar `packages/shared/src/site/style/style.ts` (`StyleSpec`, `Responsive`, `Color` = token do tema ou `{ hex }` `^#[0-9a-f]{6}$`, escalas fixas) e `packages/shared/src/site/style/tokens.ts` (tabelas fechadas token → texto CSS) conforme blocks.md, "Estilo" (inclusive a recusa de `hide` nos três tamanhos com `content_invalid`, FR-010b) + teste de esquema `packages/shared/src/site/style/style.test.ts` (FR-010, research R23)
- [ ] T021 Implementar `packages/shared/src/site/style/contrast.ts` (luminância WCAG, cores efetivas herdadas, véu de imagem com token e com hex, verificação da árvore, texto grande 3:1) conforme blocks.md, "Contraste" + teste `packages/shared/src/site/style/contrast.test.ts` com os vetores da WCAG e as bordas (4,499 falha, 4,5 passa; legenda de `Image`; véu) (D2, research R24)
- [ ] T022 Implementar `packages/shared/src/site/doc.ts` (`Doc`, `Node`, `scope` `page`/`header`/`footer`/`section`, ids `^[a-z0-9]{8,16}$`, contagem, profundidade, limites da FR-012: 200 nós, 4 níveis, 1 MiB e 48 filhos por `Grid`, todos com `content_limits`; fonte normativa: blocks.md, "Limites"), o `nodeRegistry` em `packages/shared/src/site/nodes/index.ts` (esquema, versão, `allowedIn`, `textBearing`, obrigatórios ao publicar) e os contêineres `packages/shared/src/site/nodes/{section,column,grid}.ts` (proporções 1–4 colunas, `2-1`, `1-2-1`, grade; FR-010a; `stackOn: "never"` só em layouts de até 2 colunas, senão `content_invalid`, FR-010b), com a validação em dois níveis (rascunho e publicação, research R5) + teste `packages/shared/src/site/doc.test.ts`
- [ ] T023 Implementar os blocos `packages/shared/src/site/nodes/{text,image,button,table,link-bar,site-logo,footer-contacts}.ts` conforme blocks.md, "Blocos" (Tabela com legenda, cabeçalho, até 8 colunas e 100 linhas, células só com texto e links, FR-008a; Imagem com alt obrigatório ou decorativa, FR-015) e registrá-los no `nodeRegistry`; o tipo `Directory` entra na US4 (T126), pelo caminho de FR-014 + testes `packages/shared/src/site/nodes/nodes.test.ts`
- [ ] T024 Implementar `packages/shared/src/site/tree.ts` (`find`, `insert`, `move`, `remove`, `duplicate`, `cloneWithNewIds`, puras, com compartilhamento estrutural e checagem de `allowedIn` e limites) + teste de propriedade `packages/shared/src/site/tree.test.ts` (a árvore continua válida e o número de nós se conserva)
- [ ] T025 Implementar `packages/shared/src/site/theme.ts` (após T021: usa o cálculo de contraste) (`ThemeDoc` v1: seis cores, fonte `inter`/`system`, cantos, espaçamento base; semente com a identidade Nexhub de research R26; derivados `on-<token>` e véus; regras do próprio tema: `text` sobre `surface` e `surface-alt`, `primary` sobre `surface`) + teste `packages/shared/src/site/theme.test.ts` (inclusive os contrastes da semente de research R26)
- [ ] T026 [P] Implementar `packages/shared/src/site/nav.ts` (`NavDoc` com página interna, link externo e grupo, até 2 níveis e 50 itens; `NavItemPublic`) conforme blocks.md, "Menu" + teste `packages/shared/src/site/nav.test.ts` (FR-023)
- [ ] T027 Implementar `packages/shared/src/site/migrations.ts` (registro por tipo de `{ from, to, up }` puras; aplicação ao ler; tipo com versão maior que a conhecida = inválido) e um documento v1 de cada tipo em `packages/shared/src/site/fixtures/` + teste `packages/shared/src/site/migrations.test.ts` com uma migração de exemplo só de teste (FR-013)
- [ ] T028 Implementar `packages/shared/src/site/style/generate.ts` (`generateNodeCss(doc)` sem receber o tema, só `var(--nx-…)` e `{ hex }` literal, blocos `@container nx` das opções por tamanho de tela, `url("/media/site/<sha256>.<ext>")` só de imagem conhecida; `generateThemeCss(theme)` com as variáveis em `.nx-site`; `GENERATOR_VERSION`; limites 128 KiB e 4 KiB) conforme blocks.md, "Geração das folhas de estilo" + teste `packages/shared/src/site/style/generate.test.ts` com saídas de referência, determinismo e independência do tema (mesmo documento, temas aleatórios, mesmos bytes)
- [ ] T029 Criar o fuzz `packages/shared/src/site/style/generate.fuzz.test.ts`: 20.000 documentos aleatórios e hostis com semente fixa (`;`, `}`, `{`, `@import`, `url(`, `expression(`, `\`, `/*`, `<`, `javascript:`, `__proto__`, ids inválidos, hex de 3 e 8 dígitos, imagem de outro domínio), conferindo que toda saída casa a gramática fechada do contrato (FR-010e, quickstart 38)
- [ ] T030 [P] Criar `packages/shared/src/i18n/site-messages.ts` (mensagens de sistema do site em pt-BR, puras e sem Zod: "Página não encontrada", "Sem conexão…", aviso de login, "(abre em nova aba)", resultados do diretório) + teste da lista fechada `packages/shared/src/i18n/site-messages.test.ts`
- [ ] T031 [P] Criar `packages/shared/src/i18n/format.ts` (`formatDateTime` "04/12/2026 14:32", `formatTime` "14:32", `formatNumber` "1.234", `formatBytes` em MB com uma casa e vírgula decimal, `formatRatio` "4,5:1", todos com `Intl.DateTimeFormat`/`Intl.NumberFormat` `pt-BR`, puros e sem Zod, liberados para o casco público) + teste `packages/shared/src/i18n/format.test.ts` (FR-044, Constituição VII)
- [ ] T032 Criar os esquemas Zod de corpo das rotas do site em `packages/shared/src/schemas/site.ts` (páginas com data-model.md `site_pages.draft_title`, `site_pages.slug` (pelo `slug.ts`) e `site_pages.draft_login_only`, rascunho com `autosave` e `themeVersionId`, publicação com `draftRev`, revisão com data-model.md `site_pages.review_comment` 1–500, globais, pré-visualização, seções com data-model.md `site_sections.name`, `site_sections.description` e `site_sections.shared`, modelos com data-model.md `site_templates.name`, `site_templates.description` e `site_templates.position`, imagens com data-model.md `site_images.alt_default`; contracts/api.md) e os novos `reason` no enum fechado de `packages/shared/src/schemas/common.ts` (contracts/api.md, "`reason` novos")

### Módulo `site` (esqueleto, tabelas e semente)

- [ ] T033 Teste de migração do `site` em `apps/server/test/site-refs-migration.test.ts`: tabelas `STRICT`, gatilhos `site_pages_no_delete_home`, `site_pages_slug_locked` e `*_versions_immutable`, índice único parcial da página inicial e das sessões abertas, e `site_refs` gravado com todas as origens, com o CHECK recusando combinações trocadas (data-model.md, "site_refs"); toda coluna das tabelas `site_*` de data-model.md existe (`PRAGMA table_info` contra a lista de T034) e os campos 0/1 recusam outro valor
- [ ] T034 Criar a migração `site` 001 em `apps/server/src/modules/site/migrations/001.ts` com todas as colunas, índices, CHECK (inclusive os campos 0/1 `site_pages.is_home`, `site_pages.draft_login_only`, `site_page_versions.login_only` e `site_sections.shared`) e gatilhos das tabelas `site_*` de data-model.md: data-model.md `site_pages.id`, `site_pages.slug`, `site_pages.is_home`, `site_pages.owner_id`, `site_pages.area_id`, `site_pages.draft_title`, `site_pages.draft_login_only`, `site_pages.draft_doc`, `site_pages.draft_rev`, `site_pages.live_version_id`, `site_pages.live_rev`, `site_pages.first_published_at`, `site_pages.review_state`, `site_pages.review_comment`, `site_pages.submitted_by`, `site_pages.submitted_at`, `site_pages.reviewed_by`, `site_pages.reviewed_at`, `site_pages.version`, `site_pages.created_by`, `site_pages.created_at`, `site_pages.created_from_template`, `site_pages.updated_by`, `site_pages.updated_at`, `site_pages.published_by`, `site_pages.published_at`; `site_page_versions.id`, `site_page_versions.page_id`, `site_page_versions.number`, `site_page_versions.title`, `site_page_versions.login_only`, `site_page_versions.doc`, `site_page_versions.rev`, `site_page_versions.created_by`, `site_page_versions.created_at`; `site_globals.key`, `site_globals.draft_doc`, `site_globals.draft_rev`, `site_globals.live_version_id`, `site_globals.live_rev`, `site_globals.version`, `site_globals.updated_by`, `site_globals.updated_at`, `site_globals.published_by`, `site_globals.published_at`; `site_global_versions.id`, `site_global_versions.key`, `site_global_versions.number`, `site_global_versions.doc`, `site_global_versions.rev`, `site_global_versions.created_by`, `site_global_versions.created_at`; `site_sections.id`, `site_sections.name`, `site_sections.description`, `site_sections.owner_id`, `site_sections.shared`, `site_sections.doc`, `site_sections.version`, `site_sections.created_at`, `site_sections.updated_by`, `site_sections.updated_at`; `site_templates.id`, `site_templates.name`, `site_templates.description`, `site_templates.doc`, `site_templates.position`, `site_templates.version`, `site_templates.created_by`, `site_templates.created_at`, `site_templates.updated_by`, `site_templates.updated_at`; `site_edit_sessions.id`, `site_edit_sessions.token`, `site_edit_sessions.target_kind`, `site_edit_sessions.target_id`, `site_edit_sessions.target_key`, `site_edit_sessions.user_id`, `site_edit_sessions.started_at`, `site_edit_sessions.last_save_at`, `site_edit_sessions.first_rev`, `site_edit_sessions.last_rev`, `site_edit_sessions.saves`, `site_edit_sessions.closed_at`, `site_edit_sessions.close_reason`; `site_images.id`, `site_images.sha256`, `site_images.mime`, `site_images.ext`, `site_images.bytes`, `site_images.width`, `site_images.height`, `site_images.alt_default`, `site_images.unused_since`, `site_images.version`, `site_images.uploaded_by`, `site_images.uploaded_at`; `site_refs.source_kind`, `site_refs.source_id`, `site_refs.source_key`, `site_refs.target_kind`, `site_refs.target_id`
- [ ] T035 Criar a semente `site` 002 em `apps/server/src/modules/site/migrations/002.ts` (`INSERT … WHERE NOT EXISTS`: página `pagina-inicial` com data-model.md `site_pages.is_home` = 1 e `site_pages.owner_id` nulo, versão 1 publicada; `nav` vazio, `header` com `SiteLogo`, `footer` com `Text`, `theme` da semente, cada global com data-model.md `site_globals.live_version_id` na versão 1; modelo "Página de serviço" em data-model.md `site_templates.position` 0) + teste `apps/server/test/site-seed.test.ts` (instalação nova, segunda execução sem efeito e banco restaurado da 001; FR-005)
- [ ] T036 Implementar o repositório do `site` em `apps/server/src/modules/site/repo.ts` (consultas preparadas; situação derivada de data-model.md "Situação da página"; leitura de versões; gravação de data-model.md `site_refs.source_kind`, `site_refs.source_id`, `site_refs.source_key`, `site_refs.target_kind` e `site_refs.target_id` na mesma transação)
- [ ] T037 [P] Criar os documentos hostis em `apps/server/test/fixtures/docs/` (quickstart, pré-requisitos e cenário 7) e o teste `apps/server/test/site-content.test.ts`: bloco desconhecido, campo extra `onClick`, `Column` fora de `Section`, `Section` "1-1" com 3 colunas, link `javascript:`, 201 nós, 5 níveis, 1,1 MiB, `Grid` com 49 filhos, `Section` "1-1-1" com `stackOn: "never"`, nó com `hide` em `mobile`, `tablet` e `desktop` (FR-010b), estilos `red;}body{x:y` e `9999px`, `__proto__` → com o caminho do nó e o código **exato** de cada caso: `content_limits` para 201 nós, 5 níveis, 1,1 MiB e `Grid` com 49 filhos; `content_invalid` para os demais; rascunho aceita obrigatório vazio com aviso `incomplete` e publicação recusa; `registerBlockValidator` com um validador de teste é chamado para o tipo registrado e a recusa dele vira `content_invalid` com o caminho do nó; ao servir uma versão com nó hostil gravado direto no banco, o aviso no log traz só tipo do documento, id, caminho do nó e código do motivo, sem o valor recusado nem conteúdo (SC-007, research R5)
- [ ] T038 Implementar `apps/server/src/modules/site/content.ts`: migração ao ler, validação de rascunho e de publicação, contraste com o tema publicado (`contrast_insufficient`, `contrast_image_overlay`), cálculo das referências de data-model.md `site_refs.target_kind` e `site_refs.target_id` (páginas e imagens, inclusive `style.bg.image`) por origem `site_refs.source_kind`, `site_refs.source_id` e `site_refs.source_key`, resolução do documento (imagens `{ id, src, width, height }`, links `page` com `slug` ou `unavailable`) e `registerBlockValidator(type, fn)` (contracts/blocks.md, "Documento resolvido" e "Registrar blocos de fases futuras")
- [ ] T039 Registrar o módulo `site` em `apps/server/src/modules/site/index.ts` e `apps/server/src/modules/index.ts` (`createSiteModule()`): recursos `site.pages` (ownable, areaScoped), `site.navigation` e `site.layout` com os `defaultGrants` de data-model.md "Permissões" (Editor com `delete: all`); `areaUsage` contando data-model.md `site_pages.area_id`; provedor de demanda de login (existe página publicada com data-model.md `site_page_versions.login_only` = 1); `SiteService` com `registerBlockValidator` em `apps/server/src/modules/service-contracts.ts`
- [ ] T040 [P] Teste das folhas geradas em `apps/server/test/stylesheets.test.ts`: nome validado por `^(page|header|footer|theme)-[0-9]{1,12}-[0-9a-f]{16}\.css$`; tema, cabeçalho e rodapé públicos com `public, max-age=31536000, immutable`; página pública, restrita (`no-store` + `Vary: Cookie`; `404` anônimo e com troca pendente; `200` com sessão `site` e com sessão `panel`), despublicada e excluída (`404` para todos); hash errado → `404`; bytes idênticos em dois pedidos; cabeçalhos exatos (`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `nosniff`, CORP, `Referrer-Policy: same-origin`); versão com estilo malicioso gravada direto no banco gera folha sem `//evil` e com aviso no log sem o valor recusado nem conteúdo do documento (research R5) (quickstart 38, 39)
- [ ] T041 Implementar `apps/server/src/modules/site/stylesheets.ts` (`produce(name, session)` para `/site-css`: acesso pela página atual, hash, LRU de 256 folhas chaveado pelo hash do conteúdo de entrada + `GENERATOR_VERSION`; nome da folha com data-model.md `site_page_versions.id` e `site_global_versions.id`) e registrá-lo como `publicFiles` `generated` em `apps/server/src/modules/site/index.ts` (research R4)

### Módulo `directory` (esqueleto e tabelas)

- [ ] T042 [P] Criar a migração `directory` 001 em `apps/server/src/modules/directory/migrations/001.ts` com todas as colunas, índices e CHECK das tabelas `directory_*` de data-model.md (inclusive os campos 0/1 `directory_departments.active`, `directory_systems.internal` e `directory_systems.active`): data-model.md `directory_categories.id`, `directory_categories.kind`, `directory_categories.name`, `directory_categories.position`, `directory_categories.version`, `directory_categories.created_at`, `directory_categories.updated_at`; `directory_departments.id`, `directory_departments.name`, `directory_departments.acronym`, `directory_departments.parent_id`, `directory_departments.category_id`, `directory_departments.area_id`, `directory_departments.phone`, `directory_departments.extension`, `directory_departments.email`, `directory_departments.location`, `directory_departments.hours`, `directory_departments.manager`, `directory_departments.position`, `directory_departments.active`, `directory_departments.version`, `directory_departments.created_at`, `directory_departments.updated_at`; `directory_systems.id`, `directory_systems.name`, `directory_systems.url`, `directory_systems.category_id`, `directory_systems.description`, `directory_systems.department_id`, `directory_systems.internal`, `directory_systems.position`, `directory_systems.active`, `directory_systems.version`, `directory_systems.created_at`, `directory_systems.updated_at`; `directory_field_visibility.entity`, `directory_field_visibility.field`, `directory_field_visibility.visibility`, `directory_field_visibility.version`, `directory_field_visibility.updated_by`, `directory_field_visibility.updated_at` (semente de `directory_field_visibility` com `public`, exceto `manager` `hidden`) + teste `apps/server/src/modules/directory/migrations/001.test.ts` (toda coluna de data-model.md existe, por `PRAGMA table_info`; campos 0/1 recusam outro valor)
- [ ] T043 Registrar o módulo `directory` em `apps/server/src/modules/directory/index.ts` e `apps/server/src/modules/index.ts` (após T039, mesmo `modules/index.ts`; `createDirectoryModule()`): recursos `directory.entries` (Editor com `delete: all`) e `directory.settings` (`adminOnly`); `areaUsage` contando data-model.md `directory_departments.area_id`; provedor de demanda de login (algum data-model.md `directory_field_visibility.visibility` = `login`)

### Fixtures e helpers de teste

- [ ] T044 [P] Criar `apps/server/test/fixtures/routes-site.ts` e `apps/server/test/fixtures/routes-directory.ts` (vazias, ligadas em `apps/server/test/fixtures/routes.ts`), a fábrica de documentos válidos em `apps/server/test/helpers/site-docs.ts` e as seções `site.*` e `directory.*` em `apps/server/test/audit-coverage.test.ts`, que cada história preenche
- [ ] T045 [P] Ampliar `apps/server/test/e2e/helpers.ts` (hoje só com `withDb`, `runSetup`, `submitLogin` e `login`): `createProfile` (inclusive o "Editor Comunicação" com `site.pages` restrito à área "Comunicação"), `createUser` (Editor, Autor e uma conta comum para o login do site), `publishPage` (página publicada pela API com sessão `panel`, inclusive "somente com login"), `publishGlobal` (`nav`, `header` e `footer`), `publishAllBlocksPage` (a página de referência "todos os blocos", com todos os blocos registrados e estilos; o bloco Diretório entra a partir da US4, com `seedDirectory`; SC-005) e `seedDirectory` (categorias, departamentos e sistemas); usados pelos e2e e pelo axe das histórias (quickstart, "Pré-requisitos")

### Renderizador e blocos neutros (`apps/web/src/site`)

- [ ] T046 [P] Testes do renderizador em `apps/web/src/site/render/renderDoc.test.tsx`: tipo desconhecido, props que não são objeto e filhos que não são lista são ignorados sem quebrar; classes `nx-n-<id>` e `nx-s-<escopo>`; nenhum `style` nem `innerHTML`; `href` recomposto por `hrefFor` (link inválido vira texto); `Button` com link `unavailable` não é renderizado (contracts/blocks.md, "Button"); `SiteLogo` sem `imageId` renderiza o símbolo da marca de `brand-symbol.tsx` (contracts/blocks.md, "SiteLogo"); externo com `target="_blank"`, `rel="noopener noreferrer"` e "(abre em nova aba)"; ganchos `wrapNode`/`renderSlot` (FR-009, FR-047)
- [ ] T047 Implementar `apps/web/src/site/render/registry.ts` (`siteBlocks`), `apps/web/src/site/render/renderDoc.tsx`, `apps/web/src/site/render/RichText.tsx` e `apps/web/src/site/render/Link.tsx` (research R4)
- [ ] T048 [P] Implementar os contêineres `apps/web/src/site/blocks/{Section,Column,Grid}.tsx` com variantes de contêiner apenas (empilhar e ordem no celular vêm da folha gerada)
- [ ] T049 [P] Implementar os blocos `apps/web/src/site/blocks/{Text,Image,Button,Table,LinkBar,SiteLogo,FooterContacts}.tsx` (Button não exibido quando o link vem `unavailable`; Imagem com `width`/`height`, `loading="lazy"`, `decoding="async"`; Tabela com `<caption>`, `scope` nos cabeçalhos e rolagem própria com região focável rotulada, FR-008a; SiteLogo com o nome do site lido na exibição, FR-026, e, sem `imageId`, o símbolo da marca de `apps/web/src/site/blocks/brand-symbol.tsx`, criado aqui como SVG em JSX, sem `style` nem `innerHTML` (T006), caso da semente de T035)
- [ ] T050 [P] Implementar `apps/web/src/site/chrome/{Header,Nav,Footer}.tsx` (menu "disclosure" com botões `aria-expanded`, botão "Menu" em contêiner estreito, Esc fecha e devolve o foco; sem Radix) (research R20)

**Checkpoint**: o servidor sobe com `site` e `directory` registrados; a semente cria página inicial, globais, tema e modelo; `/site-css/theme-…` responde; formato, gerador (com fuzz), contraste e renderizador testados; varredura de autorização passa com sessões `site` e perfil restrito a área

---

## Phase 3: User Story 1 - Montar e publicar uma página (Priority: P1) 🎯 MVP · etapa 1

**Goal**: criar página, montar no construtor próprio (canvas, paleta, Estrutura com os comandos
de mover pelo teclado, propriedades, estilos por nó com cor livre e contraste bloqueante, opções
por tamanho de tela e prévia em três larguras), salvamento automático com sessões de edição e
cópia local persistente, imagens, pré-visualização, revisão, publicação atômica e restauração de
uma versão publicada como rascunho

**Independent Test**: quickstart cenários 2–7, 21–23, 27 (parte da página, sem pré-visualizar a
versão), 28 (partes da etapa 1), 29 (mover pela Estrutura), 31, 34, 36, 37, 46 e 47; com um
perfil Editor, criar, montar, salvar, conferir que o público não vê, publicar e conferir que vê;
mover um bloco só com teclado pela Estrutura; restaurar uma versão anterior e publicar (mínimo
da US5 e da US6, Clarifications "análise 2")

### Tests for User Story 1 ⚠️

- [ ] T051 [P] [US1] Testes do serviço de páginas em `apps/server/src/modules/site/pages.test.ts`: criar (`slug_taken`, `slug_reserved` para `admin`, `home`, `site-css`; perfil restrito a área precisa informar uma das suas áreas); salvar com `version` desatualizado → `409`; `slug_locked`; `home_login_only`; enviar e devolver (`review_state`, comentário 1–500, nova edição tira da revisão); publicar na ordem `rev_mismatch` → `version_mismatch` → validação de publicação → contraste; poda acima de 50 versões; despublicar e excluir a inicial → `409 is_home`; trocar a inicial (exige `publish` nas duas; alvo nunca publicado, despublicado ou "somente com login" → `409 home_login_only`); excluir apaga versões, `site_refs` de origem e sessões; situação derivada; `POST /site/preview` sem `as` vale como `"anonymous"` ("visitante sem login"), e o link para uma página "somente com login" vem `unavailable` com `"anonymous"` e com `slug` com `"login"` (FR-018); alcance `own`/`all` e áreas (`404` em leitura, `403` auditado em escrita)
- [ ] T052 [P] [US1] Testes de contraste ao gravar em `apps/server/test/contrast-save.test.ts`: `#999999` sobre `#ffffff` → `400 contrast_insufficient` com `path`, `ratio`, `minimum`, `foreground`, `background`; `#595959` aceito; texto sobre imagem de fundo sem véu → `contrast_image_overlay`; véu do tema e véu livre; legenda de `Image` com cor livre ilegível; `themeVersionId` antigo devolve `theme` atual (quickstart 36)
- [ ] T053 [P] [US1] Testes das sessões de edição em `apps/server/test/edit-sessions.test.ts`: três salvamentos automáticos seguidos geram **um** evento `site.page.update` com `origem: "auto"` e `sessao`; Salvar manual gera o próprio evento e encerra a sessão; o automático seguinte abre outra; encerramento por publicação, envio, devolução, exclusão, inatividade (30 min) e duração máxima (8 h) com relógio falso; mudança de área, endereço ou "somente com login" encerra com `metadata` e o novo evento traz `campos` `{ de, para }`; no máximo uma sessão aberta por documento e pessoa; job `site.edit_sessions.prune` com uma sessão abandonada (vencida e não retomada): o job grava data-model.md `site_edit_sessions.closed_at` e `site_edit_sessions.close_reason` (`inactivity` ou `max_duration`, pela mesma regra do salvamento) e, depois de 180 dias encerrada, a apaga (FR-017a, FR-035, research R25)
- [ ] T054 [P] [US1] Criar as imagens de teste em `apps/server/test/fixtures/images/` (`foto-gps.jpg` com GPS e `Orientation=6`, `transparente.webp`, `svg-disfarcado.png`, `bomba-50k.png`, `animado.png`, JPEG truncado, poliglota com bytes após o fim lógico) e os testes de parser e saneamento em `apps/server/src/modules/site/images/images.test.ts` (tipo pelos bytes, `unsupported_type`, `image_dimensions`, `image_animated`, `image_corrupt`, EXIF/GPS removido sem mudar pixels, `Orientation` preservada, deduplicação pelo SHA-256 dos bytes saneados; FR-016, research R11)
- [ ] T055 [P] [US1] Testes de acesso às imagens em `apps/server/test/media-access.test.ts`: pública, restrita e interna (research R12) com a matriz completa (anônimo, sessão `site`, sessão `panel` sem permissão, `panel` com `site.pages: view`, `panel` só com `site.layout: view` para imagem de `header`/`footer` em rascunho ou histórico, e troca de senha pendente), `404` idêntico para quem não tem acesso, cabeçalhos exatos (`default-src 'none'; frame-ancestors 'none'; sandbox`, `Content-Disposition: inline`, `nosniff`, CORP, `Referrer-Policy: same-origin`), envio acima de `NEXHUB_IMAGE_MAX_BYTES` → `413` com o parcial removido, `GET /site/images` devolve `maxBytes` igual ao configurado, `409 image_in_use` (com perfil restrito a área numa imagem usada por página de outra área, a lista de usos sai só agregada, sem id nem título), job `site.images.gc` (sem referência há 30 dias; arquivo sem linha com mais de 1 h; uma imagem apagada pelo gc gera **um** evento `site.image.delete` com `motivo: "sem_uso"` gravado como sistema) (quickstart 23)
- [ ] T056 [P] [US1] Registrar em `apps/server/test/fixtures/routes-site.ts` as fixtures de `GET/POST /site/pages`, `GET /site/pages/review-count`, `GET/DELETE /site/pages/:id`, `PUT …/draft`, `POST …/submit|return|publish|unpublish|home`, `GET …/refs`, `GET /site/pages/:id/versions`, `POST /site/pages/:id/versions/:n/restore`, `GET /site/slug-available`, `GET /site/area-options`, `GET /site/page-options`, `POST /site/preview` e `POST|GET /site/images`, `GET|PATCH|DELETE /site/images/:id` (anônimo, sessão `site`, sem permissão, com permissão, perfil restrito a área; `refs`, `GET /site/images/:id` e o `409 image_in_use` de `DELETE /site/images/:id` sem id nem título fora da área), e em `apps/server/test/audit-coverage.test.ts` as ações `site.page.create|update (manual e auto)|submit|return|publish|unpublish|sethome|restore|delete` e `site.image.upload|update|delete` (`delete` com `motivo: "manual"` pela rota e `"sem_uso"` pelo gc) com os `summary` de data-model.md "Auditoria"
- [ ] T057 [P] [US1] Testes do modelo do editor em `apps/web/src/admin/modules/site/editor/model/model.test.ts`: comandos `insert`, `move`, `remove`, `duplicate`, `updateProps`, `updateStyle`, `updateResponsive`; comando inválido não muda nada e devolve o motivo; histórico de até 100 passos com agrupamento de edições do mesmo campo em < 1 s; salvar não limpa o histórico; mudança de cor que quebra o contraste do nó ou dos descendentes não é aplicada; trocar o `layout` de uma `Section` para menos colunas com colunas removidas não vazias move o conteúdo para a última coluna mantida num único passo de desfazer (research R22)
- [ ] T058 [P] [US1] Criar `apps/web/test/blocks-registry.test.ts`: `nodeRegistry`, `siteBlocks` e `editorBlocks` com o mesmo conjunto de tipos; cada tipo renderizado com as props de exemplo preenchidas (todos os textos opcionais com conteúdo) falha se há texto visível e `textBearing` devolve `false` (contracts/blocks.md, "Contraste") (FR-014, plan.md Constitution Check pós-design item 3)
- [ ] T059 [P] [US1] Criar `apps/server/test/block-migrations.test.ts` (FR-013, quickstart 47) com os documentos v1 de `packages/shared/src/site/fixtures/` e uma migração de exemplo só de teste: `GET /public/pages/:slug` devolve o documento migrado; `GET /site/pages/:id` devolve o documento convertido para o editor; a leitura não regrava data-model.md `site_pages.draft_doc` nem `site_page_versions.doc`; a regravação no formato novo só acontece no `PUT /site/pages/:id/draft` seguinte; as versões publicadas não mudam; o HTML renderizado pelo `renderDoc` do documento migrado é idêntico ao do original (sem perda, FR-013)
- [ ] T060 [P] [US1] Testes do job de imagens em `apps/server/src/modules/site/images/gc.test.ts`, com relógio falso: data-model.md `site_images.unused_since` preenchido quando a imagem perde a última referência e limpo quando volta a ser usada (por rascunho, histórico, seção salva, modelo e `style.bg.image`); exclusão só depois de 30 dias; arquivo e linha apagados juntos; arquivo de `uploads/site` sem linha com mais de 1 h apagado e com menos de 1 h mantido; execução depois de uma restauração de backup (data-model.md, "Backup e restauração") (Constituição V)
- [ ] T061 [P] [US1] Testes da lista de versões e da restauração de páginas em `apps/server/src/modules/site/page-versions.test.ts` (mínimo da US5, Clarifications "análise 2"): lista da mais nova para a mais antiga com autor, data e número; restaurar a versão n vira rascunho (data-model.md `site_page_versions.doc`, `site_page_versions.title` e `site_page_versions.login_only` passam para `site_pages.draft_doc`, `site_pages.draft_title` e `site_pages.draft_login_only`) com data-model.md `site_pages.draft_rev` + 1, tira da revisão (`site_pages.review_state` → `none`) e encerra as sessões de edição abertas (`restore`); o público não muda até publicar; contraste da versão com o tema publicado atual (`400 contrast_insufficient`); restaurar na página inicial uma versão "somente com login" → `409 home_login_only`; `version` desatualizado → `409`; alcance `own`/`all` e áreas (`404` em leitura, `403` auditado em escrita)
- [ ] T062 [P] [US1] Testes dos comandos de mover da Estrutura em `apps/web/src/admin/modules/site/editor/structure/keymap.test.ts` (mínimo da US6): Alt+↑/↓ (antes e depois do irmão), Alt+→ (`indent` na última coluna da seção anterior ou no fim da grade anterior), Alt+← (`outdent`); foco no nó movido; anúncio `aria-live` em pt-BR com o tipo do bloco, o contêiner de destino e a posição "N de M"; comando inválido (profundidade, `allowedIn`, limites) não muda nada e anuncia o motivo; os mesmos comandos pelo menu "Ações" mínimo por clique (FR-043)
- [ ] T063 [P] [US1] Criar o E2E `apps/server/test/e2e/editor-keyboard.spec.ts` (Chromium e Firefox) com a parte de mover do cenário 29: mover um bloco só com teclado pela Estrutura (Alt+↑/↓, Alt+→ para dentro de uma coluna, Alt+← para fora), foco no nó movido e nunca encoberto pelas barras fixas do editor (WCAG 2.4.11), um passo de desfazer por comando, os mesmos movimentos só com cliques pelo menu "Ações" mínimo (WCAG 2.5.7), alça "Arrastar", botão "Ações" e zonas de soltar com pelo menos 24 × 24 px (WCAG 2.5.8), salvar e publicar; e criar `apps/server/test/a11y/builder.spec.ts` com o axe `wcag22aa` **com o canvas** na lista de páginas, no editor, no histórico e nas imagens (ampliado em T145)
- [ ] T064 [US1] **Primeira tarefa do editor** (plan.md, "Ordem dentro da etapa 1"): spike no repositório que confirma a medição do protótipo — `DndRoot` mínimo com o nonce de `cspNonce()` em `apps/web/src/admin/modules/site/editor/dnd/DndRoot.tsx` e um campo ProseMirror mínimo em `apps/web/src/admin/modules/site/editor/richtext/RichTextField.tsx`, montados na tela de teste `apps/web/src/admin/modules/site/editor/spike/CspProbe.tsx` (rota lazy do painel); criar `apps/server/test/e2e/editor-csp.spec.ts` (Chromium e Firefox, servidor real) com zero `securitypolicyviolation` na carga, num arrasto com mouse e teclado e na digitação com formatação no campo; casos negativos (`<style>` por `innerHTML` e `setAttribute("style")` bloqueados); nenhum cabeçalho CSP com `'unsafe-inline'`; acrescentar a `apps/web/test/bundle.test.ts` o orçamento do construtor (chunks somados ≤ 250 KB gzip); registrar a decisão ProseMirror direto × TipTap 3.35.1 (research R28) em `specs/002-site-builder/research.md`, R28, antes de seguir; se o TipTap for escolhido, atualizar também em `specs/002-site-builder/plan.md` a tabela "Primary Dependencies" (o que resolve, alternativa nativa, manutenção e licença) e o Constitution Check VI, e as listas de pacotes de T002, T003, T005 e T169 (Constituição VI) (quickstart 34)
- [ ] T065 [P] [US1] E2E `apps/server/test/e2e/pages.spec.ts`: cenários 2 (montar e publicar, inclusive a aba anônima antes e depois), 3, 4 (`rev_mismatch` entre duas abas), 5 (revisão, devolução, reenvio; lista "Aguardando publicação" filtrada por área), 6 (endereço e sugestão), 21 (aviso de referências e exclusão pelo Editor), 22 (página inicial protegida), 23 (imagens pela tela e pela API) e 27 (parte da página: lista de versões, restaurar e publicar; e a restauração do cenário 5, que tira da revisão); usa os helpers de T045
- [ ] T066 [P] [US1] E2E `apps/server/test/e2e/editor-dnd.spec.ts` (Chromium e Firefox): soltar na coluna vazia da direita, da esquerda e de uma seção aninhada, e da paleta direto para uma coluna vazia; a zona vazia mostra "Solte um bloco aqui"; um único passo de desfazer por arrasto; depois da soltura com o mouse, foco no nó movido e anúncio mínimo em pt-BR com o tipo do bloco, o contêiner e a posição reais (FR-043); com `reducedMotion: "reduce"`, soltura sem animação (`document.getAnimations()` vazio, FR-045) (quickstart 31 e a soltura do cenário 32)
- [ ] T067 [P] [US1] E2E `apps/server/test/e2e/autosave.spec.ts`: cenário 28 da etapa 1 (indicador "Salvo às hh:mm", um evento por sessão, Salvar manual abre sessão nova, conflito entre abas para o salvamento automático com aviso; fechar a aba com documento acima de 60 KiB e reabrir em outra aba: "Recuperar alterações não salvas" a partir do `localStorage`; sair da conta apaga a cópia; entrar com outra conta apaga as chaves de outro `userId`; cópia com mais de 7 dias descartada ao abrir o editor (relógio falso); troca de área com `campos.area`) e cenário 46 (manutenção durante a edição)
- [ ] T068 [P] [US1] E2E `apps/server/test/e2e/freedom.spec.ts`, parte da etapa 1: cenários 36 (contraste bloqueado na interface e na API) e 37 (ocultar no celular e ocultar no tablet, recusa de ocultar nos três, empilhar por tamanho de tela; canvas × pré-visualização × site em 360, 800 e 1280 px, com o bloco oculto no tablet conferido em 800 px; aceite US7-2 e US7-4)

### Implementation for User Story 1

- [ ] T069 [US1] Implementar `apps/server/src/modules/site/pages.service.ts`: criar em branco (data-model.md `site_pages.slug` com as palavras reservadas, `site_pages.area_id` validada por `ctx.service("access")`, `site_pages.owner_id`, `site_pages.draft_rev` = 1, `site_pages.created_by`, `site_pages.created_at`), salvar (data-model.md `site_pages.draft_title`, `site_pages.draft_login_only`, `site_pages.draft_doc`, `site_pages.draft_rev` + 1, `site_pages.slug` só enquanto `site_pages.first_published_at` é nulo, `site_pages.area_id`, `site_pages.review_state` de `pending` para `none`, `site_pages.version`, `site_pages.updated_by`, `site_pages.updated_at`), enviar e devolver (data-model.md `site_pages.review_state`, `site_pages.review_comment` só em `returned`, `site_pages.submitted_by`, `site_pages.submitted_at`, `site_pages.reviewed_by`, `site_pages.reviewed_at`), publicar (data-model.md `site_page_versions.page_id`, `site_page_versions.doc`, `site_page_versions.number` n+1, `site_page_versions.title`, `site_page_versions.login_only`, `site_page_versions.rev`, `site_page_versions.created_by`, `site_page_versions.created_at`, `site_pages.live_version_id`, `site_pages.live_rev`, `site_pages.first_published_at`, `site_pages.published_by`, `site_pages.published_at`, poda ≤ n+1−50), despublicar, trocar a inicial (data-model.md `site_pages.is_home`; alvo publicado e não "somente com login", senão `409 home_login_only`) e excluir, todos com `authz.filter`, transações e eventos de data-model.md "Transições"
- [ ] T070 [US1] Implementar `apps/server/src/modules/site/edit-sessions.ts` (abrir, atualizar e encerrar sessões: data-model.md `site_edit_sessions.token` de 12 caracteres base 36, `site_edit_sessions.target_kind`, `site_edit_sessions.target_id`, `site_edit_sessions.target_key`, `site_edit_sessions.user_id`, `site_edit_sessions.started_at`, `site_edit_sessions.last_save_at`, `site_edit_sessions.first_rev`, `site_edit_sessions.last_rev`, `site_edit_sessions.saves`, `site_edit_sessions.closed_at`, `site_edit_sessions.close_reason`; vencida encerrada antes de abrir outra na mesma transação) e o job diário `site.edit_sessions.prune` (primeiro encerra as vencidas que ninguém retomou, gravando data-model.md `site_edit_sessions.closed_at` e `site_edit_sessions.close_reason` `inactivity` ou `max_duration` pela mesma regra do salvamento; depois apaga as encerradas há mais de 180 dias), ligados a `pages.service.ts` e registrados em `apps/server/src/modules/site/index.ts`
- [ ] T071 [P] [US1] Implementar o parser e o saneador de imagens em `apps/server/src/modules/site/images/parse.ts` e `apps/server/src/modules/site/images/sanitize.ts` (research R11; JS puro, sem dependência; limites de data-model.md `site_images.width` e `site_images.height`)
- [ ] T072 [US1] Implementar `apps/server/src/modules/site/images/store.ts` (stream para `data/tmp` com contador, fsync, rename para `uploads/site/<sha256>.<ext>`, criando a pasta `uploads/site` quando ela não existe, inclusive depois de restaurar um backup da 001 (FR-046); data-model.md `site_images.sha256`, `site_images.mime`, `site_images.ext`, `site_images.bytes` ≤ `NEXHUB_IMAGE_MAX_BYTES`, `site_images.width`, `site_images.height` de exibição, `site_images.version`, `site_images.uploaded_by`, `site_images.uploaded_at`), `apps/server/src/modules/site/images/access.ts` (`lookup` público/restrito/interno por `site_refs`, registrado como `publicFiles` `dir` em `/media/site` em `apps/server/src/modules/site/index.ts`) e `apps/server/src/modules/site/images/gc.ts` (job `site.images.gc`: marca data-model.md `site_images.unused_since` quando a imagem fica sem linha em `site_refs` e o limpa quando ela volta a ter; apaga a imagem quando `site_images.unused_since` tem mais de 30 dias; remove arquivos de `uploads/site` sem linha no banco com mais de 1 h (data-model.md, "Backup e restauração"); cada exclusão grava `site.image.delete` com `{ sha256, motivo: "sem_uso" }` como sistema, FR-035)
- [ ] T073 [US1] Implementar as rotas de imagens em `apps/server/src/modules/site/images/routes.ts` (`POST` com `streamingBody`, `GET` paginado com `usageCount` e `maxBytes` = `NEXHUB_IMAGE_MAX_BYTES`, `GET /:id` com "onde é usada" filtrado e `hidden`, `PATCH` de data-model.md `site_images.alt_default`, `DELETE` com `409 image_in_use`; permissões de research R14; auditoria `site.image.*`), montadas pelo módulo em `apps/server/src/modules/site/index.ts`
- [ ] T074 [US1] Implementar as rotas de páginas e a pré-visualização em `apps/server/src/modules/site/routes.ts` (todas as rotas de "Páginas" de contracts/api.md, exceto o histórico: a lista de versões e a restauração ficam na T075 (US1) e a leitura da versão n fica na US5 (T138); `PUT …/draft` e `POST /site/preview` com `bodyLimitBytes` 1,25 MiB; `POST /site/preview` com `target: "page"`, `globals` e `as`, aviso `globals_live_only`) e registrá-las em `apps/server/src/modules/site/index.ts`
- [ ] T075 [US1] Implementar a lista de versões e a restauração de páginas (mínimo da US5) em `apps/server/src/modules/site/pages.service.ts` (data-model.md `site_page_versions.number`, `site_page_versions.created_by`, `site_page_versions.created_at`, `site_page_versions.doc` copiado para `site_pages.draft_doc`, `site_page_versions.title` copiado para `site_pages.draft_title` e `site_page_versions.login_only` copiado para `site_pages.draft_login_only`, a versão nunca reescrita; na página inicial, versão "somente com login" → `409 home_login_only`; `site_pages.draft_rev` + 1, `site_pages.review_state` → `none`, `site_pages.version`; contraste com o tema publicado; sessões de edição encerradas com `restore`; auditoria `site.page.restore`) e as rotas `GET /site/pages/:id/versions` e `POST /site/pages/:id/versions/:n/restore` em `apps/server/src/modules/site/routes.ts`
- [ ] T076 [P] [US1] Criar o cliente tipado do site em `apps/web/src/admin/modules/site/api.ts` e o registro do módulo de admin (menu "Site" com Páginas, Aguardando publicação com contador, Imagens; rotas lazy) em `apps/web/src/admin/modules/site/index.ts` e `apps/web/src/admin/modules/index.ts`
- [ ] T077 [P] [US1] Criar as telas de páginas em `apps/web/src/admin/modules/site/pages/` (após T076; lista com busca, situação e estado de revisão de cada página, FR-020b, e filtros de situação e revisão; "Nova página" com título, endereço sugerido por `slugify` e conferido por `slug-available`, área por `area-options`; "Aguardando publicação")
- [ ] T078 [US1] Implementar o modelo do editor em `apps/web/src/admin/modules/site/editor/model/` (reducer imutável `{ doc, selection, clipboard, history, dirty, saved }`, comandos sobre `packages/shared/src/site/tree.ts`, histórico com agrupamento, índice `id → { pai, posição, profundidade }` por `useMemo`; research R22)
- [ ] T079 [US1] Implementar o adaptador de arrastar em `apps/web/src/admin/modules/site/editor/dnd/` (único lugar com `@dnd-kit/*`: `DndRoot` com o nonce de `cspNonce()` no `StyleInjector`, `useNodeDrag`, `useSlotDrop`, `usePaletteDrag`; o modelo só muda no fim do arrasto, com um único comando `move`/`insert`; cancelar não muda nada; com `prefers-reduced-motion: reduce`, sem animação de soltura, FR-045) e o detector de colisão próprio `collision.ts` (zona mais interna sob o ponteiro, depois o item mais próximo)
- [ ] T080 [US1] Implementar o canvas em `apps/web/src/admin/modules/site/editor/canvas/` (`Canvas` com o `renderDoc` do site e o gancho `wrapNode`/`renderSlot`, `NodeFrame` com seleção, rótulo, alça "Arrastar <rótulo>" e botão "Ações", `SlotZone` com "Solte um bloco aqui", classes de largura Celular 390/Tablet 768/Computador 1280, nó oculto esmaecido com selo, `CanvasStyles` com um único `<style nonce>` do `generateNodeCss`/`generateThemeCss`)
- [ ] T081 [US1] Implementar a paleta em `apps/web/src/admin/modules/site/editor/palette/BlockPalette.tsx` (botões que inserem e itens arrastáveis, com os tipos permitidos no lugar selecionado)
- [ ] T082 [US1] Implementar a árvore ARIA compartilhada em `apps/web/src/admin/modules/site/shared/TreeView.tsx` (↑/↓, →/←, Home/End, busca por letras, padrão *treeview*) e o painel Estrutura em `apps/web/src/admin/modules/site/editor/structure/StructurePanel.tsx`, sincronizado com a seleção do canvas (os comandos de teclado de mover entram em T083, ainda na US1; os demais atalhos ficam na US6)
- [ ] T083 [US1] Implementar os comandos de mover da Estrutura (mínimo da US6): `moveUp`, `moveDown`, `indent` e `outdent` no modelo em `apps/web/src/admin/modules/site/editor/model/` e o mapa de teclas inicial em `apps/web/src/admin/modules/site/editor/structure/keymap.ts` (Alt+↑/↓, Alt+→, Alt+←), ligado a `apps/web/src/admin/modules/site/editor/structure/StructurePanel.tsx`, e o menu "Ações" mínimo por clique em `apps/web/src/admin/modules/site/editor/structure/NodeActionsMenu.tsx` ("Mover para cima", "Mover para baixo", "Mover para dentro", "Mover para fora"), usado pela Estrutura e pelo `NodeFrame` do canvas (alternativa por ponteiro simples, WCAG 2.5.7); com o foco no nó movido e um anúncio mínimo em pt-BR numa região `aria-live` com o tipo do bloco, o contêiner de destino e a posição "N de M" ("Texto movido para a coluna 2, posição 1 de 3"), e o motivo de um comando inválido anunciado do mesmo jeito (FR-043), inclusive depois de cada soltura com o mouse no canvas (adaptador da T079, mesma região `aria-live`); os demais atalhos, o restante do menu "Ações", o "Mover para…", o arrasto por teclado e os anúncios completos ficam na US6 (research R22)
- [ ] T084 [P] [US1] Implementar o campo de texto formatado em `apps/web/src/admin/modules/site/editor/richtext/` (único lugar com `prosemirror-*`: esquema igual à AST, barra de ferramentas em pt-BR, diálogo de link com `linkSchema`, conversão por `richtext-convert.ts`; desfazer interno vira um passo ao sair do campo)
- [ ] T085 [US1] Implementar os campos em `apps/web/src/admin/modules/site/editor/fields/` (Text, Textarea, Number, Select nativo, Toggle, Spacing da escala, Link com tipo e seletor de página por `page-options`, List com adicionar/remover/subir/descer, Table com cabeçalho e até 8 × 100, Image com escolher da biblioteca ou enviar; após T076 e T091: usa o cliente e a biblioteca)
- [ ] T086 [US1] Implementar o campo Color em `apps/web/src/admin/modules/site/editor/fields/Color.tsx` (paleta do tema como grupo de opções, "Cor personalizada" `#RRGGBB` e `input type="color"`, contraste atual e mínimo em pt-BR com o nó afetado (FR-010), "Usar cor de texto automática", cor recusada não aplicada) e o painel de propriedades em `apps/web/src/admin/modules/site/editor/properties/` com as abas "Conteúdo", "Aparência" (fundo cor ou imagem com véu, cor do texto, espaçamentos, borda, cantos, sombra, tamanho de texto, alinhamento; FR-010) e "Tamanho de tela" (ocultar no celular, no tablet ou no computador, com a recusa de ocultar nos três, contracts/blocks.md, "Estilo"; empilhar abaixo do celular, do tablet ou nunca, com "nunca" só em layouts de até 2 colunas; ordem das colunas; FR-010b); trocar o `layout` de uma `Section` para menos colunas com colunas removidas não vazias pede confirmação e move o conteúdo para a última coluna mantida num único comando desfazível (contracts/blocks.md, "Section")
- [ ] T087 [US1] Criar as definições de campos dos blocos em `apps/web/src/admin/modules/site/editor/blocks/` (`editorBlocks`: rótulo, ícone, campos e valores iniciais de Section, Column, Grid, Text, Image, Button, Table, LinkBar, SiteLogo, FooterContacts)
- [ ] T088 [US1] Implementar o salvamento automático em `apps/web/src/admin/modules/site/editor/autosave/` (`useAutosave` a cada 30 s com alterações e ao sair, `autosave: true`, `themeVersionId`; indicador "Salvo às 14:32"/"Salvando…"/"Alterações não salvas" com a hora por `format.ts`; cópia local em `apps/web/src/admin/modules/site/editor/autosave/draft-storage.ts` no `localStorage` (sobrevive ao fechamento da aba; chave `nexhub.draft.<userId>.<kind>.<id|key>` com o `version` de base; gravação síncrona em `pagehide`/`beforeunload`; apagada, conforme a FR-017a, quando o salvamento é confirmado, ao sair da conta, ao entrar com outra conta, ao descartar a recuperação e depois de 7 dias; aviso em `QuotaExceededError`), "Recuperar alterações não salvas" ao reabrir o documento; o `logout` do painel apaga as chaves `nexhub.draft.*`; `409` para os automáticos com aviso; `400 contrast_insufficient` pausa até a verificação local passar; `beforeunload` e `keepalive` só até 60 KiB, com o teto de 64 KiB do navegador como folga; FR-017a, research R25)
- [ ] T089 [US1] Montar o `EditorScreen` (alvo `target: "page"`) em `apps/web/src/admin/modules/site/editor/index.tsx` com `lazy()`, `apps/web/src/admin/modules/site/editor/i18n.ts` (todos os textos em pt-BR; o botão de gravação manual se chama "Salvar") e `apps/web/src/admin/modules/site/editor/editor.css` (servido por `'self'`), com migração ao abrir (FR-013) e mensagem para tipo de versão desconhecida
- [ ] T090 [P] [US1] Criar a pré-visualização em `apps/web/src/admin/modules/site/preview/` (após T076; `POST /site/preview`, `renderDoc` + `Header`/`Nav`/`Footer` do site, globais em rascunho ou publicados, como "visitante sem login" (padrão, `as: "anonymous"`) ou "visitante com login" (`as: "login"`) conforme a FR-018, três larguras, folhas geradas no `<style nonce>`; guarda o `draftRev` pré-visualizado para publicar)
- [ ] T091 [P] [US1] Criar a biblioteca de imagens em `apps/web/src/admin/modules/site/images/` (após T076; lista, envio com redução no navegador só acima de 2.560 px, recusa antes de enviar acima do limite efetivo `maxBytes` de `GET /site/images` com "A imagem tem X MB; o limite é Y MB" (MB = 1.048.576 bytes, uma casa decimal com vírgula, por `format.ts`; FR-016, FR-044, research R11), `img.decode()`, texto alternativo padrão, "onde é usada", excluir)
- [ ] T092 [US1] Criar as ações da página em `apps/web/src/admin/modules/site/pages/PageActions.tsx` (Publicar com o `draftRev` da pré-visualização e aviso de `rev_mismatch`, Enviar para revisão, Devolver com comentário, comentário visível para a autora, Despublicar, Tornar inicial, Excluir e Despublicar com o aviso de quantas referências existem por `GET …/refs` (FR-024a); avisos `broken_link`, `restricted_link`, `image_missing`, `incomplete`)
- [ ] T093 [US1] Criar a tela mínima de histórico em `apps/web/src/admin/modules/site/pages/HistoryScreen.tsx` (mínimo da US5): lista de versões publicadas (número, data e hora por `format.ts`, autor) e "Restaurar como rascunho" com confirmação e aviso de `contrast_insufficient`, aberta pela ação "Histórico" em `apps/web/src/admin/modules/site/pages/PageActions.tsx`; a pré-visualização de uma versão e o uso por menu e layout ficam na US5
- [ ] T094 [US1] Ampliar `apps/server/test/e2e/editor-csp.spec.ts` com o roteiro completo sobre o editor real (Chromium e Firefox): arrasto com mouse e teclado, cor livre, texto formatado, tabela, troca de largura, desfazer, salvar e publicar, com zero `securitypolicyviolation`; remover a tela de teste `apps/web/src/admin/modules/site/editor/spike/` (quickstart 34)

**Checkpoint**: uma página montada no construtor é pré-visualizada, publicada e vista no endereço escolhido; rascunho não afeta o público; `editor-csp` sem violações nos dois navegadores; contraste e opções por tamanho de tela funcionando; um bloco movido só com teclado pela Estrutura; uma versão anterior restaurada e publicada (quickstart 2–7, 21–23, 27 (página), 28 (etapa 1), 29 (mover), 31, 34, 36, 37, 46, 47). O que entra na `main` cumpre os Princípios IV e VII; a tag de versão fica para o fim da fase (ver "Implementation Strategy")

---

## Phase 4: User Story 2 - Navegar pelo site público (Priority: P1) 🎯 MVP

**Goal**: casco público com roteador, cabeçalho, menu, rodapé e tema publicados, páginas
publicadas, 404 sem revelar rascunho, páginas "somente com login" com login próprio do site, PWA
sem guardar conteúdo restrito

**Independent Test**: quickstart cenários 1, 9–13, 14 (só com a página "somente com login"),
15–18, 35, 49 (sem o tema e o diretório), 50 e 51; com a semente (ou páginas,
menu, cabeçalho e rodapé publicados), visitante sem login navega por teclado, em 360 px e sem rede

### Tests for User Story 2 ⚠️

- [ ] T095 [P] [US2] Testes das rotas públicas em `apps/server/src/modules/site/public.routes.test.ts`: `/public/chrome` (menu filtrado de páginas despublicadas, excluídas e restritas sem sessão; grupos vazios saem; `styles` com os endereços; `loginAvailable`; `session` mesmo com login desligado); `/public/pages/home` nunca `401`; `/public/pages/:slug` com `404` idêntico para inexistente, rascunho e despublicada com e sem sessão; restrita → `401 login_required` sem título nem blocos; troca pendente → `401 must_change_password`; documento migrado, validado e resolvido com nós inválidos retirados; `Vary: Cookie`
- [ ] T096 [P] [US2] Testes do login do site em `apps/server/src/modules/auth/public-login.test.ts`: sessão `channel = "site"`; Administrador recusado com o mesmo `401` e o mesmo tempo, contando falha em `s:` e auditando `denied` com `perfil_administrador`; bloqueio por `s:` sem afetar `u:`; no máximo 10 logins do site na fila do scrypt; `404 site_login_disabled` em `login` e `password` sem demanda; `logout` e `session` sempre ativas; `password` só com troca obrigatória (sessão `panel` → `401`, `site` sem pendência → `403`), encerrando as outras sessões `site` e mantendo as `panel`; `/auth/me` com sessão `site` → `401`; nenhuma linha de log com o nome de usuário ou a senha fora do evento de auditoria (research R5) (FR-037b, research R15)
- [ ] T097 [P] [US2] Registrar em `apps/server/test/fixtures/routes-site.ts` as fixtures de `GET /public/chrome`, `GET /public/pages/home`, `GET /public/pages/:slug` e, em `apps/server/test/fixtures/routes.ts` (seção do `auth`), de `POST /public/auth/login|logout|password` e `GET /public/auth/session`; acrescentar em `apps/server/test/audit-coverage.test.ts` `auth.login`, `auth.logout` e `auth.password` com `{ canal: "site" }` e a recusa de Administrador
- [ ] T098 [P] [US2] E2E `apps/server/test/e2e/site.spec.ts`: cenários 1 (semente), 9 (navegação por teclado, foco de duas cores e nunca encoberto pelo cabeçalho, título da aba, menu no celular com alvos de pelo menos 24 × 24 px, sem rolagem horizontal em 360 px, inclusive numa seção 1-1 com `stackOn: "never"` e numa tabela de 8 colunas), 10 (404 sem revelar rascunho), 11 (links externos), 34 (no site, 0 `[style]` e 0 `<style>` no DOM) e 35 (soma da primeira visita a `#/` com cache limpo ≤ 500 KiB (512.000 bytes) sem imagens de conteúdo e carga completa < 2 s na página inicial da semente e na página de referência "todos os blocos" com rede emulada pelo CDP de 10 Mbit/s e 20 ms de RTT, até o evento `load` com as imagens do conteúdo (`/media/site/*`) fora da medida, bloqueadas no e2e, mais 500 ms sem requisição pendente; SC-005) e 51 (`/public/pages/*` atrasado em 3 s pelo roteamento do Playwright: cabeçalho, menu, rodapé e "Carregando…" aparecem antes do conteúdo; FR-037); e a troca do nome do site pelo painel, conferindo o `SiteLogo` e o `document.title` em duas páginas (FR-026); usa os helpers de T045
- [ ] T099 [P] [US2] E2E `apps/server/test/e2e/site-login.spec.ts`: cenários 12 (página "somente com login", item de menu, folha `404`/`no-store`, colar a senha e `autocomplete` no login (WCAG 3.3.8), sair limpa a outra aba em até 1 s), 13 (login do site fora das faixas; `#/admin` recusado; Administrador recusado), 14 (login desligado e ligado pela demanda do site), 15 (bloqueio separado), 16 (troca obrigatória pelo site), 17 (sessão expirada e conta desativada: o conteúdo restrito some na próxima requisição, navegação ou volta à aba; sair limpa todas as abas em até 1 s; FR-037c), 18 (app instalado sem rede, Cache Storage só com o casco, nonce do casco offline) e 50 (sair depois de despublicar a última página restrita); usa os helpers de T045
- [ ] T100 [P] [US2] Criar `apps/web/test/pwa.test.ts` (o arquivo ainda não existe; usa `publicShell` e `SW_FILE` de `apps/web/pwa/plugin.ts`, como `apps/web/test/bundle.test.ts`): o pré-cache não contém `/api/`, `/media/`, `/site-css/` nem chunks do painel e do construtor; o service worker não intercepta esses caminhos (research R16)
- [ ] T101 [P] [US2] Criar `apps/web/test/public-shell-text.test.ts`: os textos visíveis de `apps/web/src/public/**` e `apps/web/src/site/**` estão na lista de `packages/shared/src/i18n/site-messages.ts` (SC-003, quickstart 49)
- [ ] T102 [P] [US2] Criar `apps/server/test/a11y/site.spec.ts`: axe `wcag22aa` nas três larguras na página inicial, na página de referência "todos os blocos" (T045), no 404, no aviso de login, no login e na troca de senha do site, com os dados criados pelos helpers de T045 (FR-042, SC-006)

### Implementation for User Story 2

- [ ] T103 [US2] Implementar `apps/server/src/modules/site/public.routes.ts` (`GET /public/chrome` e `GET /public/pages/home|:slug` com `ipRestricted: false`, sessão opcional, `Vary: Cookie`, documento da versão publicada migrado, validado e resolvido, `styles`) e registrá-las em `apps/server/src/modules/site/index.ts`
- [ ] T104 [US2] Extrair as funções de login, bloqueio e troca de senha de `apps/server/src/modules/auth/routes.ts` sem duplicar lógica e implementar `apps/server/src/modules/auth/public-routes.ts` (`/public/auth/login|logout|session|password` com `ipRestricted: false` e `sessionChannels`, `csrfTokenExempt: true` só no `login`, com a verificação de `Origin` do middleware global como em `apps/server/src/modules/auth/routes.ts`; chave `s:` em data-model.md `auth_login_attempts.key` e `auth_lockouts.key`, cota de 10 na fila, recusa de Administrador, `publicLoginAvailable()`), registradas em `apps/server/src/modules/auth/index.ts`
- [ ] T105 [US2] Reescrever o casco público em `apps/web/src/public/index.tsx` como roteador por hash (`#/`, `#/p/:slug`, `#/entrar`, `#/trocar-senha`, 404) com "Pular para o conteúdo", `<main tabindex="-1">` focado a cada navegação, `/public/chrome` buscado de novo ao carregar e a cada navegação (FR-037, SC-002), `document.title = "<título> — <nome do site>"` e `<div class="nx-site">` como contêiner de consulta; cliente em `apps/web/src/public/api.ts` e sessão em `apps/web/src/public/session.ts` (`BroadcastChannel("nexhub-sessao")`, releitura em `visibilitychange` e `pageshow`, estado limpo ao sair ou em `401`: os gatilhos da FR-037c) (research R16, R20)
- [ ] T106 [US2] Implementar `apps/web/src/public/PageView.tsx` (renderiza com `renderDoc`, aviso de login sem conteúdo, "Carregando…" no lugar do conteúdo com cabeçalho, menu e rodapé já exibidos (FR-037), "Sem conexão…" com o nome guardado) e `apps/web/src/public/styles.ts` (`<link>` das folhas de tema, cabeçalho, rodapé e página; troca o conteúdo quando a folha nova carregou ou após 1,5 s; remove o `<link>` da página restrita ao sair)
- [ ] T107 [P] [US2] Criar `apps/web/src/public/LoginPage.tsx` (aviso fixo de que administradores entram pelo painel, contagem do bloqueio, foco e leitores de tela; `autocomplete="username"` e `autocomplete="current-password"`, sem bloquear colar, WCAG 3.3.8, FR-042) e `apps/web/src/public/ChangePasswordPage.tsx` (só a troca obrigatória, com o indicador da política)
- [ ] T108 [US2] Ajustar o service worker em `apps/web/pwa/service-worker.js` e `apps/web/pwa/plugin.ts` (não tocar em `/api/`, `/media/` e `/site-css/`; fallback offline com o `index.html` e o cabeçalho CSP guardados) e manter só `nexhub.site.name` no armazenamento local
- [ ] T109 [US2] Acrescentar ao CSS do casco em `apps/web/src/styles/index.css` o contêiner `nx` (`container-type: inline-size`), o anel de foco de duas cores, `scroll-padding-top` com a altura do cabeçalho (WCAG 2.4.11), alvos do menu com pelo menos 24 × 24 px (WCAG 2.5.8), `prefers-reduced-motion: reduce` zerando (duração 0) todas as transições e animações do casco, do menu e do bloco Diretório (FR-045), e remover a paleta fechada de fundo de seção da 001

**Checkpoint**: o site público mostra a semente e o conteúdo publicado, com login do site, 404 e sem rede; o bundle público continua sem nada do editor (quickstart 1, 9–13, 14 (só com a página "somente com login"), 15–18, 35, 49 (sem o tema e o diretório), 50 e 51). Com a US1, fecha o MVP: merge na `main` permitido depois da revisão parcial da T172 (T028, T071 e T104), cumprindo a constituição com duas exceções justificadas na Complexity Tracking (isenção do token CSRF no login do site; bloco Diretório na pasta neutra) (a US1 traz o mínimo da US5 e da US6); a tag de versão só no fim da fase

---

## Phase 5: User Story 3 - Editar menu, cabeçalho e rodapé (Priority: P2) · cabeçalho e rodapé no construtor da etapa 1

**Goal**: rascunho, salvamento automático, pré-visualização e publicação de `nav`, `header` e
`footer`; editor de menu em árvore; cabeçalho e rodapé no mesmo `EditorScreen`

**Independent Test**: quickstart cenários 19–21; editar menu, cabeçalho e rodapé, pré-visualizar,
publicar e conferir duas páginas

### Tests for User Story 3 ⚠️

- [ ] T110 [P] [US3] Testes dos globais em `apps/server/src/modules/site/globals.test.ts`: salvar (manual e automático, com a regra de sessões), publicar na ordem `draftRev` → `version` → documento, contraste de `header` e `footer` com o tema publicado, `NavDoc` com 2 níveis e 50 itens, avisos de página indisponível no `nav` (FR-024), poda acima de 50 versões publicadas (FR-021), cabeçalho e rodapé só com os blocos permitidos (FR-025), `site.navigation` × `site.layout`
- [ ] T111 [P] [US3] Registrar em `apps/server/test/fixtures/routes-site.ts` as fixtures de `GET /site/globals/:key`, `PUT /site/globals/:key/draft` e `POST /site/globals/:key/publish` para `nav`, `header` e `footer`, e em `apps/server/test/audit-coverage.test.ts` `site.nav|header|footer.update` (manual e auto) e `.publish`
- [ ] T112 [P] [US3] E2E `apps/server/test/e2e/nav-layout.spec.ts`: cenários 19 (grupo com 3 páginas e 1 link externo, reordenar com Alt+↑/↓ na árvore, rodapé, pré-visualizar com o menu em rascunho, publicar, menu novo na navegação seguinte de uma aba já aberta sem recarregar, duas páginas), 20 (item para página despublicada) e 21 (link do rodapé para página excluída some)

### Implementation for User Story 3

- [ ] T113 [US3] Implementar `apps/server/src/modules/site/globals.service.ts` para `nav`, `header` e `footer`: salvar (data-model.md `site_globals.draft_doc`, `site_globals.draft_rev`, `site_globals.version`, `site_globals.updated_by`, `site_globals.updated_at`), salvamento automático com `edit-sessions.ts` (data-model.md `site_edit_sessions.target_key`), publicar (data-model.md `site_global_versions.number`, `site_global_versions.doc`, `site_global_versions.rev`, `site_global_versions.created_by`, `site_global_versions.created_at`, `site_globals.live_version_id`, `site_globals.live_rev`, `site_globals.published_by`, `site_globals.published_at`, poda de 50) e as referências (data-model.md `site_refs.source_kind` `global_draft`/`global_version`, `site_refs.source_id` 0 no rascunho e id da versão na publicada, `site_refs.source_key`, `site_refs.target_kind`, `site_refs.target_id`)
- [ ] T114 [US3] Implementar as rotas `GET /site/globals/:key`, `PUT /site/globals/:key/draft` (`bodyLimitBytes` 1,25 MiB) e `POST /site/globals/:key/publish` em `apps/server/src/modules/site/routes.ts`, e os alvos `header` e `footer` de `POST /site/preview`
- [ ] T115 [P] [US3] Criar o editor de menu em `apps/web/src/admin/modules/site/nav/` (usa `TreeView`; inserir página interna, link externo e grupo; Alt+↑/↓ e Alt+→/← para ordem e nível; aviso "aponta para uma página indisponível"; salvamento automático, pré-visualizar e publicar)
- [ ] T116 [P] [US3] Criar as telas de cabeçalho e rodapé em `apps/web/src/admin/modules/site/layout/` (o `EditorScreen` com o alvo `target` `header`/`footer`, paleta restrita aos blocos permitidos, pré-visualizar e publicar) e acrescentar "Menu" e "Layout" ao menu do módulo em `apps/web/src/admin/modules/site/index.ts`

**Checkpoint**: menu, cabeçalho e rodapé publicados aparecem em todas as páginas; recusas auditadas (quickstart 19–21)

---

## Phase 6: User Story 4 - Diretório de departamentos e sistemas com busca (Priority: P2)

**Goal**: cadastro de categorias, departamentos e sistemas, visibilidade por campo, CSV com
pré-visualização e o bloco Diretório com busca no navegador

**Independent Test**: quickstart cenários 14 (parte do ramal, **(US4)**), 24–26; cadastrar, inserir o bloco
numa página publicada e buscar como visitante

### Tests for User Story 4 ⚠️

- [ ] T117 [P] [US4] Testes do serviço do diretório em `apps/server/src/modules/directory/service.test.ts`: CRUD de categorias, departamentos e sistemas com `version`; `acronym_taken`, `name_taken` (nome de sistema e nome de categoria repetido no mesmo tipo, sem diferenciar maiúsculas), `category_kind`, `category_in_use`, `department_cycle`; exclusão com `SET NULL` dos filhos e sistemas; reordenação com `order_mismatch`; Editor exclui (P12); e testes da visibilidade em `apps/server/src/modules/directory/visibility.test.ts`: `PUT` atômico (uma linha inválida, com `entity`/`field` fora da lista fechada ou `visibility` desconhecida, não grava nenhuma), `409 version_mismatch` com `version` desatualizado, `updated_by`/`updated_at` gravados, auditoria `directory.visibility.update` com `alterados`, e `publicLoginAvailable()` ligado ao passar um campo para `login` e desligado ao voltar (Constituição V)
- [ ] T118 [P] [US4] Testes da projeção pública em `apps/server/src/modules/directory/public.routes.test.ts`: anônimo só `public`, com sessão `public` e `login`, `hidden` nunca; só ativos; referência a departamento inativo omitida; `url` e `email` revalidados e omitidos se inválidos; campos vazios não enviados; ordem por categoria, `position` e nome; `kinds` e `categories`; `Vary: Cookie` (FR-030, FR-047)
- [ ] T119 [P] [US4] Teste de desempenho da busca em `apps/server/test/directory-search.test.ts`: a função pura de busca do bloco em `packages/shared/src/site/directory-search.ts` (criada em T126; normalização NFD, sem acentos, minúsculas, `includes` nos campos recebidos, inclusive telefone e nome de sistema) sobre 2.000 itens responde em < 500 ms por tecla, medida em Node no CI (escopo da medida da FR-028: só a função de busca; renderização e anúncio fora; SC-004)
- [ ] T120 [P] [US4] Criar `apps/server/test/fixtures/csv/departamentos-300.csv` (3 e-mails inválidos) e `apps/server/test/fixtures/csv/planilha.xlsx.csv` (um `.xlsx` renomeado) e testes de CSV em `apps/server/src/modules/directory/csv.test.ts` conforme [contracts/csv-diretorio.md](contracts/csv-diretorio.md): cabeçalho, codificação, bytes iniciais (NUL, caracteres de controle fora de TAB/CR/LF e assinaturas `PK\x03\x04`, `%PDF`, `MZ` recusam o arquivo com `422 csv_invalid` e a mensagem pt-BR; Constituição I), casamento por sigla e por nome, motivos de recusa em pt-BR, categorias criadas, `planHash` e `409 plan_changed`, `csv_invalid`, `csv_too_large` (2 MiB, 2.000 linhas), commit atômico, exportação e planilha de exemplo com BOM, `;` e proteção contra fórmulas, reimportação "sem mudança", permissões `create`/`edit` conferidas pelo serviço; regra 3 (coluna ausente não é tocada; célula vazia limpa o campo opcional, exceto `ordem`, `ativo` e `tipo`, que mantêm o valor); regra 5 (`sigla_superior` apontando para linha recusada recusa a dependente, com o motivo); regra 6 (itens fora do arquivo nunca são apagados); seção "Formato" (cabeçalho com `,` em vez de `;` recusado com a mensagem do separador; linhas em branco ignoradas e fora do limite; números de linha como no Excel, cabeçalho = 1; quebra de linha dentro de campo entre aspas recusa a linha); valores padrão ao criar (`ativo` vazio = `sim`, `tipo` vazio = `interno`, `ordem` vazia = 0)
- [ ] T121 [P] [US4] Registrar em `apps/server/test/fixtures/routes-directory.ts` as fixtures de todas as rotas de `/directory/*` e de `GET /public/directory` (inclusive a matriz da regra 10 de contracts/csv-diretorio.md: perfis só com `view`, só com `create`, só com `edit` e com os dois, cada um com um arquivo só de criações, um só de atualizações e um misto, em `POST /directory/import/preview` e em `POST /directory/import/commit`; a ação que falta → `403` auditado como `directory.entries.create` ou `directory.entries.edit`, e não com a ação da rota; plano só com `unchanged` e recusadas com perfil só com `view` → `200`), e em `apps/server/test/audit-coverage.test.ts` `directory.department|system|category.create|update|delete`, `directory.reorder`, `directory.visibility.update`, **um** `directory.import` por importação, `directory.export` e a ação gravada em cada recusa da matriz da importação
- [ ] T122 [P] [US4] E2E `apps/server/test/e2e/directory.spec.ts`: cenários 14 (login do site ligado pela visibilidade `login`), 24 (busca por nome, sigla, ramal, telefone, nome de sistema e sem acento, quantidade anunciada, nada encontrado, desativar e excluir como Editor), 25 (visibilidade anônimo × com login, inclusive no JSON) e 26 (CSV ponta a ponta)
- [ ] T123 [P] [US4] Testes do bloco em `apps/web/src/site/blocks/Directory.test.tsx`: busca por nome, sigla, ramal, telefone e nome de sistema, com o resultado atualizado a cada tecla (o tempo < 500 ms por tecla da SC-004 é medido em T119), região `aria-live` com "N resultados", mensagem sem resultado (FR-028), campos vazios não aparecem, `href` por `hrefFor`
- [ ] T124 [P] [US4] Testes do validador do bloco `Directory` em `apps/server/test/directory-block-validator.test.ts` (contracts/blocks.md, "Directory"): gravar uma página com `categoryIds` de categoria inexistente → `content_invalid` com o caminho do nó; categoria do tipo `system` num bloco de departamentos → recusa; categoria válida → aceita; com o módulo `directory` desligado no teste, o `site` continua gravando os outros blocos

### Implementation for User Story 4

- [ ] T125 [P] [US4] Definir os esquemas Zod do diretório em `packages/shared/src/schemas/directory.ts` (data-model.md `directory_categories.kind`, `directory_categories.name`; `directory_departments.name`, `directory_departments.acronym`, `directory_departments.phone`, `directory_departments.extension`, `directory_departments.email`, `directory_departments.location`, `directory_departments.hours`, `directory_departments.manager`, `directory_departments.position`, `directory_departments.active`; `directory_systems.name`, `directory_systems.url` pelo `linkSchema` `url`, `directory_systems.description`, `directory_systems.internal`, `directory_systems.position`, `directory_systems.active`; `directory_field_visibility.entity` e `directory_field_visibility.field` validados contra a lista fechada, `directory_field_visibility.visibility`), usados pelo formulário, pelo `PUT /directory/visibility` e pelo CSV
- [ ] T126 [P] [US4] Criar o nó `packages/shared/src/site/nodes/directory.ts` (departamentos, sistemas ou ambos; todas ou algumas categorias) e registrá-lo no `nodeRegistry` sem mudar o construtor, o renderizador, o gerador nem a validação recursiva (FR-014), com migração de formato v1 em `packages/shared/src/site/fixtures/`; e criar a função pura de busca `packages/shared/src/site/directory-search.ts` (normalização NFD, sem acentos, minúsculas, `includes` nos campos permitidos, sem Zod, liberada para o casco público), usada por T131 e medida em T119
- [ ] T127 [US4] Implementar `apps/server/src/modules/directory/repo.ts` e `apps/server/src/modules/directory/service.ts` (data-model.md `directory_categories.name` com `name_taken` conferido antes de gravar, `directory_categories.position`, `directory_categories.version`, `category_in_use` conferido antes de excluir uma categoria com itens (`directory_departments.category_id` e `directory_systems.category_id` com `ON DELETE RESTRICT`); `directory_departments.acronym` com `acronym_taken` e `directory_systems.name` com `name_taken`, conferidos antes de gravar sem diferenciar maiúsculas, para que a violação do UNIQUE nunca vire `500`; `directory_departments.parent_id` com ciclo recusado, `directory_departments.category_id` só do tipo `department`, `directory_departments.area_id` validada por `ctx.service("access")`, `directory_departments.version`; `directory_systems.category_id` só do tipo `system`, `directory_systems.department_id`, `directory_systems.version`; reordenação de `position` numa transação; auditoria com `{ alteracoes: { campo: { de, para } } }`)
- [ ] T128 [US4] Implementar `apps/server/src/modules/directory/visibility.ts` (leitura e `PUT` atômico de data-model.md `directory_field_visibility.entity` e `directory_field_visibility.field` conferidos contra a lista fechada, `directory_field_visibility.visibility` com `directory_field_visibility.version` por linha e `directory_field_visibility.updated_by`, `directory_field_visibility.updated_at`; projeção por quem vê) e `apps/server/src/modules/directory/public.routes.ts` (`GET /public/directory`, `ipRestricted: false`)
- [ ] T129 [US4] Implementar `apps/server/src/modules/directory/csv.ts` (conferência dos bytes iniciais antes de ler (contracts/csv-diretorio.md, "Formato", "Bytes iniciais"), leitura em stream até 2 MiB com o leitor do núcleo, plano sem estado com `planHash`, commit em `BEGIN IMMEDIATE`, exportação e planilha de exemplo; `ctx.authz.check` de `create` e `edit` sobre o plano, só `view` para plano só com `unchanged` e recusadas) conforme contracts/csv-diretorio.md, inclusive as regras 3, 5 e 6, a seção "Formato" (separador `,` recusado, linhas em branco, números de linha como no Excel, quebra de linha em campo recusa a linha) e os valores padrão ao criar (`ativo` = `sim`, `tipo` = `interno`, `ordem` = 0)
- [ ] T130 [US4] Implementar as rotas de `/directory/*` em `apps/server/src/modules/directory/routes.ts` (categorias, departamentos, sistemas, `order`, `area-options`, `sample.csv`, `export.csv` com `X-Total-Rows`, `import/preview`, `import/commit`, `visibility` `adminOnly`) e registrar em `apps/server/src/modules/directory/index.ts` as rotas, o validador do bloco `Directory` no `site` (`registerBlockValidator`: categorias existentes e do tipo certo) e o provedor de demanda de login
- [ ] T131 [P] [US4] Criar o bloco público `apps/web/src/site/blocks/Directory.tsx` (carregado sob demanda quando entra na tela, busca no navegador com `packages/shared/src/site/directory-search.ts`, `aria-live`, sem animação com `prefers-reduced-motion`, FR-045) e incluí-lo em `siteBlocks`
- [ ] T132 [P] [US4] Criar a definição do bloco em `apps/web/src/admin/modules/site/editor/blocks/directory.tsx` e o campo `apps/web/src/admin/modules/site/editor/fields/Categories.tsx`, incluídos em `editorBlocks`
- [ ] T133 [P] [US4] Criar as telas do diretório em `apps/web/src/admin/modules/directory/` (categorias, departamentos e sistemas com busca, filtros, formulário, ativar/desativar, excluir com aviso de vínculos, reordenar com botões subir/descer) e registrar o módulo em `apps/web/src/admin/modules/index.ts`
- [ ] T134 [P] [US4] Criar as telas de visibilidade dos campos (só Administrador) e de CSV ("Baixar planilha de exemplo", exportar, importar com pré-visualização, linhas recusadas com motivo, confirmação, `409 plan_changed`) em `apps/web/src/admin/modules/directory/VisibilityScreen.tsx` e `apps/web/src/admin/modules/directory/CsvScreen.tsx`

**Checkpoint**: diretório cadastrado, exibido e buscado no site, com visibilidade por campo e CSV auditado com um evento (quickstart 14, 24–26)

---

## Phase 7: User Story 5 - Histórico e restauração de versões (Priority: P3)

**Goal**: pré-visualização de uma versão publicada e histórico com restauração de menu,
cabeçalho e rodapé. A lista de versões e a restauração de páginas já vieram na US1 (T061, T075 e
T093)

**Independent Test**: quickstart cenário 27 (pré-visualizar a versão da página e o rodapé)

### Tests for User Story 5 ⚠️

- [ ] T135 [P] [US5] Testes de versões em `apps/server/src/modules/site/versions.test.ts`: leitura da versão n de uma página (documento migrado e resolvido para a pré-visualização); para `nav`, `header` e `footer`: lista da mais nova para a mais antiga com autor, data e número, leitura da versão n, restaurar vira rascunho com data-model.md `site_globals.draft_rev` + 1 e encerra as sessões abertas, o público não muda até publicar, contraste de `header` e `footer` com o tema publicado atual (`400 contrast_insufficient`), `version` desatualizado → `409` (a lista e a restauração de páginas são testadas em T061)
- [ ] T136 [P] [US5] Registrar em `apps/server/test/fixtures/routes-site.ts` as fixtures de `GET /site/pages/:id/versions/:n` e de `GET /site/globals/:key/versions`, `GET /site/globals/:key/versions/:n` e `POST /site/globals/:key/versions/:n/restore`, e em `apps/server/test/audit-coverage.test.ts` `site.nav|header|footer.restore` (as de páginas entram em T056)
- [ ] T137 [P] [US5] E2E `apps/server/test/e2e/history.spec.ts`: cenário 27 nas partes da US5 (pré-visualizar a versão 1 da página antes de restaurar; histórico do rodapé: pré-visualizar, restaurar e publicar); a restauração da página e a do cenário 5 estão em T065

### Implementation for User Story 5

- [ ] T138 [US5] Implementar a leitura da versão n de uma página em `apps/server/src/modules/site/pages.service.ts` (data-model.md `site_page_versions.number`, `site_page_versions.doc` migrado ao ler e nunca reescrito) e a rota `GET /site/pages/:id/versions/:n` em `apps/server/src/modules/site/routes.ts` (a lista e a restauração vêm de T075)
- [ ] T139 [US5] Implementar a leitura de versões e a restauração de `nav`, `header` e `footer` em `apps/server/src/modules/site/globals.service.ts` (data-model.md `site_global_versions.number`, `site_global_versions.doc`, `site_globals.draft_doc`, `site_globals.draft_rev` + 1, `site_globals.version`; sessões encerradas com `restore`) e as rotas correspondentes em `apps/server/src/modules/site/routes.ts`
- [ ] T140 [P] [US5] Ampliar a tela de histórico `apps/web/src/admin/modules/site/pages/HistoryScreen.tsx` (criada em T093) com pré-visualizar a versão por `POST /site/preview` com o `doc` de `GET …/versions/:n` e reaproveitá-la por menu e layout (`nav`, `header` e `footer`; o tema, com a pré-visualização da versão pelo alvo `theme`, entra em T161)

**Checkpoint**: uma versão é pré-visualizada antes de restaurar; menu, cabeçalho e rodapé têm histórico com restauração auditada (quickstart 27)

---

## Phase 8: User Story 6 - Editar sem mouse (Priority: P3) · etapa 1

**Goal**: todas as ações de arrastar com alternativa por teclado na Estrutura e no canvas,
anúncios em pt-BR com posição e contêiner reais, menos animação; aceite da etapa 1. Os comandos
de mover pela Estrutura (Alt+↑/↓, Alt+→/←) já vieram na US1 (T062, T063 e T083)

**Independent Test**: quickstart cenários 29, 30, 32 e 33; montar e publicar uma página só com
teclado e NVDA, e axe sem violações com o canvas

### Tests for User Story 6 ⚠️

- [ ] T141 [P] [US6] Ampliar os testes do mapa de teclas em `apps/web/src/admin/modules/site/editor/structure/keymap.test.ts` (os de mover vêm de T062): Ctrl+X/Ctrl+V, Ctrl+D, Delete, Insert, Ctrl+Z, Ctrl+Shift+Z e Ctrl+Y, Shift+F10; foco no nó afetado depois de cada comando; comando inválido anuncia o motivo
- [ ] T142 [P] [US6] Testes dos anúncios em `apps/web/src/admin/modules/site/editor/dnd/announcements.test.ts`: frases em pt-BR montadas do nosso modelo ("Texto 'Bem-vindo' movido para a coluna 2 da seção 'Destaques', posição 1 de 3"), anúncio final com coluna e posição reais, "Movimento cancelado" (FR-043)
- [ ] T143 [P] [US6] Ampliar o E2E `apps/server/test/e2e/editor-keyboard.spec.ts` (criado em T063; Chromium e Firefox): cenário 29 completo (todas as ações da FR-043 na Estrutura, "Mover para…", campos com texto formatado, tabela e cor, salvar e publicar só com teclado; alça "Arrastar", botão "Ações" e zonas de soltar com pelo menos 24 × 24 px, WCAG 2.5.8; nó focado no canvas nunca encoberto, WCAG 2.4.11) e cenário 30 (arrasto por teclado no canvas, Esc cancela, um passo de desfazer)
- [ ] T144 [P] [US6] E2E `apps/server/test/e2e/reduced-motion.spec.ts` com `reducedMotion: "reduce"`: nenhuma transição nem animação com duração maior que zero (`getComputedStyle` e `document.getAnimations()`), inclusive a de soltura, no editor, no menu do site e no bloco Diretório (cenário 32, FR-045)
- [ ] T145 [P] [US6] Ampliar `apps/server/test/a11y/builder.spec.ts` (criado em T063 com a lista de páginas, o editor, o histórico e as imagens): axe `wcag22aa` **com o canvas**, nas três larguras, na lista de páginas, no editor (Estrutura, propriedades nas três abas, diálogos de inserir e mover), menu, layout, histórico, imagens, diretório, CSV e visibilidade, com os dados criados pelos helpers de T045 (cenário 33, SC-006)

### Implementation for User Story 6

- [ ] T146 [US6] Ampliar o mapa de teclas em `apps/web/src/admin/modules/site/editor/structure/keymap.ts` (criado em T083) com Ctrl+X/Ctrl+V, Ctrl+D, Delete, Insert, Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y e Shift+F10, e acrescentar ao modelo em `apps/web/src/admin/modules/site/editor/model/` os comandos `cut` e `paste` (os de mover vêm de T083 e o `duplicate` existe desde T078; research R22)
- [ ] T147 [US6] Criar `apps/web/src/admin/modules/site/editor/structure/MoveToDialog.tsx` (lista de destinos válidos "Seção Destaques › Coluna 2, posição 1"), `apps/web/src/admin/modules/site/editor/structure/InsertDialog.tsx` e completar o menu "Ações" por item em `apps/web/src/admin/modules/site/editor/structure/NodeActionsMenu.tsx` (criado em T083 com o mínimo de mover; botão e Shift+F10), com os mesmos comandos, usado pela Estrutura e pelo `NodeFrame` do canvas
- [ ] T148 [US6] Implementar `apps/web/src/admin/modules/site/editor/dnd/announcements.ts` (instruções e anúncios em pt-BR, final com posição e contêiner lidos do modelo depois do comando) e o arrasto por teclado no canvas no adaptador `apps/web/src/admin/modules/site/editor/dnd/` (alça focável, Espaço, setas, Esc)
- [ ] T149 [US6] Criar a ajuda do editor (F1 ou botão "Atalhos") em `apps/web/src/admin/modules/site/editor/structure/ShortcutsDialog.tsx` e o foco depois de cada comando e ao fechar diálogos em `apps/web/src/admin/modules/site/editor/index.tsx`
- [ ] T150 [US6] Aplicar `prefers-reduced-motion` ao restante do editor em `apps/web/src/admin/modules/site/editor/editor.css` e conferir o adaptador `apps/web/src/admin/modules/site/editor/dnd/` com o arrasto por teclado da US6 (a soltura sem animação já vem de T079)
- [ ] T151 [US6] Registrar o **aceite da etapa 1** em `specs/002-site-builder/checklists/stage-1-acceptance.md`: `editor-csp` sem violações (Chromium e Firefox), `editor-keyboard` e `editor-dnd` completos, axe sem violações com o canvas, o e2e da SC-005 (T098) repetido com a página de referência "todos os blocos" já com o Diretório, roteiro manual com NVDA e o roteiro manual no Safari (quickstart, cenário 52, com versão do Safari e do macOS e o resultado de cada passo) e o esforço real da etapa em pessoa-dia; se passar de 46 pd, a decisão de seguir com a etapa 2 na 002 ou movê-la para uma spec própria volta ao responsável **antes** de começar a Phase 9 (plan.md, D3); se a etapa 2 sair da 002, emendar `specs/002-site-builder/spec.md` (FR-010c, FR-010d, US7 e as partes de tema da FR-017, FR-021, FR-035 e FR-046, movidas para a spec nova) e o checklist, com a decisão registrada nas Clarifications; só as telas e as rotas da etapa 2 saem: as tabelas `site_sections` e `site_templates` e a semente do modelo "Página de serviço" ficam na 002 (T034 e T035, já na Foundational), sem mudar data-model.md, a migração nem o quickstart 44 e 45 (plan.md, D3)

**Checkpoint**: uma página completa é montada e publicada só com teclado; anúncios em pt-BR; etapa 1 aceita (quickstart 29, 30, 32, 33)

---

## Phase 9: User Story 7 - Personalizar a aparência e reutilizar seções (Priority: P3) · etapa 2

**Goal**: editor, rascunho, publicação e histórico do tema com verificação global de contraste;
seções salvas (pessoais e compartilhadas) e modelos de página. Os cenários US7-2 e US7-4 já foram
entregues na US1 (etapa 1)

**Independent Test**: quickstart cenários 40–43, mais as partes **(E2)** dos cenários 8, 28 e 33

### Tests for User Story 7 ⚠️

- [ ] T152 [P] [US7] Testes da publicação do tema em `apps/server/test/theme-publish.test.ts`: rascunho do tema com as próprias regras (`#a0a0ff` como `primary` recusado); publicar verifica todos os documentos guardados (rascunhos e versão publicada atual de páginas, `header`, `footer`, seções e modelos, inclusive legenda de `Image` e véu com token; o histórico não entra) e recusa com a lista; uma versão antiga do histórico que falharia não bloqueia a publicação do tema; a reconferência dentro da transação só olha os documentos que mudaram; resposta filtrada para o perfil restrito a área (`hidden.pages`, `personalSections` com o nome da dona); `theme/check` sem gravar; poda acima de 50 versões publicadas do tema (FR-021); restaurar o tema confere só as regras do tema; três salvamentos automáticos do tema geram **um** evento `site.theme.update` com `origem: "auto"` e `sessao` (FR-035) (research R24)
- [ ] T153 [P] [US7] Testes de seções salvas e modelos em `apps/server/test/sections-templates.test.ts`: `section_root`, pessoal só para a dona (outra pessoa → `404`), compartilhar exige `site.layout: edit`, `limit_reached` (200 pessoais por pessoa, 500 pessoais no total da instalação, 500 compartilhadas, 100 modelos; também no `PATCH` que muda `shared`, contando no grupo de destino), `409 name_taken` com nome de modelo repetido (sem diferenciar maiúsculas) ao criar e ao renomear, contraste e validação de rascunho, criar página por modelo com ids novos e `404 template_not_found`, excluir não afeta páginas, imagens de seções e modelos em `site_refs`; gravar (`POST` e `PATCH`) uma seção e um modelo com documento perto de 1 MiB (corpo acima de 1 MB e abaixo de 1,25 MiB) é aceito, e não `413`
- [ ] T154 [P] [US7] Registrar em `apps/server/test/fixtures/routes-site.ts` as fixtures de `/site/globals/theme` (inclusive `POST /site/globals/theme/check`, `GET /site/globals/theme/versions` e `GET /site/globals/theme/versions/:n`), `/site/sections*` e `/site/templates*` (perfil restrito a área sem id nem título fora da área; Autor tentando compartilhar → `403`) e em `apps/server/test/audit-coverage.test.ts` `site.theme.update` (manual e auto), `site.theme.publish|restore`, `site.section.create|update|delete`, `site.template.create|update|delete` e `site.page.create` com `{ modelo }`
- [ ] T155 [P] [US7] E2E da etapa 2 em `apps/server/test/e2e/freedom.spec.ts`: cenários 40 (tema publicado em duas páginas e restaurado), 41 (tema recusado por contraste, "Verificar contraste", lista filtrada para o "Editor Comunicação"), 42 (seção salva reutilizada e compartilhada), 43 (página a partir de modelo), e as partes **(E2)** dos cenários 8 (Autor compartilhando seção) e 28 (salvamento automático pausado por tema publicado durante a edição); usa os helpers de T045
- [ ] T156 [P] [US7] Criar `scripts/bench-theme-publish.mjs` (pior caso da escala: 2 × 200 páginas (dimensionamento, sem teto no serviço), 4 globais e os tetos de 100 modelos, 500 seções compartilhadas e 500 pessoais, documentos de 200 nós, 10 % perto de 1 MiB) e conferir verificação < 5 s fora da transação e reconferência < 50 ms dentro dela (plan.md, "Performance Goals")
- [ ] T157 [P] [US7] Ampliar `apps/server/test/a11y/builder.spec.ts` com as telas de tema, seções salvas e modelos, nas três larguras

### Implementation for User Story 7

- [ ] T158 [US7] Implementar o tema em `apps/server/src/modules/site/globals.service.ts`: salvar e salvamento automático com as regras do próprio tema (data-model.md `site_globals.key` = `theme`, `site_globals.draft_doc` com `ThemeDoc`), com as sessões de `apps/server/src/modules/site/edit-sessions.ts` (data-model.md `site_edit_sessions.target_key` = `theme`; um evento `site.theme.update` por sessão), publicar com a verificação global em leitura e a reconferência na transação (data-model.md `site_global_versions.key`, `site_global_versions.number`, `site_global_versions.doc`, `site_global_versions.rev`, `site_global_versions.created_by`, `site_global_versions.created_at`, `site_globals.live_version_id`, poda > 50), resposta filtrada por `authz.filter`, a lista e a leitura de versões do tema (`GET /site/globals/theme/versions` e `/versions/:n`) e restaurar; e as rotas `POST /site/globals/theme/check` e o alvo `theme` de `POST /site/preview` em `apps/server/src/modules/site/routes.ts`
- [ ] T159 [US7] Implementar `apps/server/src/modules/site/sections.service.ts` e as rotas `/site/sections*` em `apps/server/src/modules/site/routes.ts` (`POST` e `PATCH` com `bodyLimitBytes` 1,25 MiB, contracts/api.md, "Limite de corpo"; data-model.md `site_sections.name`, `site_sections.description`, `site_sections.owner_id`, `site_sections.shared`, `site_sections.doc` com `scope: "section"` e um único `Section` na raiz, `site_sections.version`, `site_sections.created_at`, `site_sections.updated_by`, `site_sections.updated_at`; limites de 200 pessoais por pessoa, 500 pessoais no total e 500 compartilhadas, conferidos também no `PATCH` que muda `shared` (conta no grupo de destino); data-model.md `site_refs.source_kind` = `section`, `site_refs.source_id`, `site_refs.target_kind`, `site_refs.target_id`; auditoria pelo recurso certo)
- [ ] T160 [US7] Implementar `apps/server/src/modules/site/templates.service.ts` e as rotas `/site/templates*` em `apps/server/src/modules/site/routes.ts` (`POST` e `PATCH` com `bodyLimitBytes` 1,25 MiB; data-model.md `site_templates.name`, `site_templates.description`, `site_templates.doc`, `site_templates.position`, `site_templates.version`, `site_templates.created_by`, `site_templates.created_at`, `site_templates.updated_by`, `site_templates.updated_at`; `name_taken` conferido antes de gravar; limite de 100; data-model.md `site_refs.source_kind` = `template`, `site_refs.source_id`, `site_refs.target_kind`, `site_refs.target_id`), e a criação por modelo em `apps/server/src/modules/site/pages.service.ts` (cópia migrada com ids novos, data-model.md `site_pages.created_from_template`, `summary.modelo`)
- [ ] T161 [P] [US7] Criar o editor do tema em `apps/web/src/admin/modules/site/theme/` (seis cores com contraste, fonte Inter ou do sistema, cantos, espaçamento base; página de amostra com o tema em rascunho no `<style nonce>`; "Verificar contraste" com a lista e os agregados; salvamento automático, pré-visualizar, publicar e histórico pela `HistoryScreen`, inclusive pré-visualizar uma versão do tema)
- [ ] T162 [P] [US7] Criar a gestão de seções salvas em `apps/web/src/admin/modules/site/sections/`, a aba "Seções salvas" da paleta em `apps/web/src/admin/modules/site/editor/palette/SavedSections.tsx` (inserir com `cloneWithNewIds`) e a ação "Salvar como seção salva" no menu "Ações" da seção (após T147), em `apps/web/src/admin/modules/site/editor/structure/NodeActionsMenu.tsx`
- [ ] T163 [US7] Criar a gestão de modelos em `apps/web/src/admin/modules/site/templates/`, a escolha "Página em branco" ou modelo em "Nova página" em `apps/web/src/admin/modules/site/pages/` e a ação "Salvar como modelo" na barra do editor em `apps/web/src/admin/modules/site/editor/index.tsx` (mesmo arquivo de T164, por isso antes dela e em série)
- [ ] T164 [US7] Acrescentar ao `EditorScreen` os alvos `target: "section"` e `target: "template"` (o documento do modelo continua com `scope: "page"`, data-model.md `site_templates.doc`) em `apps/web/src/admin/modules/site/editor/index.tsx` e "Tema", "Seções salvas" e "Modelos" ao menu do módulo em `apps/web/src/admin/modules/site/index.ts`
- [ ] T165 [US7] Registrar o **aceite da etapa 2** em `specs/002-site-builder/checklists/stage-2-acceptance.md` (`editor-csp`, `editor-keyboard` e axe com as telas novas, roteiro manual com NVDA, roteiro manual no Safari do quickstart, cenário 52, com as telas da etapa 2, esforço real da etapa)

**Checkpoint**: tema publicado muda todas as páginas; seção salva e modelo reutilizados como cópias independentes; etapa 2 aceita (quickstart 40–43)

---

## Phase 10: Polish & Cross-Cutting Concerns

- [ ] T166 [P] Teste de ida e volta do backup em `apps/server/test/backup-site.test.ts`: páginas, versões, globais, tema, seções salvas, modelos, sessões de edição, imagens e diretório voltam ao momento do backup; folhas geradas de novo com os mesmos endereços; todas as sessões de login, inclusive `site`, encerradas; restaurar um backup da 001 cria as tabelas, a semente (com tema e modelo) e `uploads/site` (FR-046, SC-009, quickstart 44 e 45)
- [ ] T167 [P] Testes de desempenho do servidor em `apps/server/test/site-perf.test.ts`: `PUT …/draft` < 300 ms (p95) até 256 KiB; publicação de 1 MiB numa transação < 50 ms; geração da folha < 5 ms para 200 nós (plan.md, "Performance Goals")
- [ ] T168 [P] Testes de desempenho do editor em `apps/web/src/admin/modules/site/editor/perf.test.tsx`: abrir uma página de 200 nós em < 1 s; comando da Estrutura ou mudança de campo com o canvas atualizado em < 50 ms (p95)
- [ ] T169 [P] Acrescentar aos avisos de terceiros os pacotes novos (`@dnd-kit/*`, `prosemirror-*`, `@preact/signals-core`, `tslib`, `orderedmap`, `rope-sequence`, `w3c-keyname`) na lista de pacotes e exceções de `scripts/licenses.mjs` (a pasta `LICENSES/` é gerada no build, em `dist/LICENSES`, e não é editada)
- [ ] T170 [P] Revisar todos os textos novos do painel, do construtor e do site em pt-BR (inclusive anúncios e mensagens de erro dos `reason` novos) em `packages/shared/src/i18n/pt-BR.ts`, `packages/shared/src/i18n/site-messages.ts` e `apps/web/src/admin/modules/site/editor/i18n.ts`, e conferir o formato pt-BR de datas, horas e números (FR-044) com um teste `apps/web/test/pt-br-format.test.ts` que renderiza as telas de histórico (data e hora), imagens (tamanho em MB), CSV (contagens) e o campo Color (razão "4,5:1") e falha com formato `en-US` ou ISO; nenhum `toLocaleString()` sem `pt-BR` em `apps/web/src/admin/modules/{site,directory}/**` (todos passam por `format.ts`)
- [ ] T171 [P] Atualizar `README.md` (site público, construtor, imagens e `NEXHUB_IMAGE_MAX_BYTES`, diretório e CSV, login do site), `docs/arquitetura.md` (módulos `site` e `directory`, `publicFiles`, canal de sessão, construtor, registros de blocos e como acrescentar um bloco) e `CHANGELOG.md` (seção "Não lançado")
- [ ] T172 Solicitar e registrar a revisão de segurança do gerador de folhas (gramática fechada, descarte, fuzz), do parser e saneador de imagens e da entrega de `/media/site` e `/site-css`, do login do site (canal, chave `s:`, recusa de Administrador, cota do scrypt, isenção do token CSRF só no `login`), da validação recursiva, do CSV (fórmulas e bytes iniciais) e da cópia local do rascunho no `localStorage`, em `specs/002-site-builder/checklists/security-review.md`. Revisor: uma pessoa que não escreveu o código revisado, indicada pelo responsável pelo projeto (ou o próprio responsável). Formato: um item por área acima, cada um com "o que foi lido", "achados" (bloqueante, importante ou menor) e "decisão"; itens obrigatórios: a gramática do gerador contra o contrato, as amostras hostis de imagem, os cabeçalhos exatos, a recusa de Administrador e o tempo constante do login. Regra de saída: a tarefa só termina com o checklist assinado (revisor e data) e todos os achados bloqueantes corrigidos e reconferidos; nenhuma tag de versão da 002 sai antes disso. Revisão parcial antecipada: os itens do gerador de folhas (T028), do parser e saneador de imagens (T071) e do login do site (T104) são revisados, corrigidos e assinados no mesmo checklist **antes** do merge do MVP na `main`
- [ ] T173 Reavaliar a Constituição (princípios I–VII e os itens 1–6 do Constitution Check pós-design do plano) sobre o código entregue e registrar o resultado em `specs/002-site-builder/checklists/constitution-recheck.md`
- [ ] T174 Rodar a varredura de autorização e a `audit-coverage` completas e conferir que toda rota nova tem fixture (sem fixture órfã), inclusive os mounts `/media/site/*` e `/site-css/*` fora de `/api` (cobertos por T040 e T055), e toda ação de data-model.md "Auditoria" tem caso, em `apps/server/test/authz-sweep.test.ts` e `apps/server/test/audit-coverage.test.ts` (SC-008)
- [ ] T175 Rodar `/simplify` e `/code-review` nas mudanças da fase (`packages/shared/src/site/`, `apps/server/src/modules/site/`, `apps/server/src/modules/directory/`, `apps/server/src/modules/auth/`, `apps/server/src/core/http/`, `apps/web/src/site/`, `apps/web/src/public/` e `apps/web/src/admin/modules/{site,directory}/`), corrigir os achados e registrar o que foi corrigido ou recusado em `specs/002-site-builder/checklists/code-review.md`
- [ ] T176 Executar a validação completa do [quickstart.md](quickstart.md) (cenários 1–52) em Windows Server e Linux e registrar os resultados, inclusive o tempo do SC-001 com o roteiro, a página-alvo e o critério de aprovação do cenário 2, o SC-005 medido (cenário 35), os roteiros manuais com NVDA e o roteiro no Safari (cenário 52), em `specs/002-site-builder/checklists/quickstart-run.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (1)** → **Foundational (2)** → histórias (3–9) → **Polish (10)**
- T001 (gate 4) é a primeira tarefa; a Foundational bloqueia todas as histórias
- **US7 (Phase 9) só começa depois do aceite da etapa 1 (T151)** e, se a etapa 1 passou de
  46 pd, depois da decisão do responsável

### User Story Dependencies

- **US1 (P1)**: após a Foundational. O spike com `editor-csp` (T064) vem antes das demais tarefas
  do editor (T078–T089, inclusive T083, e T093); o roteiro completo do `editor-csp` (T094) vem depois de
  T092. O cliente `api.ts` (T076) vem antes de T077, T085, T090, T091 e T093; T085 também depois
  de T091. O mínimo da US5 e da US6 (Clarifications, "análise 2"): T075 depois de T069 e T074
  (mesmos `pages.service.ts` e `routes.ts`); T083 depois de T078 e T082; T093 depois de T092
  (mesmo `PageActions.tsx`) e de T075. Os e2e da US1 (T065 e T063) usam os helpers de T045
- **US2 (P1)**: após a Foundational; testável sem a US1, com a semente (página inicial, globais e
  tema); os cenários com páginas próprias, perfis e contas usam os helpers de e2e de T045 (T098,
  T099 e T102 dependem de T045)
- **US3 (P2)**: o editor de cabeçalho e rodapé (T116) depende do `EditorScreen` da US1 (T089); o
  editor de menu (T115) depende do `TreeView` (T082); o servidor (T113–T114) depende da
  Foundational e de T070 (`edit-sessions.ts`, usado por T113) e T074 (`routes.ts` e
  `POST /site/preview`, ampliados por T114), da US1
- **US4 (P2)**: servidor e telas do cadastro só dependem da Foundational; T124 depende de T130; o bloco no construtor
  (T132) depende da US1 (T087); o bloco no site (T131), do renderizador (T047) e da busca
  pura de T126 (`directory-search.ts`)
- **US5 (P3)**: depende dos serviços de páginas (T069), da lista e restauração de páginas
  (T075), da tela mínima de histórico (T093, ampliada por T140) e dos globais (T113); o servidor
  da US5 (T138–T139) só começa depois de T113–T114 e de T075
- **US6 (P3)**: depende do editor da US1 (T078–T089) e dos comandos de mover (T062, T063 e T083,
  ampliados por T141, T143 e T146); T145 usa os helpers de T045
- **US7 (P3)**: depende da US1 (editor), da US3 (globais), da US5 (tela de histórico, para o
  tema) e da US6 (T147: `NodeActionsMenu.tsx`, onde T162 acrescenta "Salvar como seção salva");
  T155 usa os helpers de T045

### Within Each User Story

- Testes primeiro (devem falhar) → esquemas do `shared` → repositório e serviços → rotas e
  fixtures → telas → registro do módulo

### Parallel Opportunities

- Setup: T002–T007 em paralelo depois de T001
- Foundational: T008, T010, T012 e T016 em paralelo (T009 → T011 → T013 em série, mesmo
  `app.ts`/`types.ts`); T017–T020, T026, T030 e T031 em paralelo; T045 em paralelo com T044; T020 → T021 → T025 (o tema usa o
  contraste); T022 → T023 → T024 e T027; T028 após T023 e T025; T029 após T028; T033–T041 em
  série dentro do `site`, com T037 e T040 em paralelo; T042 em paralelo com o `site`; T043 após
  T039 (mesmo `apps/server/src/modules/index.ts`); T044, T046 e T048–T050 em paralelo após T023;
  T047 após T046
- US1: T051–T059, T060–T063 e T065–T068 em paralelo; T071 em paralelo com T069–T070; T076 antes
  das telas; depois dele T077, T084, T090 e T091 em paralelo (o [P] delas vale só depois de T076);
  T085 após T076 e T091; T075 após T074; T083 após T082; T093 após T092 e T075
- US2: T095–T102 em paralelo; T107 em paralelo com T105–T106
- Entre histórias: a US2 começa após a Foundational, em paralelo com a US1; a US4 (servidor e telas
  do cadastro) também pode começar após a Foundational; a US3 (servidor) começa após T070 e
  T074 da US1; a US5 (servidor)
  só depois de T113–T114
- **Arquivos compartilhados entre histórias** (edição em série ou merge cuidadoso):
  `apps/server/test/audit-coverage.test.ts` (T044, T056, T097, T111, T121, T136, T154),
  `apps/server/test/fixtures/routes-site.ts` (T056, T097, T111, T136, T154),
  `apps/server/src/modules/site/routes.ts` (T074, T075, T114, T138, T139, T158, T159, T160),
  `apps/server/src/modules/site/index.ts` (T039, T041, T070, T072 com o `publicFiles` `dir` de
  `/media/site`, T073 com a montagem de `images/routes.ts`, T074, T103),
  `apps/server/src/modules/site/globals.service.ts` (T113, T139, T158),
  `apps/server/src/modules/site/pages.service.ts` (T069, T075, T138, T160),
  `apps/web/src/admin/modules/site/editor/structure/keymap.ts` e `keymap.test.ts` (T062, T083,
  T141, T146), `apps/web/src/admin/modules/site/editor/model/` (T078, T083, T146),
  `apps/server/test/e2e/editor-keyboard.spec.ts` (T063, T143),
  `apps/server/test/a11y/builder.spec.ts` (T063, T145),
  `apps/web/src/admin/modules/site/editor/structure/NodeActionsMenu.tsx` (T083, T147, T162),
  `apps/web/src/admin/modules/site/pages/HistoryScreen.tsx` (T093, T140) e
  `apps/server/test/e2e/helpers.ts` (T045)
- US4: T117–T124 em paralelo; T125 e T126 em paralelo; T131–T134 em paralelo
- US7: T152–T157 em paralelo; T161 e T162 em paralelo; T163 → T164 (mesmo `editor/index.tsx`)

---

## Parallel Example: User Story 1

```bash
# Testes primeiro, juntos:
Task: "Testes do serviço de páginas em apps/server/src/modules/site/pages.test.ts"
Task: "Testes de contraste ao gravar em apps/server/test/contrast-save.test.ts"
Task: "Testes das sessões de edição em apps/server/test/edit-sessions.test.ts"
Task: "Testes de imagens em apps/server/src/modules/site/images/images.test.ts"
Task: "Testes do modelo do editor em apps/web/src/admin/modules/site/editor/model/model.test.ts"

# Depois, campos e telas independentes em paralelo:
Task: "Campo de texto formatado em apps/web/src/admin/modules/site/editor/richtext/"
Task: "Telas de páginas em apps/web/src/admin/modules/site/pages/"
Task: "Pré-visualização em apps/web/src/admin/modules/site/preview/"
Task: "Biblioteca de imagens em apps/web/src/admin/modules/site/images/"
```

## Parallel Example: User Story 2

```bash
Task: "Testes das rotas públicas em apps/server/src/modules/site/public.routes.test.ts"
Task: "Testes do login do site em apps/server/src/modules/auth/public-login.test.ts"
Task: "E2E do site em apps/server/test/e2e/site.spec.ts"
Task: "E2E do login do site em apps/server/test/e2e/site-login.spec.ts"
Task: "axe do site em apps/server/test/a11y/site.spec.ts"
```

## Parallel Example: User Story 3

```bash
Task: "Editor de menu em apps/web/src/admin/modules/site/nav/"
Task: "Telas de cabeçalho e rodapé em apps/web/src/admin/modules/site/layout/"
```

## Parallel Example: User Story 4

```bash
Task: "Testes do serviço em apps/server/src/modules/directory/service.test.ts"
Task: "Testes de CSV em apps/server/src/modules/directory/csv.test.ts"
Task: "Busca < 500 ms em apps/server/test/directory-search.test.ts"
# Depois:
Task: "Bloco público em apps/web/src/site/blocks/Directory.tsx"
Task: "Telas do diretório em apps/web/src/admin/modules/directory/"
```

## Parallel Example: User Story 5

```bash
Task: "Testes de versões em apps/server/src/modules/site/versions.test.ts"
Task: "E2E do histórico em apps/server/test/e2e/history.spec.ts"
```

## Parallel Example: User Story 6

```bash
Task: "Testes do mapa de teclas em apps/web/src/admin/modules/site/editor/structure/keymap.test.ts"
Task: "Testes dos anúncios em apps/web/src/admin/modules/site/editor/dnd/announcements.test.ts"
Task: "E2E editor-keyboard em apps/server/test/e2e/editor-keyboard.spec.ts"
Task: "axe do construtor em apps/server/test/a11y/builder.spec.ts"
```

## Parallel Example: User Story 7

```bash
Task: "Editor do tema em apps/web/src/admin/modules/site/theme/"
Task: "Seções salvas em apps/web/src/admin/modules/site/sections/"
Task: "Modelos em apps/web/src/admin/modules/site/templates/"
```

---

## Implementation Strategy

### MVP First (US1 + US2, etapa 1)

1. Phase 1 + Phase 2 (formato e gerador primeiro, como manda o plano)
2. **US1 + US2** juntas (as duas são P1): montar e publicar + site público = produto mínimo
   **interno** (decisão da segunda análise de 2026-12-04, spec.md "Clarifications"). A US1 traz o
   mínimo da US5 (lista de versões e restauração de páginas: T061, T075 e T093) e da US6
   (mover pela Estrutura com o teclado e pelo menu "Ações" mínimo por clique: T062, T063 e T083) e passa pela revisão parcial da T172 (T028, T071 e T104) antes do merge, então o MVP cumpre os Princípios IV e
   VII e pode entrar na `main` pelo merge automático, com duas exceções justificadas na Complexity Tracking (isenção do token CSRF no login do site; bloco Diretório na pasta neutra) (plan.md)
3. **Parar e validar**: quickstart 1–7, 8 (só `routes-site.ts` e as ações do Autor em páginas;
   sem `routes-directory.ts` nem a parte **(E2)**), 9–13, 14 (só com a página "somente com login";
   a parte do ramal depende da US4), 15–18, 21–23, 27 (página), 28 (etapa 1), 29 (mover), 31,
   34–37, 46, 47, 49 (sem o tema **(E2)** e o diretório) e 50–51; nenhum cenário ou parte que
   dependa da US4 ou da US7

### Incremental Delivery

1. MVP (US1 + US2) → demo interna (na `main`, sem tag de versão)
2. US3 (menu, cabeçalho e rodapé) → nada institucional preso no código (SC-002, SC-003)
3. US4 (diretório) → conteúdo mais procurado
4. US5 (pré-visualizar versões e histórico dos globais) e US6 (teclado completo) → **aceite da
   etapa 1** (T151)
5. US7 (etapa 2: tema, seções salvas, modelos) → aceite da etapa 2 (T165) e Polish (com a
   revisão de segurança T172) → **só então a tag de versão** (`vX.Y.Z`) da 002

### Esforço

- **Construtor** (plan.md, D3): etapa 1 = **30–46 pd**; etapa 2 = **7–11 pd**; total 37–57 pd.
  Os avaliadores consideraram a faixa otimista: para o planejamento, usar 20 % de folga
  (≈ 44–68 pd).
- **Regra do plano**: se a etapa 1 passar de **46 pd**, o responsável decide entre seguir com a
  etapa 2 na 002 ou movê-la para uma spec própria (alternativa "b" da D3). A decisão é registrada
  em T151, antes de começar a Phase 9.
- **Demais partes da fase** (fora da estimativa do construtor; o plano deixa a estimativa para
  este arquivo; **estimativa**, sem medição): extensões do núcleo, login do site e esqueletos
  (T008–T016, T033–T044) 6–9 pd; páginas, revisão, sessões de edição e imagens no servidor
  (T069–T074) 6–8 pd; site público e login (US2) 5–7 pd; globais e editor de menu (US3, sem o
  editor de layout) 3–4 pd; diretório e CSV (US4) 7–9 pd; histórico (lista e restauração de páginas na US1, o resto na
  US5) 2–3 pd; Polish 3–5 pd.
  Soma ≈ 32–45 pd.

### Parallel Team Strategy

1. A equipe termina Setup e Foundational junta (formato e gerador primeiro)
2. Depois:
   - Pessoa A: construtor (US1 editor → US6 → US7)
   - Pessoa B: servidor de páginas, imagens e site público (US1 servidor → US2 → US5)
   - Pessoa C: diretório (US4) e, depois de T070 e T074 (US1), globais (US3 servidor)

---

## Notes

- Cada tarefa cita os campos de `data-model.md` que implementa; as restrições não são repetidas
  aqui
- Toda rota nova tem fixture em `apps/server/test/fixtures/routes-site.ts`,
  `routes-directory.ts` ou `routes.ts`, caso em `apps/server/test/audit-coverage.test.ts` e
  passa pela varredura com anônimo, sessão `site`, sem permissão, com permissão e perfil restrito
  a área
- `@dnd-kit/*` só em `editor/dnd/` e `prosemirror-*` só em `editor/richtext/` (Biome, T003);
  o gerador de CSS e o contraste só no `shared`
- Os e2e `editor-csp`, `editor-keyboard` e `editor-dnd` rodam no Chromium e no Firefox; os demais
  e o axe, só no Chromium; Safari no roteiro manual (quickstart, cenário 52; T151 e T165)
- Commits pequenos em Conventional Commits, um por tarefa ou grupo lógico
- O gerador de folhas (T028), o saneador de imagens (T071) e o login do site (T104) só são dados
  como concluídos após a revisão T172; a parte da T172 que cobre essas três tarefas é feita e
  assinada **antes** do merge do MVP na `main` (o merge do MVP depende dela)
- **Não-objetivos sem tarefa** (de propósito): a FR-029 (busca só do diretório nesta fase) é
  atendida pela ausência de qualquer busca fora do bloco Diretório (T126 e T131); a migração das
  imagens do site para a biblioteca de mídia fica para a spec 005 (spec.md, Assumptions; a FR-015
  desta fase só exige a referência por id estável em `site_refs`, coberta por T036 e T038)
