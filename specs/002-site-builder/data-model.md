# Data Model: Construtor Visual e Site Público

Banco SQLite único da fase 001 (`data/db/app.sqlite`), com as mesmas convenções:

- tabelas `STRICT`, modo WAL e `foreign_keys = ON`;
- datas em UTC, ISO-8601 (`TEXT`);
- `INTEGER PRIMARY KEY` interno;
- prefixo de tabela igual ao nome do módulo;
- chaves estrangeiras só entre tabelas do mesmo módulo. Referências a usuários e áreas são
  valores simples, sem FK (Constituição III).

Os índices, `CHECK` e gatilhos existem **só nas migrações**. A limpeza de esquema da restauração
mantém o que vem delas (research R19).

Os formatos JSON (documento de nós, estilos, texto, tabela, links, menu e tema) são **próprios**
e estão em [contracts/blocks.md](contracts/blocks.md). Nenhuma coluna guarda formato de
biblioteca de terceiros. As folhas de estilo **não** são gravadas: são geradas a partir das
versões publicadas (research R4).

## Módulo `site`

### site_pages

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| slug | TEXT UNIQUE | CHECK: `length` 2–60, `NOT GLOB '*[^a-z0-9-]*'`, sem `-` no início ou no fim, sem `--`; não pode ser palavra reservada (serviço); imutável depois de `first_published_at` (gatilho) |
| is_home | INTEGER (0/1) | índice único parcial `WHERE is_home = 1` (FR-004) |
| owner_id | INTEGER NULL | quem criou; **sem FK**; nulo na página semente |
| area_id | INTEGER NULL | área de permissão (FR-032); **sem FK**; validada por `ctx.service("access")` |
| draft_title | TEXT | 1–120 |
| draft_login_only | INTEGER (0/1) | "somente com login" do rascunho |
| draft_doc | TEXT (JSON) | documento de nós (`scope: "page"`); CHECK `json_valid(draft_doc)` e `length(CAST(draft_doc AS BLOB)) <= 1048576` |
| draft_rev | INTEGER | começa em 1; +1 a cada salvamento (manual ou automático) e restauração |
| live_version_id | INTEGER NULL → site_page_versions.id | versão exibida ao público; nulo = não publicada |
| live_rev | INTEGER NULL | `draft_rev` que gerou a versão publicada |
| first_published_at | TEXT NULL | trava o endereço (FR-003) |
| review_state | TEXT | `none` \| `pending` \| `returned` |
| review_comment | TEXT NULL | até 500 caracteres; só em `returned` |
| submitted_by / submitted_at | INTEGER NULL / TEXT NULL | último envio para revisão |
| reviewed_by / reviewed_at | INTEGER NULL / TEXT NULL | última devolução |
| version | INTEGER | controle otimista (FR-022), também no salvamento automático |
| created_by / created_at | INTEGER NULL / TEXT | |
| created_from_template | INTEGER NULL | id do modelo usado na criação (informativo, **sem FK**: o modelo pode ser excluído depois) |
| updated_by / updated_at | INTEGER NULL / TEXT | último salvamento |
| published_by / published_at | INTEGER NULL / TEXT NULL | última publicação |

**Gatilhos** (migração):
- `site_pages_no_delete_home`: `BEFORE DELETE … WHEN OLD.is_home = 1` → `RAISE(ABORT)`.
- `site_pages_slug_locked`: `BEFORE UPDATE OF slug … WHEN OLD.first_published_at IS NOT NULL
  AND NEW.slug <> OLD.slug` → `RAISE(ABORT)`.

O serviço verifica as mesmas regras antes e responde com o `reason` certo. Os gatilhos são a
última barreira.

**Índices**: `(is_home) WHERE is_home = 1` (único), `(review_state) WHERE review_state =
'pending'`, `(owner_id)`, `(area_id)`, `(updated_at)`.

**Palavras reservadas** (FR-002), em `packages/shared/src/site/slug.ts`: `admin`, `api`, `p`,
`entrar`, `sair`, `trocar-senha`, `login`, `logout`, `media`, `site-css`, `assets`, `icons`,
`public`, `health`, `sw`, `manifest`, `index`, `inicio`, `home`, `nao-encontrada`. O `home` é
reservado porque `GET /public/pages/home` é a rota da página inicial (contracts/api.md).

### site_page_versions

Cópia imutável de uma publicação (FR-021).

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | também compõe o nome da folha gerada (`/site-css/page-<id>-<hash>.css`) |
| page_id | INTEGER → site_pages.id **ON DELETE CASCADE** | |
| number | INTEGER | `UNIQUE(page_id, number)`; 1, 2, 3… por página |
| title | TEXT | título publicado |
| login_only | INTEGER (0/1) | "somente com login" publicado |
| doc | TEXT (JSON) | documento no formato em que foi publicado; nunca reescrito (FR-013) |
| rev | INTEGER | `draft_rev` de origem |
| created_by / created_at | INTEGER NULL / TEXT | autor e data da publicação |

Gatilho `site_page_versions_immutable`: `BEFORE UPDATE` → `RAISE(ABORT)`. `DELETE` só pela poda
(no máximo 50 por página) e pelo `CASCADE`.

### site_globals

Menu, cabeçalho, rodapé e **tema**: uma linha por chave, criada pela migração (FR-023 a FR-026,
FR-010d).

| Campo | Tipo | Regras |
|---|---|---|
| key | TEXT PK | CHECK `key IN ('nav','header','footer','theme')` |
| draft_doc | TEXT (JSON) | `nav`: `NavDoc`; `header`/`footer`: documento de nós (`scope` igual à chave); `theme`: `ThemeDoc` (blocks.md); mesmos CHECK de tamanho e `json_valid` |
| draft_rev | INTEGER | |
| live_version_id | INTEGER NULL → site_global_versions.id | nunca nulo depois da migração |
| live_rev | INTEGER NULL | |
| version | INTEGER | controle otimista |
| updated_by / updated_at | INTEGER NULL / TEXT | |
| published_by / published_at | INTEGER NULL / TEXT NULL | |

### site_global_versions

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | compõe o nome da folha (`header-<id>-…`, `footer-<id>-…`, `theme-<id>-…`) |
| key | TEXT → site_globals.key | |
| number | INTEGER | `UNIQUE(key, number)` |
| doc | TEXT (JSON) | imutável (gatilho igual ao das páginas) |
| rev | INTEGER | |
| created_by / created_at | INTEGER NULL / TEXT | |

Retenção (FR-021): a mesma poda das páginas, por `key` (versões com `number ≤ n + 1 − 50`).

### site_sections (seções salvas, FR-010c)

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| name | TEXT | 1–80 |
| description | TEXT NULL | até 300 |
| owner_id | INTEGER NULL | quem salvou; **sem FK** |
| shared | INTEGER (0/1) | 0 = pessoal (só a dona vê); 1 = compartilhada (todos com `site.pages: edit` veem) |
| doc | TEXT (JSON) | documento `scope: "section"` com exatamente um `Section` na raiz; CHECK `json_valid` e ≤ 1 MiB |
| version | INTEGER | |
| created_at / updated_by / updated_at | TEXT / INTEGER NULL / TEXT | |

Índices: `(owner_id, shared)`, `(shared)`. Limites no serviço (`409 limit_reached` quando
qualquer um seria ultrapassado): 200 pessoais por pessoa, 500 pessoais no total da instalação e
500 compartilhadas. Mudar `shared` conta como criar no grupo de destino: compartilhar conta para
as 500 compartilhadas; deixar de compartilhar conta para as 200 pessoais da dona e para as 500
pessoais no total. Sem histórico de versões.

### site_templates (modelos de página, FR-010c)

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| name | TEXT UNIQUE COLLATE NOCASE | 1–80; duplicado → `409 name_taken` (conferido no serviço antes da gravação) |
| description | TEXT NULL | até 300 |
| doc | TEXT (JSON) | documento `scope: "page"`; CHECK `json_valid` e ≤ 1 MiB |
| position | INTEGER | ordem na lista "Nova página" |
| version | INTEGER | |
| created_by / created_at / updated_by / updated_at | INTEGER NULL / TEXT / INTEGER NULL / TEXT | |

Limite no serviço: 100 modelos. Sem histórico de versões.

### site_edit_sessions (sessões de edição, FR-017a, FR-035)

Agrupa os salvamentos automáticos de uma pessoa num documento para a auditoria (research R25).

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| token | TEXT UNIQUE | 12 caracteres base 36 aleatórios; vai no `summary.sessao` do evento de auditoria |
| target_kind | TEXT | `page` \| `global` |
| target_id | INTEGER NOT NULL DEFAULT 0 | id da página; 0 para globais |
| target_key | TEXT NOT NULL DEFAULT `''` | `nav` \| `header` \| `footer` \| `theme` para globais; `''` para páginas. CHECK `(target_kind = 'global') = (target_key <> '')` |
| user_id | INTEGER | quem edita; **sem FK** |
| started_at | TEXT | |
| last_save_at | TEXT | |
| first_rev / last_rev | INTEGER | revisões do rascunho no início e no último salvamento |
| saves | INTEGER | quantidade de salvamentos automáticos |
| closed_at | TEXT NULL | |
| close_reason | TEXT NULL | `manual_save` \| `publish` \| `submit` \| `return` \| `restore` \| `delete` \| `inactivity` \| `max_duration` \| `metadata`. CHECK `(closed_at IS NULL) = (close_reason IS NULL)` |

Índice **único** parcial `(target_kind, target_id, target_key, user_id) WHERE closed_at IS
NULL` (garante a invariante 8).

**Sessão aberta** = `closed_at IS NULL AND last_save_at >= agora − 30 min AND started_at >=
agora − 8 h`. Uma linha com `closed_at IS NULL` fora disso está **vencida**: o próximo
salvamento automático da mesma pessoa no documento, na mesma transação e **antes** de abrir a
sessão nova, grava nela `closed_at` (`last_save_at + 30 min` para `inactivity`; `started_at +
8 h` para `max_duration`, o que vier primeiro) e o `close_reason`. Um salvamento automático de
página que muda área, endereço ou "somente com login" encerra a sessão aberta com `metadata`
(research R25). O job diário `site.edit_sessions.prune` encerra do mesmo jeito as vencidas que
ninguém retomou e apaga as encerradas há mais de 180 dias.

### site_images

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| sha256 | TEXT UNIQUE | hex de 64 caracteres, dos bytes **já saneados**; nome do arquivo |
| mime | TEXT | `image/png` \| `image/jpeg` \| `image/webp` |
| ext | TEXT | `png` \| `jpg` \| `webp` |
| bytes | INTEGER | ≤ `NEXHUB_IMAGE_MAX_BYTES` |
| width / height | INTEGER | dimensões de **exibição** (trocadas nas orientações 5–8 do EXIF); lado ≤ 8192; produto ≤ 40.000.000 |
| alt_default | TEXT NULL | até 300; sugestão para o bloco Imagem |
| unused_since | TEXT NULL | preenchido pelo job quando a imagem fica sem referência; limpo quando volta a ter; a imagem é apagada pelo `site.images.gc` quando `unused_since` tem mais de 30 dias |
| version | INTEGER | |
| uploaded_by / uploaded_at | INTEGER NULL / TEXT | |

Arquivo em `data/uploads/site/<sha256>.<ext>`. Enviar o mesmo conteúdo duas vezes devolve a
linha existente. A classe de acesso da imagem (pública, restrita ou interna) é derivada de
`site_refs` a cada pedido de `/media/site/*` (research R12).

### site_refs

Referências calculadas na **mesma transação** de cada gravação. Servem para os avisos de
exclusão, os links quebrados (FR-024), o "onde é usada", o acesso às imagens e a limpeza.

| Campo | Tipo | Regras |
|---|---|---|
| source_kind | TEXT | `page_draft` \| `page_version` \| `global_draft` \| `global_version` \| `section` \| `template` |
| source_id | INTEGER NOT NULL | id da página, da versão, da seção salva ou do modelo; para globais, o id da versão, ou 0 no rascunho com `source_key` |
| source_key | TEXT NOT NULL DEFAULT `''` | `nav` \| `header` \| `footer` quando é global; `''` nas demais. CHECK: `source_key IN ('','nav','header','footer')` e `(source_kind LIKE 'global_%') = (source_key <> '')` |
| target_kind | TEXT | `page` \| `image` |
| target_id | INTEGER | |

PK `(source_kind, source_id, source_key, target_kind, target_id)`; índice `(target_kind,
target_id)`. As imagens referenciadas por `style.bg.image` também entram. O tema não referencia
imagens nem páginas, então não gera linhas.

O `source_key` não pode ser nulo: numa tabela `STRICT`, o SQLite torna `NOT NULL` toda coluna da
`PRIMARY KEY` que não seja `INTEGER PRIMARY KEY`. O teste de migração grava referências de todas
as origens e confere que o CHECK recusa combinações trocadas.

## Módulo `directory`

### directory_categories

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| kind | TEXT | `department` \| `system` |
| name | TEXT | 1–80; `UNIQUE(kind, name COLLATE NOCASE)`; duplicado no mesmo tipo → `409 name_taken` (conferido no serviço) |
| position | INTEGER | ordem de exibição |
| version | INTEGER | |
| created_at / updated_at | TEXT | |

### directory_departments

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| name | TEXT | 1–120 |
| acronym | TEXT UNIQUE COLLATE NOCASE | 1–20; letras, números, `-`, `.`, `/`; chave do CSV; duplicada → `409 acronym_taken` (conferido no serviço antes da gravação, sem diferenciar maiúsculas) |
| parent_id | INTEGER NULL → directory_departments.id **ON DELETE SET NULL** | ciclos recusados no serviço (`department_cycle`) |
| category_id | INTEGER NULL → directory_categories.id **ON DELETE RESTRICT** | categoria do tipo `department` (serviço) |
| area_id | INTEGER NULL | área de permissão opcional (FR-027); **sem FK** |
| phone | TEXT NULL | até 40; `[+0-9 ()-]` |
| extension | TEXT NULL | ramal; até 20; dígitos, espaço, `/`, `,` e `-` |
| email | TEXT NULL | até 254; formato e-mail |
| location | TEXT NULL | até 200 |
| hours | TEXT NULL | horário de atendimento; até 200 |
| manager | TEXT NULL | responsável (texto livre); até 120 |
| position | INTEGER | 0–9999 |
| active | INTEGER (0/1) | |
| version | INTEGER | |
| created_at / updated_at | TEXT | |

### directory_systems

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| name | TEXT UNIQUE COLLATE NOCASE | 1–120; chave do CSV; duplicado → `409 name_taken` (conferido no serviço antes da gravação, sem diferenciar maiúsculas) |
| url | TEXT | até 2.048; só `http:`/`https:` (`linkSchema` `url`) |
| category_id | INTEGER NULL → directory_categories.id **ON DELETE RESTRICT** | categoria do tipo `system` |
| description | TEXT NULL | até 500; texto simples |
| department_id | INTEGER NULL → directory_departments.id **ON DELETE SET NULL** | departamento responsável |
| internal | INTEGER (0/1) | 1 = interno, 0 = externo |
| position | INTEGER | 0–9999 |
| active | INTEGER (0/1) | |
| version | INTEGER | |
| created_at / updated_at | TEXT | |

### directory_field_visibility

| Campo | Tipo | Regras |
|---|---|---|
| entity | TEXT | `department` \| `system`; parte da PK |
| field | TEXT | parte da PK; lista fechada abaixo |
| visibility | TEXT | `public` \| `login` \| `hidden` |
| version | INTEGER | uma versão por linha; `PUT` grava todas numa transação |
| updated_by / updated_at | INTEGER NULL / TEXT | |

Campos configuráveis (FR-030), preenchidos pela migração com `public`, exceto `manager`, que
começa `hidden`:
- `department`: `acronym`, `parent`, `category`, `phone`, `extension`, `email`, `location`,
  `hours`, `manager`;
- `system`: `url`, `category`, `description`, `department`, `internal`.

O nome é sempre público.

## Situação da página (derivada, research R13)

| Situação | Condição |
|---|---|
| Rascunho | `live_version_id IS NULL AND first_published_at IS NULL` |
| Publicada | `live_version_id IS NOT NULL AND draft_rev = live_rev` |
| Com alterações não publicadas | `live_version_id IS NOT NULL AND draft_rev > live_rev` |
| Despublicada | `live_version_id IS NULL AND first_published_at IS NOT NULL` |
| Em revisão (eixo à parte) | `review_state = 'pending'`; aparece junto com qualquer das anteriores |
| Devolvida (eixo à parte) | `review_state = 'returned'`; mostra `review_comment` |

### Transições

| Ação | Permissão | Pré-condição | Efeito | Auditoria |
|---|---|---|---|---|
| create | `site.pages: create` (+ área) | slug válido e livre; `templateId` existente, se informado | linha nova, `draft_rev = 1`; documento vazio ou cópia do modelo com ids novos; `owner_id` = quem criou | `site.page.create` |
| save (manual) | `edit` (`own`/`all` + área) | `version` igual; validação de rascunho e contraste | grava título, endereço (se nunca publicada), "somente com login", área e documento; `draft_rev++`; `pending` → `none`; encerra a sessão de edição aberta da pessoa (`manual_save`) | `site.page.update` com `origem: "manual"` |
| save (automático) | `edit` | idem | idem, exceto encerrar sessão: encerra a sessão vencida, se houver; abre uma sessão se não há aberta, ou atualiza a aberta; se área, endereço ou "somente com login" mudaram, encerra a aberta (`metadata`) e abre outra | `site.page.update` com `origem: "auto"` **só no primeiro salvamento da sessão**; quando a sessão nasce por `metadata`, o evento traz `campos` com `{ de, para }` |
| submit | `edit` | `review_state ≠ pending` | `pending`; limpa o comentário; encerra as sessões abertas do documento | `site.page.submit` |
| return | `publish` | `pending`; comentário 1–500 | `returned` com o comentário; encerra as sessões abertas | `site.page.return` |
| publish | `publish` | conferidos **nesta ordem**: `draftRev` igual (senão `409 rev_mismatch`), `version` igual (senão `409 version_mismatch`), validação de publicação (completude, imagens existentes) e contraste com o tema publicado (senão `400`), página inicial nunca "somente com login" | versão n+1; `live_version_id`, `live_rev`, `first_published_at` (se nulo), `published_*`; `review_state = none`; encerra as sessões abertas; poda > 50 | `site.page.publish` |
| unpublish | `publish` | publicada; não é a inicial | `live_version_id = NULL` (`first_published_at` fica) | `site.page.unpublish` |
| restore(n) | `edit` | versão n existe; `version` igual; contraste da versão n com o tema publicado atual; na página inicial, versão n não "somente com login" (senão `409 home_login_only`) | documento, título e "somente com login" da versão n viram o rascunho; `draft_rev++`; `pending` → `none`; encerra as sessões abertas | `site.page.restore` |
| setHome | `publish` na página nova **e** na atual | alvo publicado e não "somente com login" | troca o `is_home` numa transação | `site.page.sethome` |
| delete | `delete` (Editor tem `all`) | não é a inicial; `version` igual | apaga a página, as versões (`CASCADE`), as `site_refs` de origem e as sessões de edição; as referências de destino ficam e passam a apontar para uma página indisponível | `site.page.delete` |

Globais (`nav`, `header`, `footer`, `theme`): `save` (manual e automático), `publish` e
`restore(n)` com a mesma semântica, sem revisão, dono nem área. Permissões: `site.navigation`
para `nav`; `site.layout` para `header`, `footer` e `theme`. O contraste de `header` e `footer`
é conferido com o tema publicado ao salvar, publicar e restaurar, como nas páginas. O `theme`
ao salvar e ao restaurar confere só as regras do próprio tema, porque vira **rascunho** (que
nenhum documento usa). Publicar o **tema** verifica o contraste do tema novo em todos os
documentos guardados (rascunhos e versão publicada atual de páginas, `header` e `footer`, seções
salvas e modelos; o histórico não entra) e recusa com a lista se algum falhar (research R24). A verificação pesada roda
antes, numa leitura; a transação de publicação só reconfere os documentos cuja marca
(`draft_rev` ou `version`) mudou desde então, e os novos. Auditoria
`site.<chave>.update|publish|restore`.

Seções salvas e modelos: `create`, `update` e `delete` com `version`, sem rascunho nem
publicação (research R27).

**Retenção** (FR-021): ao publicar a versão n+1, apaga as versões com `number ≤ n + 1 − 50`. A
versão publicada é sempre a de maior número, então nunca é podada.

**Invariantes**:
1. Existe sempre exatamente uma página com `is_home = 1`, e ela está publicada.
2. A versão publicada da página inicial tem `login_only = 0` (a gravação do rascunho da página
   inicial com `login_only = 1` é recusada com `home_login_only`).
3. `slug` não muda depois de `first_published_at` (gatilho).
4. `site_page_versions` e `site_global_versions` nunca são alteradas (gatilho).
5. Todo documento gravado (rascunho, versão, seção salva ou modelo) passou pelo esquema da lista
   fechada, pelos limites da FR-012 e pela verificação de contraste com o tema publicado no
   momento da gravação, na mesma transação. Toda versão publicada passou também pela validação
   de publicação.
6. Nenhum documento guardado (fora do histórico) tem par de cores abaixo do mínimo com o tema
   publicado: a publicação do tema é recusada se criaria um.
7. `site_refs` reflete exatamente os documentos gravados (recalculada na mesma transação).
8. Por (documento, pessoa) existe no máximo uma sessão de edição com `closed_at IS NULL`
   (índice único parcial; a sessão vencida é encerrada antes de abrir outra).

## Semente (migração `site` 002, FR-005)

`INSERT … WHERE NOT EXISTS`, idempotente, sem ler tabelas de outros módulos:
- página com o endereço `pagina-inicial` (`inicio` é reservado), `is_home = 1`,
  `owner_id = NULL` e título "Página inicial";
- documento: uma `Section` de 1 coluna com um `SiteLogo` (mostra o nome do site lido na
  exibição, FR-026) e um `Text` com "Bem-vindo ao Nexhub. Em breve, mais conteúdo por aqui.";
- versão 1 publicada com o mesmo conteúdo;
- `nav` vazio; `header` com `SiteLogo`; `footer` com um `Text` neutro;
- `theme` com a identidade Nexhub (contracts/blocks.md, "Tema");
- cada global com a versão 1 publicada;
- modelo "Página de serviço" (seção de título, seção `2-1` com texto e barra de links, seção de
  contatos), sem imagens.

Isso roda tanto numa instalação nova quanto num banco restaurado de um backup da 001.

## Permissões (registro de recursos)

```text
{ id: "site.pages", label: "Páginas do site", actions: [view, create, edit, delete, publish],
  ownable: true, areaScoped: true,
  defaultGrants: { editor: [view:all, create:all, edit:all, publish:all, delete:all],
                   author: [view:all, create:all, edit:own] } }
{ id: "site.navigation", label: "Menu do site", actions: [view, edit, publish],
  ownable: false, areaScoped: false, defaultGrants: { editor: [view:all, edit:all, publish:all] } }
{ id: "site.layout", label: "Cabeçalho, rodapé, tema, modelos e seções compartilhadas", actions: [view, edit, publish],
  ownable: false, areaScoped: false, defaultGrants: { editor: [view:all, edit:all, publish:all] } }
{ id: "directory.entries", label: "Diretório", actions: [view, create, edit, delete],
  ownable: false, areaScoped: false,
  defaultGrants: { editor: [view:all, create:all, edit:all, delete:all] } }
{ id: "directory.settings", label: "Visibilidade do diretório", actions: [view, edit],
  ownable: false, areaScoped: false, adminOnly: true }
```

- O Administrador tem tudo (FR-034). O Editor recebe `delete: all` em páginas e no diretório
  (P12 aprovada, FR-034 emendada).
- `site.layout: edit` também gerencia **modelos** e **seções salvas compartilhadas**; a
  publicação do tema exige `site.layout: publish`.
- **Seções salvas pessoais**: criar, renomear, alterar e excluir as próprias exige
  `site.pages: edit` (qualquer alcance). Ler uma pessoal de outra pessoa é `404`.
- **Inserir** seção salva e **criar página por modelo** não exigem nada além da operação de
  destino (`site.pages: edit` na página; `site.pages: create`).
- **Respostas que listam documentos de terceiros** (problemas de contraste de `theme/check` e da
  publicação do tema, "onde é usada" das imagens, referências de entrada de uma página e a
  lista de usos do `409 image_in_use`): cada item só traz id e título se quem pede pode ver o
  documento (`authz.filter` de `site.pages` com alcance e áreas; `view` no recurso dos globais;
  seções compartilhadas, as pessoais da própria pessoa e modelos). Os demais saem só
  **agregados**, sem id, título nem caminho (quantas páginas de outras áreas; quantas seções
  pessoais de outras pessoas, e, só na verificação do tema, o nome de exibição da dona, para
  que ela seja avisada). A varredura de autorização tem fixture com perfil
  restrito a área para essas rotas (research R21, P20).
- `areaUsage`: o `site` conta as páginas com `area_id`, e o `directory` conta os departamentos
  com `area_id` (FR-023b da 001: uma área em uso não pode ser excluída).

## Auditoria (FR-035, FR-036)

Um evento por operação concluída, com as duas exceções da FR-035 (emendada): uma **sessão de
salvamentos automáticos** gera um único evento de alteração, gravado no primeiro salvamento
dela; uma **importação CSV** gera um único evento com as contagens. `itemId` é o id do item. O
`summary` nunca traz o conteúdo do documento. Os campos do diretório e o texto alternativo das
imagens são escalares e curtos, então seguem a regra da 001 (`{ campo: { de, para } }`).

| Ação | Recurso | `summary` |
|---|---|---|
| `site.page.create` | `site.pages` | `{ slug, modelo? }` (`modelo` = nome do modelo usado) |
| `site.page.update` | `site.pages` | `{ slug, rev, origem: "manual" \| "auto", sessao?, campos?: { area?, slug?, somenteLogin?, titulo? } }` (`sessao` só em `auto`; `campos` com `{ de, para }` dos campos de página que mudaram; num evento `auto`, só quando a sessão nasceu por mudança de área, endereço ou "somente com login") |
| `site.page.submit` | `site.pages` | `{ slug, rev }` |
| `site.page.return` | `site.pages` | `{ slug, rev }` (o comentário fica na página, não na auditoria) |
| `site.page.publish` | `site.pages` | `{ slug, versao, rev }` |
| `site.page.unpublish` | `site.pages` | `{ slug, versao }` |
| `site.page.restore` | `site.pages` | `{ slug, versaoRestaurada, rev }` |
| `site.page.sethome` | `site.pages` | `{ slug, anterior }` |
| `site.page.delete` | `site.pages` | `{ slug, referencias }` |
| `site.nav.update` \| `site.header.update` \| `site.footer.update` \| `site.theme.update` | `site.navigation` / `site.layout` | `{ rev, origem, sessao? }` (mesma regra de sessão das páginas) |
| `site.nav.publish` \| `site.header.publish` \| `site.footer.publish` \| `site.theme.publish` | idem | `{ versao, rev }` |
| `site.nav.restore` \| `site.header.restore` \| `site.footer.restore` \| `site.theme.restore` | idem | `{ versaoRestaurada, rev }` |
| `site.section.create` \| `site.section.delete` | `site.pages` (pessoal) / `site.layout` (compartilhada) | `{ nome, compartilhada }` |
| `site.section.update` | idem | `{ nome, alteracoes: { nome?, descricao?, compartilhada?, conteudo?: true } }` |
| `site.template.create` \| `site.template.delete` | `site.layout` | `{ nome }` |
| `site.template.update` | `site.layout` | `{ nome, alteracoes: { nome?, descricao?, ordem?, conteudo?: true } }` |
| `site.image.upload` | `site.pages` | `{ sha256, mime, bytes, width, height, duplicada }` |
| `site.image.update` | `site.pages` | `{ sha256, alteracoes: { altDefault: { de, para } } }` |
| `site.image.delete` | `site.pages` | `{ sha256, motivo: "manual" \| "sem_uso" }` (a limpeza automática grava como sistema) |
| `directory.department.create\|delete` | `directory.entries` | `{ sigla }` |
| `directory.department.update` | `directory.entries` | `{ sigla, alteracoes: { campo: { de, para } } }` |
| `directory.system.create\|delete` | `directory.entries` | `{ nome }` |
| `directory.system.update` | `directory.entries` | `{ nome, alteracoes: { campo: { de, para } } }` |
| `directory.category.create\|delete` | `directory.entries` | `{ tipo, nome }` |
| `directory.category.update` | `directory.entries` | `{ tipo, alteracoes: { nome: { de, para } } }` |
| `directory.reorder` | `directory.entries` | `{ colecao, quantidade }` |
| `directory.visibility.update` | `directory.settings` | `{ alterados: [{ entidade, campo, de, para }] }` |
| `directory.import` | `directory.entries` | `{ tipo, criados, atualizados, recusados, categoriasCriadas }` (**um** evento por importação; P15 aprovada) |
| `directory.export` | `directory.entries` | `{ tipo, linhas }` |
| `auth.login` (canal `site`) | — | `{ canal: "site" }`; a recusa de conta de Administrador grava `denied` com `{ canal: "site", motivo: "perfil_administrador" }` |
| `auth.logout` / `auth.password` (canal `site`) | — | `{ canal: "site" }` |

As recusas (`denied`) seguem a 001: `<recurso>.<ação>` gravado pela guarda ou pelo tratador
central, com o `itemId` e `{ motivo }`. Recusas por contraste ou por validação **não** são
eventos de auditoria (são erros de entrada, como na 001). Os testes de `audit-coverage.test.ts`
cobrem todas as linhas, inclusive "três salvamentos automáticos seguidos geram um evento" e "um
Salvar manual no meio gera o próprio evento e abre sessão nova no salvamento automático
seguinte".

## Alterações em tabelas da fase 001

- **`auth_sessions`** (migração `auth` 002): coluna `channel TEXT NOT NULL DEFAULT 'panel' CHECK
  (channel IN ('panel','site'))`. As sessões existentes ficam `panel`.
- **`auth_login_attempts` e `auth_lockouts`** (mesma migração): recriadas com o CHECK `key LIKE
  'u:%' OR key LIKE 's:%' OR key LIKE 'ip:%'`. A migração copia as linhas existentes.

## Backup e restauração (FR-046, SC-009)

- As tabelas `site_*` (inclusive tema, seções salvas, modelos e sessões de edição) e
  `directory_*` (itens, categorias e visibilidade) vão no snapshot do banco (FR-046). As imagens vão em `uploads/site/`, que já faz parte de
  `uploads` (`backup.paths` do módulo `backup`).
- As folhas de estilo não são guardadas: depois da restauração, são geradas de novo a partir das
  versões restauradas, com o mesmo hash (saída determinística).
- Não há `onRestore`. Rascunhos, versões, tema, seções, modelos e diretório voltam ao momento do
  backup, junto com os arquivos.
- Depois da restauração, todas as sessões de login são apagadas (regra da 001), inclusive as do
  site. As sessões de edição restauradas que ficaram abertas viram inativas pelo tempo.
- Restaurar um backup da 001 na 002 cria as tabelas, a semente (inclusive tema e modelo) e a
  pasta `uploads/site` sob demanda.
- O job `site.images.gc` roda depois de uma restauração normalmente. Arquivos sem linha no banco
  com mais de 1 h são apagados.
