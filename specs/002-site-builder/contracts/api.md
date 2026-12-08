# Contrato da API HTTP — Construtor Visual e Site Público

Estende [../../001-platform-foundation/contracts/api.md](../../001-platform-foundation/contracts/api.md).
Valem todas as convenções de lá: base `/api/v1`, JSON UTF-8, Zod do pacote `shared`, CSRF por
token e `Origin`, faixas de IP, `version` com `409`, paginação, formato de erro, `ref` e
manutenção. Aqui ficam só as rotas e regras novas.

## Convenções novas

- **Faixas de IP**: todas as rotas `/public/*` desta fase têm `ipRestricted: false`, inclusive
  `/public/auth/*`. As demais rotas novas (`/site/*` e `/directory/*`) ficam sob as faixas, como o
  resto do painel.
- **Sessão opcional nas rotas públicas**: o `sessionMiddleware` já resolve a sessão em todo
  `/api/*`. As rotas públicas a usam para decidir o que mostrar, nunca para exigir permissão.
  Para conteúdo restrito, uma sessão com `mustChangePassword` conta como "sem login".
- **Canal da sessão** (research R15): uma sessão criada por `/public/auth/login` tem
  `channel = "site"`. Cada rota declara os canais que aceita com uma opção **genérica** nova do
  contrato de módulo, sem o núcleo conhecer prefixos de rota de nenhum módulo:

  ```ts
  interface RouteOptions {
    // ...opções da 001
    /** Canais de sessão aceitos. Padrão: ["panel"]; nas rotas { public: true }: ["panel", "site"]. */
    sessionChannels?: Array<"panel" | "site">;
  }
  ```

  O `routeGuard` trata uma sessão de canal não aceito como ausente: `401 unauthenticated` nas
  rotas que exigem sessão, e "sem sessão" nas rotas públicas. Fora das rotas `{ public: true }`
  (que já aceitam os dois canais), só `/public/auth/logout` declara `["panel", "site"]` e
  `/public/auth/password` declara `["site"]`. Todas as outras rotas da 001 e desta fase ficam no
  padrão `["panel"]`. Uma sessão `panel` vale nas duas superfícies. A
  opção entra no `module-contract.md` da 001 (gate 4 do plano), e a varredura de autorização
  chama cada rota também com uma sessão `site`.
- **Token CSRF pré-sessão** (decisão do responsável de 2026-12-04; research R15a): os dois
  logins (`POST /auth/login` da 001 e `POST /public/auth/login`) **exigem token CSRF**, além do
  `Origin`. Desenho sem estado no servidor (double-submit assinado):
  - `GET /auth/csrf` (painel, sob as faixas de IP) e `GET /public/auth/csrf` (site,
    `ipRestricted: false`, sempre ativa), as duas `{ public: true }` e com a mesma função do
    núcleo, respondem `200 { csrfToken }` e gravam o cookie `__Host-nexhub_precsrf` (em
    requisição não segura, `nexhub_precsrf` sem `Secure`, como o cookie de sessão; HttpOnly,
    SameSite=Strict, Path=/, Max-Age 7200) com o valor `issuedAt.nonce` (segundos desde a
    época e 32 bytes aleatórios em base64url). Cada `GET` gera um par novo, sem reaproveitar o
    anterior (o cliente busca o token logo antes de cada envio).
  - `csrfToken = base64url(HMAC-SHA256(NEXHUB_SESSION_SECRET, "precsrf:" + issuedAt + "." + nonce))`.
    Nada é gravado no banco.
  - O login envia `X-CSRF-Token` com esse valor; o `routeGuard` recalcula o HMAC a partir do
    cookie, compara em tempo constante e recusa `issuedAt` com mais de 7200 s ou no futuro (o
    prazo vale no servidor, não só pelo Max-Age do navegador). Cookie ausente, cabeçalho ausente,
    valor diferente ou par vencido → `403 forbidden/csrf`, auditado `auth.csrf` como `anônimo`,
    antes do handler (não conta tentativa de senha nem ocupa a fila do scrypt).
  - No sucesso, o cookie pré-sessão é apagado e o `csrfToken` da sessão assume; `logout` e
    `password` continuam exigindo o token **da sessão**. Nas recusas `401`/`429` o cookie
    fica, e o navegador busca um token novo antes de cada envio.
  - Opção genérica de rota nova no contrato de módulo: `preSessionCsrf?: boolean`. A opção
    `csrfTokenExempt` da 001 **sai** de `RouteOptions` (só o login a usava).
  - **Formato único da recusa**: toda recusa de token CSRF, pré-sessão **ou da sessão** (rotas da
    001 e desta fase), passa a responder `403 forbidden` com `reason: "csrf"`; hoje a do token da
    sessão sai sem `reason`. Assim a ação `auth.csrf` tem uma só forma de resposta (T051, T001).
    A recusa de `Origin` (`auth.origin`) continua sem `reason`.
- **Cache**: `Cache-Control: no-store` continua em todo `/api/*`. As rotas públicas que dependem
  da sessão (`/public/pages/*`, `/public/chrome` e `/public/directory`) também enviam
  `Vary: Cookie`. Imagens e folhas de estilo geradas têm regra própria (seção "Arquivos públicos
  fora de `/api`").
- **Documento resolvido**: toda resposta que entrega um documento de nós para exibir ou editar
  (público, pré-visualização e leitura no painel) o entrega migrado ao formato atual e
  **resolvido**: imagens com `{ id, src, width, height }` e links `page` com `slug` ou
  `unavailable` ([blocks.md](blocks.md), "Documento resolvido").
- **Limite de corpo**: 1 MB, como na 001, exceto:
  - gravação de documento (`PUT …/draft`, seções salvas, modelos e `POST /site/preview`):
    `bodyLimitBytes = 1,25 MiB`, uma opção nova e genérica de rota no núcleo. O documento em si
    continua limitado a 1 MiB (FR-012);
  - envio de imagem: `streamingBody`, até `NEXHUB_IMAGE_MAX_BYTES` (padrão 5 MiB);
  - CSV: `streamingBody`, até 2 MiB.
- **`reason` novos** (enum fechado, somado aos da 001):

  | `reason` | Código | Quando |
  |---|---|---|
  | `slug_taken` | 409 `conflict` | endereço já usado por outra página |
  | `slug_reserved` | 400 `validation` | palavra reservada (data-model) |
  | `slug_locked` | 409 `conflict` | troca de endereço depois da primeira publicação (FR-003) |
  | `is_home` | 409 `conflict` | excluir ou despublicar a página inicial (FR-004) |
  | `home_login_only` | 409 `conflict` | página inicial "somente com login", ou `setHome` numa página restrita ou não publicada |
  | `rev_mismatch` | 409 `conflict` | publicar com `draftRev` diferente do rascunho atual (o rascunho mudou desde a pré-visualização) |
  | `review_state` | 409 `conflict` | enviar uma página já em revisão, ou devolver uma que não está |
  | `content_invalid` | 400 `validation` | documento fora da lista fechada; `fields` traz o caminho do bloco e a mensagem (SC-007) |
  | `content_limits` | 400 `validation` | mais de 200 nós, mais de 4 níveis, mais de 1 MiB ou mais de 48 filhos numa `Grid` (FR-012) |
  | `contrast_insufficient` | 400 `validation` | par de texto e fundo abaixo de 4,5:1 (3:1 para texto grande), no documento, no tema, ou num documento guardado ao publicar o tema; `fields: [{ path, ratio, minimum, foreground, background, doc? }]` (research R24) |
  | `contrast_image_overlay` | 400 `validation` | texto sobre imagem de fundo sem véu (P18); `fields` com o caminho do nó |
  | `section_root` | 400 `validation` | seção salva cuja raiz não é exatamente um nó `Section` |
  | `limit_reached` | 409 `conflict` | mais de 200 seções salvas pessoais da mesma pessoa, mais de 500 seções pessoais no total da instalação, mais de 500 compartilhadas ou mais de 100 modelos |
  | `unsupported_type` | 400 `validation` | imagem que não é PNG, JPEG nem WebP pelos bytes (FR-016) |
  | `image_dimensions` | 400 `validation` | lado acima de 8.192 px ou mais de 40 MP |
  | `image_animated` | 400 `validation` | APNG ou WebP animado |
  | `image_corrupt` | 400 `validation` | estrutura truncada ou inválida |
  | `image_in_use` | 409 `conflict` | excluir uma imagem com referências |
  | `login_required` | 401 `unauthenticated` | página publicada "somente com login" sem sessão válida (FR-037a) |
  | `csrf` | 403 `forbidden` | qualquer recusa de token CSRF (`auth.csrf`): login (`/auth/login` ou `/public/auth/login`) sem `X-CSRF-Token`, sem o cookie pré-sessão, com token que não confere com ele ou com par de mais de 2 h; e demais requisições não-GET sem o token da sessão ou com token diferente ("Token CSRF pré-sessão") |
  | `site_login_disabled` | 404 `not_found` | `POST /public/auth/login` ou `/public/auth/password` enquanto o login do site está desligado (`loginAvailable = false`) |
  | `must_change_password` | 401 `unauthenticated` (rotas públicas) | conteúdo restrito com troca de senha pendente |
  | `category_in_use` | 409 `conflict` | excluir uma categoria com itens |
  | `category_kind` | 400 `validation` | categoria de outro tipo (departamento × sistema) |
  | `department_cycle` | 400 `validation` | departamento superior que forma ciclo |
  | `acronym_taken` / `name_taken` | 409 `conflict` | sigla duplicada (`acronym_taken`); nome de sistema, de modelo de página ou de categoria do mesmo tipo duplicado, sem diferenciar maiúsculas (`name_taken`) |
  | `csv_invalid` | 422 `unprocessable` | arquivo ilegível, cabeçalho errado, codificação inválida ou bytes iniciais que não são de texto (arquivo binário, byte NUL, caracteres de controle fora de TAB, CR e LF, assinaturas de xlsx/zip, xls antigo, PDF, MZ, PNG ou JPEG) (csv-diretorio.md, "Bytes iniciais") |
  | `csv_too_large` | 413 `payload_too_large` | mais de 2 MiB ou mais de 2.000 linhas |
  | `plan_changed` | 409 `conflict` | o resultado da importação mudou entre a pré-visualização e a confirmação |
  | `order_mismatch` | 409 `conflict` | a lista de ids da reordenação não é o conjunto atual |
  | `template_not_found` | 404 `not_found` | `templateId` inexistente ao criar página |

  O enum `code` da 001 é fechado e não muda: só entram `reason` novos.

## Site público (sem sessão obrigatória)

| Método | Rota | Resposta / regras |
|---|---|---|
| GET | `/public/site` | **inalterada** (módulo `system`): `{ name }` |
| GET | `/public/chrome` | `{ nav: NavItemPublic[], header: Doc, footer: Doc, styles: { theme, header, footer }, loginAvailable: boolean, session: { displayName } \| null }`. `styles` traz os endereços das folhas geradas das versões publicadas (`/site-css/theme-<id>-<hash>.css`, `/site-css/header-…`, `/site-css/footer-…`). `session` vem preenchida sempre que há uma sessão válida, mesmo com `loginAvailable = false`, para o botão Sair continuar disponível. Usa as versões **publicadas**. O menu vem já filtrado: tira os itens que apontam para páginas despublicadas ou excluídas, e os de páginas "somente com login" quando não há sessão válida (FR-024, FR-037c). Os grupos que ficam vazios também saem. Os links `page` saem resolvidos como `{ kind: "page", pageId, slug }` (blocks.md). `loginAvailable` vem de `SessionService.publicLoginAvailable()` (módulo `auth`), que é `true` se algum módulo declarou demanda: o `site` quando existe pelo menos uma página publicada "somente com login", e o `directory` quando algum campo tem visibilidade `login` (research R15). `Vary: Cookie`. |
| GET | `/public/pages/home` | igual a `/public/pages/:slug` para a página inicial. Nunca responde `401` (invariante 2 do data-model). |
| GET | `/public/pages/:slug` | `200 { page: { id, slug, title, loginOnly, isHome, publishedAt, doc: Doc, styles: { page: "/site-css/page-<id da versão>-<hash>.css" } } }`. O `doc` é a versão publicada, migrada ao formato atual, validada e resolvida (FR-013, FR-047). Os nós inválidos são retirados; valores de estilo inválidos são descartados (o nó continua sem eles). Os links `page` saem resolvidos com o `slug`, ou ficam sem link se o destino não está disponível para quem vê. As imagens saem com `{ id, src: "/media/site/<sha256>.<ext>", width, height }`. Respostas: inexistente, rascunho ou despublicada dá `404 not_found` para todos, com ou sem sessão (FR-038). Restrita sem sessão válida dá `401 unauthenticated/login_required`, sem título nem blocos. Restrita com troca de senha pendente dá `401 unauthenticated/must_change_password`. `Vary: Cookie`. |
| GET | `/public/directory?kinds=department,system&categories=1,2` | `{ visibility: { department: {campo: "public"\|"login"}, system: {...} }, categories: [{ id, kind, name, position }], departments: [...], systems: [...] }`. Só itens ativos. Só os campos permitidos para quem vê (anônimo: `public`; com sessão: `public` e `login`; `hidden` nunca, FR-030). Os campos vazios não são enviados. Departamento superior e departamento responsável saem como `{ id, name, acronym? }`, respeitando a visibilidade; a referência é **omitida** quando o departamento referenciado está inativo (nem nome nem sigla de item inativo saem do servidor). Ao servir, `url` e `email` são revalidados com o `linkSchema` (`url` e `email`) e omitidos se inválidos, para o caso de dados que chegaram ao banco por outro caminho (FR-047); o componente monta o `href` com o mesmo `hrefFor` de `src/site/render/Link.tsx`. Os itens vêm em ordem de categoria, `position` e nome. `kinds` e `categories` são opcionais (padrão: tudo). `Vary: Cookie`. |
| GET | `/public/manifest.webmanifest` | inalterada |

### Login no site público (FR-037b)

Todas com `ipRestricted: false`. `login` e `password` respondem `404 not_found/site_login_disabled`
enquanto `loginAvailable = false` (research R15). `logout`, `session` e `csrf` ficam **sempre** ativas:
quem entrou pelo site continua podendo sair mesmo depois que a última página restrita for
despublicada.

| Método | Rota | Corpo | Resposta / regras |
|---|---|---|---|
| POST | `/public/auth/login` | `{ username, password }` | `200 { displayName, csrfToken, mustChangePassword }` + cookie de sessão `channel = "site"`; `401 unauthenticated` genérico; `429 locked` com `retryAfterSeconds`. Mesmas regras da 001 (scrypt, hash fictício, tempo constante, `Origin` obrigatório) e **exige `X-CSRF-Token` pré-sessão** obtido em `GET /public/auth/csrf` (rota `preSessionCsrf: true`; sem ele, `403 forbidden/csrf` auditado `auth.csrf`; "Token CSRF pré-sessão"). No sucesso, apaga o cookie pré-sessão. Bloqueio pela chave `s:<usuário>`, com os parâmetros de `security.params`. No máximo 10 logins do site na fila do scrypt; acima disso, `429 locked` com `retryAfterSeconds: 1`. **Contas com o perfil Administrador não entram pelo site** (P10 aprovada; spec FR-037b): a resposta é o mesmo `401` genérico de senha errada, com o mesmo tempo, e a tentativa conta falha na chave `s:`. A tela de login do site diz, sem condicionar ao usuário digitado, que administradores entram pelo painel. Substitui a sessão anterior do navegador. Auditoria `auth.login` com `{ canal: "site" }` (a recusa de Administrador grava `outcome: denied` com `{ canal: "site", motivo: "perfil_administrador" }`). |
| GET | `/public/auth/csrf` | — | `200 { csrfToken }` + cookie `__Host-nexhub_precsrf` ("Token CSRF pré-sessão"). `{ public: true }`, sempre ativa, sem auditoria. |
| POST | `/public/auth/logout` | — | `204`; apaga a sessão (`sessionChannels: ["panel", "site"]`) e o cookie. Exige o token CSRF. Sempre ativa. Auditoria `auth.logout`. |
| GET | `/public/auth/session` | — | `200 { authenticated: false }` ou `200 { authenticated: true, displayName, csrfToken, mustChangePassword }`. Nunca traz permissões, id ou perfil (Constituição I). Sempre ativa. |
| POST | `/public/auth/password` | `{ currentPassword, newPassword }` | **Só a troca obrigatória**: aceita apenas sessão `site` com `mustChangePassword = true`. Rota `{ authenticated: true }`, `allowDuringPasswordChange`, `sessionChannels: ["site"]`: sessão `panel` recebe `401` (canal não aceito), e sessão `site` sem troca pendente recebe `403 forbidden`, auditado. A troca voluntária continua só em `/auth/password`, sob as faixas de IP. `204`; mesma política de senha da 001 (`400 validation/password_policy`); encerra as outras sessões `site` da conta e **mantém** as `panel`. Exige o token CSRF. A senha atual errada conta falha na chave `s:` e pode levar a `429 locked`. Auditoria `auth.password` com `{ canal: "site" }`. |

## Arquivos públicos fora de `/api`: imagens e folhas de estilo

| Método | Rota | Resposta |
|---|---|---|
| GET | `/site-css/<escopo>-<id>-<hash>.css` | Folha gerada (research R4; gramática em [blocks.md](blocks.md), "Geração das folhas de estilo"). Nome validado por `^(page\|header\|footer\|theme)-[0-9]{1,12}-[0-9a-f]{16}\.css$`. `escopo` + `id` apontam para `site_page_versions.id` (`page`) ou `site_global_versions.id` da chave (`header`, `footer`, `theme`). O servidor gera a folha a partir da versão, calcula o hash e responde `404` se o hash do nome não bate (versão do gerador mudou) ou se a versão não existe. Acesso: `theme`, `header` e `footer` públicos; `page` segue a página **atual**: publicada e sem "somente com login" → pública; "somente com login" → exige sessão válida (qualquer canal, sem troca de senha pendente); despublicada ou excluída → `404`; quem não tem acesso recebe o mesmo `404`. Cabeçalhos: `Content-Type: text/css; charset=utf-8`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Referrer-Policy: same-origin`; pública: `Cache-Control: public, max-age=31536000, immutable`; restrita: `Cache-Control: no-store` e `Vary: Cookie`. Sem faixas de IP. Durante a manutenção, `503`. |
| GET | `/media/site/<sha256>.<png\|jpg\|webp>` | Bytes da imagem. O nome é validado por `^[0-9a-f]{64}\.(png\|jpg\|webp)$`, e o arquivo precisa ter linha em `site_images`. Sem faixas de IP. `Content-Type` vem do banco. O acesso depende de onde a imagem é usada, calculado pelo `site` a partir de `site_refs` numa consulta indexada (research R12): **(a) pública** — referenciada pela versão publicada de uma página sem "somente com login" ou pela versão publicada de `header`/`footer`: sem sessão, `Cache-Control: private, max-age=31536000, immutable`; **(b) restrita** — fora de (a) e referenciada pela versão publicada de uma página "somente com login": exige sessão válida de qualquer canal, sem troca de senha pendente; **(c) interna** — só em rascunhos, histórico, seções salvas, modelos ou sem referência: exige sessão `panel` com `site.pages: view` (ou `site.layout: view` quando a referência é de `header`/`footer`). Em (b) e (c), `Cache-Control: no-store` e `Vary: Cookie`, e quem não tem acesso recebe o mesmo `404` de imagem inexistente. Cabeçalhos em todos os casos: `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox`, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy: same-origin`. `404` sem corpo útil quando não existe. Durante a manutenção, `503`. |

As duas rotas são montadas pelo núcleo a partir de uma extensão **genérica** do contrato de
módulo (Constituição III), com duas variantes:

```ts
type PublicCache = "immutable" | "no-store";
interface ServerModule {
  // ...campos da 001
  publicFiles?: Array<
    | {
        mount: string;                       // "/media/site" (fora de /api)
        namePattern: RegExp;                 // nome aceito
        kind: "dir";
        dir: string;                         // relativo a data/, ex.: "uploads/site"
        /** Consulta o banco do módulo e decide o acesso. null = 404. Pode ser assíncrono
         *  (as permissões da sessão vêm de `ctx.authz`, que é assíncrono). */
        lookup(name: string, session: SessionInfo | null):
          | { contentType: string; cache: PublicCache }
          | null
          | Promise<{ contentType: string; cache: PublicCache } | null>;
      }
    | {
        mount: string;                       // "/site-css"
        namePattern: RegExp;
        kind: "generated";
        /** Gera o conteúdo e decide o acesso. null = 404. */
        produce(name: string, session: SessionInfo | null):
          | { body: string | Uint8Array; contentType: string; cache: PublicCache }
          | null;
      }
  >;
}
```

O núcleo serve, na variante `dir`, só arquivos regulares dentro de `dir`, sem seguir links. Nas
duas variantes, ele resolve a sessão do cookie (o cookie já tem `Path=/`) com as mesmas regras de
`/api`, inclusive o canal (`["panel", "site"]`) e a troca de senha pendente, e a entrega ao
módulo; a decisão de acesso é do módulo. Os cabeçalhos são fixos por `mount` e são os da tabela
acima. `immutable` vira `Cache-Control: public, max-age=31536000, immutable` nas folhas e
`private, max-age=31536000, immutable` nas imagens; `no-store` sempre vem com `Vary: Cookie`.

**Cabeçalhos de segurança dessas rotas**: o `secureHeaders` global do Hono grava os cabeçalhos
**depois** de `next()` e sobrescreve os existentes (`overwrite` ligado por padrão), então
trocaria a CSP `sandbox` pela CSP global. Por isso o núcleo registra o `secureHeaders` global
com exceção dos `mount` de `publicFiles` (o middleware chama `next()` direto quando o caminho
começa por um `mount`), e a rota de arquivos aplica o próprio conjunto fixo, que repete os
cabeçalhos exigidos pelo Princípio I da constituição (CSP restritiva com `frame-ancestors
'none'`, que não herda do `default-src`; `X-Content-Type-Options`; `Referrer-Policy`). Um teste
de integração confere o valor **exato** de `Content-Security-Policy`, `Cache-Control`,
`X-Content-Type-Options`, `Cross-Origin-Resource-Policy` e `Referrer-Policy` na resposta de
`/media/site/<sha>.png` nos três casos de acesso e de `/site-css/page-…` nos casos público,
restrito e com hash errado.

## Páginas (`site.pages`)

Todas exigem sessão `panel`, faixas de IP e as permissões indicadas. O alcance `own`/`all` e as
áreas são aplicados no serviço (`authz.filter`). Fora do alcance, a resposta é `404` em leituras
e `403` auditado em escritas, como na 001.

| Método | Rota | Ação | Corpo / resposta |
|---|---|---|---|
| GET | `/site/pages?q=&status=&review=&areaId=&page=&pageSize=` | view | paginado: `{ items: [{ id, slug, title, status, review, isHome, loginOnly, areaId, owner: { id, displayName }, updatedAt, publishedAt, liveVersion }] }`. `status` ∈ `draft`, `published`, `changed`, `unpublished`. `review=pending` lista "Aguardando publicação" (FR-020a) e é filtrada por `publish` no alcance e nas áreas de quem pede. |
| GET | `/site/pages/review-count` | view | `{ pending }`: quantas páginas a pessoa pode publicar e estão em revisão (contador do menu) |
| POST | `/site/pages` | create | `{ title, slug, areaId?, templateId? }` → `201 { id, version }`. Sem `templateId`, o documento nasce vazio (`nodes: []`); com ele, o servidor copia o documento do modelo (migrado) com **ids novos** (`404 template_not_found` se não existe). Perfil restrito a áreas precisa informar uma das suas áreas. |
| GET | `/site/pages/:id` | view | `{ id, slug, slugLocked, isHome, areaId, owner, draft: { title, loginOnly, doc, rev, savedAt, savedBy }, live: { number, rev, title, loginOnly, publishedAt, publishedBy } \| null, review: { state, comment?, submittedBy?, submittedAt?, reviewedBy?, reviewedAt? }, warnings: [{ path, kind: "broken_link" \| "restricted_link" \| "image_missing" \| "incomplete" }], theme: { versionId, doc: ThemeDoc }, version }`. O `doc` vem migrado ao formato atual (FR-013) e resolvido. `theme` é o tema **publicado** (dado público, o mesmo da folha do tema), usado pelo editor para conferir o contraste. |
| PUT | `/site/pages/:id/draft` | edit | `{ title, slug?, loginOnly, areaId?, doc, version, autosave?: boolean, themeVersionId? }` → `{ version, rev, savedAt, warnings, theme? }`. Se `themeVersionId` não é o do tema publicado atual, a resposta de sucesso **e** a de `400 contrast_insufficient` trazem `theme: { versionId, doc }` atual (research R25). Validação **de rascunho** (research R5): lista fechada, lugares, links, valores de estilo, limites e **contraste** com o tema publicado (`400 contrast_insufficient` / `contrast_image_overlay`). Campos obrigatórios vazios e imagem inexistente só geram avisos (`incomplete`, `image_missing`); o rascunho é gravado. `slug` só muda se a página nunca foi publicada. `loginOnly = true` na página inicial dá `409 home_login_only`. Tira a página da revisão (FR-020a). `autosave: true` marca o salvamento automático (FR-017a): mesma validação e mesmo `version`; a auditoria segue a sessão de edição (abaixo). |
| POST | `/site/pages/:id/submit` | edit | `{ version }` → `{ version }`; `409 review_state` se já está em revisão |
| POST | `/site/pages/:id/return` | publish | `{ comment (1–500), version }` → `{ version }` |
| POST | `/site/pages/:id/publish` | publish | `{ version, draftRev }` → `{ version, liveVersion }`. A transação está no data-model. As verificações seguem esta ordem: `draftRev` (`409 rev_mismatch` se o rascunho mudou desde a pré-visualização, inclusive por salvamento automático), `version` (`409 version_mismatch`), validação **de publicação** (completude) e contraste. Campo obrigatório vazio ou imagem inexistente dá `400 validation/content_invalid`, com o caminho do nó em `fields` (ex.: "Imagem não encontrada; escolha outra", "Informe o texto alternativo ou marque a imagem como decorativa"). |
| POST | `/site/pages/:id/unpublish` | publish | `{ version }` → `{ version }`; `409 is_home` |
| POST | `/site/pages/:id/home` | publish | `{ version }` → `{ version }`. Exige `publish` também na página inicial atual. `409 home_login_only` se o alvo não está publicado ou é restrito. |
| DELETE | `/site/pages/:id?version=` | delete | `204`; `409 is_home` |
| GET | `/site/pages/:id/refs` | view | `{ total, incoming: [{ kind: "nav" \| "header" \| "footer" \| "page", id?, title?, where: "draft" \| "live", count }], hidden: { pages } }`: quem aponta para esta página, em rascunhos e versões publicadas de páginas, do menu, do cabeçalho e do rodapé (aviso antes de excluir ou despublicar, FR-024a). O histórico não conta. Páginas de origem que quem pede não pode ver (alcance e áreas pelo `authz.filter`) não aparecem em `incoming`: só entram na contagem `hidden.pages` e em `total` (data-model, "Permissões"). |
| GET | `/site/pages/:id/versions` | view | `{ items: [{ number, title, loginOnly, createdAt, createdBy: { id, displayName }, live: boolean }] }`, da mais nova para a mais antiga |
| GET | `/site/pages/:id/versions/:n` | view | `{ number, title, loginOnly, doc, createdAt, createdBy }`, para pré-visualizar (FR-021) |
| POST | `/site/pages/:id/versions/:n/restore` | edit | `{ version }` → `{ version, rev }`. É uma nova edição do rascunho: tira a página da revisão (`pending` → `none`, FR-020a). `400 contrast_insufficient` se a versão n tem combinações que o tema publicado atual não permite. `409 home_login_only` se a página é a inicial e a versão n é "somente com login". |
| GET | `/site/slug-available?slug=&exceptId=` | view | `{ available, reason?: "slug_taken" \| "slug_reserved" \| "format" }`. A sugestão a partir do título é feita no navegador (`slugify` do `shared`). |
| GET | `/site/area-options` | view | `{ items: [{ id, name }] }`: áreas ativas em que a pessoa pode criar ou mover páginas |
| GET | `/site/page-options?q=` | view | `{ items: [{ id, title, slug, status, loginOnly }] }`: para escolher o destino de links internos; inclui todas as páginas que a pessoa pode ver |

**Salvamento automático e sessões de edição** (FR-017a, FR-035, research R25), válido para
`PUT /site/pages/:id/draft` e `PUT /site/globals/:key/draft`:

- O editor envia `autosave: true` a cada 30 s de edição com alterações e ao sair do editor; o
  "Salvar" manual envia `autosave: false` (ou omite).
- O servidor mantém `site_edit_sessions` por (documento, pessoa). No primeiro salvamento
  automático sem sessão aberta, encerra a sessão vencida (se houver), abre uma sessão e grava
  **um** evento `…update` com `{ origem: "auto", sessao, rev }`. Os seguintes da mesma sessão
  não gravam evento.
- Um salvamento manual grava o próprio evento (`origem: "manual"`) e encerra a sessão aberta da
  pessoa. Publicação, envio, devolução, restauração e exclusão encerram as sessões abertas do
  documento. 30 min sem salvamento encerram por inatividade; uma sessão dura no máximo 8 h.
- Um salvamento automático de página que muda `areaId`, `slug` ou `loginOnly` encerra a sessão
  aberta e abre outra, cujo evento traz `campos` com `{ de, para }` (mudanças sensíveis sempre
  têm evento próprio).
- Conflito: `409 version_mismatch` como em qualquer escrita. O editor para o salvamento
  automático e avisa (research R25). Não existe trava de edição.
- Contraste: um `400 contrast_insufficient` num salvamento automático (tema publicado mudou
  durante a edição) **pausa** os salvamentos automáticos até a verificação local passar, sem
  perder a cópia local (research R25).
- A resposta é a mesma da gravação manual; `savedAt` alimenta o indicador "Salvo às 14:32".

**Pré-visualização (FR-018)**: é montada no próprio painel com o `renderDoc` do site e com as
folhas geradas no navegador pelo mesmo gerador do servidor (num `<style nonce>`), a partir de uma
rota que resolve o documento como a rota pública resolveria:

| Método | Rota | Acesso | Corpo / resposta |
|---|---|---|---|
| POST | `/site/preview` | `{ authenticated: true }` + verificação no serviço | `{ target: "page" \| "header" \| "footer" \| "theme", doc, globals: "draft" \| "live", as: "anonymous" \| "login" }` (`as` padrão `"anonymous"`, "visitante sem login", FR-018). Com `target: "page"`, `doc.scope` pode ser `page` ou `section` (seção salva, exibida como corpo de página, blocks.md) (`bodyLimitBytes` 1,25 MiB) → `{ doc: Doc, nav: NavItemPublic[], header: Doc, footer: Doc, theme: ThemeDoc, warnings }`. Não grava nada. O `doc` passa pela mesma validação, migração e resolução da resposta pública: links `page` com `slug` ou `unavailable` (conforme `as`) e imagens resolvidas. Com `target: "theme"`, `doc` é um `ThemeDoc` e a resposta usa a página inicial publicada como amostra. |

- O serviço usa `ctx.authz.check`, que grava o `denied` com a ação certa: `target: "page"` exige
  `site.pages: view`; `header`/`footer`/`theme` exige `site.layout: view`.
- Os globais em **rascunho** só são incluídos se quem pede tem `view` no recurso deles
  (`site.navigation` para o menu e `site.layout` para cabeçalho, rodapé e tema). Sem essa permissão,
  vão as versões **publicadas**, que já são públicas, e a resposta traz o aviso
  `globals_live_only`. Assim o Autor pré-visualiza com o menu, o cabeçalho e o rodapé que o
  visitante vê, sem ganhar acesso aos rascunhos deles.
- Para pré-visualizar uma versão do histórico, o painel envia o `doc` vindo de
  `GET …/versions/:n`.
- Não existe URL pública de pré-visualização. O `frame-ancestors 'none'` também impediria uma.

## Menu, cabeçalho, rodapé e tema

`:key` ∈ `nav` (recurso `site.navigation`), `header`, `footer` e `theme` (recurso
`site.layout`). O tema usa o formato `ThemeDoc` ([blocks.md](blocks.md), "Tema").

| Método | Rota | Ação | Corpo / resposta |
|---|---|---|---|
| GET | `/site/globals/:key` | view | `{ key, draft: { doc, rev }, live: { number, rev, doc, publishedAt, publishedBy }, warnings: [{ path, kind }], theme?, version }` (`theme: { versionId, doc }` publicado em `header` e `footer`, como nas páginas). No `nav`, cada item traz `warnings` de página indisponível (FR-024, US3-2). |
| PUT | `/site/globals/:key/draft` | edit | `{ doc, version, autosave?: boolean, themeVersionId? }` → `{ version, rev, savedAt, warnings, theme? }` (`bodyLimitBytes` 1,25 MiB). Mesma semântica de salvamento automático e de `theme` das páginas. `header`/`footer`: validação de rascunho e contraste com o tema publicado. `theme`: esquema do tema e as regras do próprio tema (`text` sobre `surface` e `surface-alt`, `primary` sobre `surface`) |
| POST | `/site/globals/:key/publish` | publish | `{ version, draftRev }` → `{ version, liveVersion }`. Em `theme`, verifica também o contraste do tema novo em **todos** os documentos guardados (rascunhos e versão publicada atual de páginas, cabeçalho e rodapé, seções salvas e modelos; o histórico não entra) e recusa com `400 contrast_insufficient`, com `fields: [{ doc: { kind, id, title }, path, ratio, minimum, foreground, background }]` e `hidden: { pages, personalSections: [{ owner, count }] }`. `fields` só lista documentos que quem pede pode ver; os outros entram só agregados em `hidden`, sem id, título nem caminho (data-model, "Permissões"; P20). A verificação pesada roda antes, fora da transação de escrita; a transação reconfere só os documentos que mudaram desde então (research R24) |
| POST | `/site/globals/theme/check` | publish | `{ doc: ThemeDoc }` → `{ ok, problems: [ …mesma forma de fields… ], hidden }`. Faz a verificação da publicação sem gravar nada ("Verificar contraste"), com o mesmo filtro |
| GET | `/site/globals/:key/versions` | view | lista igual à das páginas |
| GET | `/site/globals/:key/versions/:n` | view | `{ number, doc, createdAt, createdBy }` |
| POST | `/site/globals/:key/versions/:n/restore` | edit | `{ version }` → `{ version, rev }` |

O `publish` dos globais segue a mesma ordem de verificação das páginas (`draftRev`, `version`,
documento). A restauração de `header` e `footer` confere o contraste da versão com o tema
publicado, como nas páginas. A restauração do tema só confere as regras do próprio tema, porque
o resultado vira rascunho; a verificação nos documentos guardados acontece ao publicar.

## Seções salvas (FR-010c)

Todas exigem sessão `panel` e faixas de IP. Seções **pessoais**: `site.pages: edit` (qualquer
alcance), só a dona lê e altera (de outra pessoa → `404`). Seções **compartilhadas**: leitura com
`site.pages: edit`; criar, alterar, compartilhar, deixar de compartilhar e excluir com
`site.layout: edit` (recusa → `403` auditado).

| Método | Rota | Corpo / resposta |
|---|---|---|
| GET | `/site/sections?scope=mine\|shared\|all&q=` | `{ items: [{ id, name, description, shared, owner: { id, displayName }, updatedAt, nodeCount }] }` |
| GET | `/site/sections/:id` | `{ id, name, description, shared, doc, theme, version }`; `doc` migrado e resolvido; `theme` publicado, como nas páginas |
| POST | `/site/sections` | `{ name, description?, shared?, doc }` → `201 { id, version }`. `doc` com `scope: "section"` e exatamente um `Section` na raiz (`400 section_root`); validação de rascunho e contraste; `409 limit_reached` acima dos limites |
| PATCH | `/site/sections/:id` | `{ name?, description?, shared?, doc?, version }` → `{ version }`. Mudar `shared` conta como criar no grupo de destino (data-model.md, `site_sections`): `409 limit_reached` se compartilhar passar das 500 compartilhadas ou se deixar de compartilhar passar das 200 pessoais da dona ou das 500 pessoais no total |
| DELETE | `/site/sections/:id?version=` | `204`. Não afeta as páginas que já usaram a seção (cópias independentes) |

Inserir uma seção salva numa página não tem rota própria: o editor lê a seção, troca os ids
(`cloneWithNewIds`) e a insere no rascunho, que é gravado normalmente.

## Modelos de página (FR-010c)

Leitura com `site.pages: create`; gestão com `site.layout: edit`.

| Método | Rota | Corpo / resposta |
|---|---|---|
| GET | `/site/templates` | `{ items: [{ id, name, description, position, updatedAt }] }`, em ordem de `position` |
| GET | `/site/templates/:id` | `{ id, name, description, position, doc, theme, version }`; `doc` migrado e resolvido; `theme` publicado, como nas páginas |
| POST | `/site/templates` | `{ name, description?, doc }` → `201 { id, version }`. Também a partir de uma página: o editor envia o documento da página aberta ("Salvar como modelo"). Validação de rascunho e contraste; `409 limit_reached` acima de 100; `409 name_taken` com nome já usado (também no `PATCH`) |
| PATCH | `/site/templates/:id` | `{ name?, description?, position?, doc?, version }` → `{ version }` |
| DELETE | `/site/templates/:id?version=` | `204`. As páginas criadas a partir dele não mudam |

## Imagens (`site.pages`)

| Método | Rota | Ação | Corpo / resposta |
|---|---|---|---|
| POST | `/site/images` | edit | Corpo bruto (`application/octet-stream`), em stream para `data/tmp` com contador. Acima do limite dá `413 payload_too_large` e o parcial é removido. Validação e saneamento conforme research R11. Resposta `201 { id, sha256, src, mime, bytes, width, height, altDefault, duplicate }`, ou `200` com `duplicate: true` se o mesmo conteúdo já existe. |
| GET | `/site/images?q=&page=&pageSize=` | view | paginado: `{ items: [{ id, src, mime, bytes, width, height, altDefault, uploadedAt, uploadedBy, usageCount }], maxBytes }`. `maxBytes` é o limite efetivo de envio (`NEXHUB_IMAGE_MAX_BYTES`), que o painel usa na recusa antes do envio e na mensagem (FR-016, research R11) |
| GET | `/site/images/:id` | view | `{ ...item, usage: [{ kind: "page" \| "nav" \| "header" \| "footer" \| "section" \| "template", id?, title?, where: "draft" \| "live" \| "history" \| "saved" }], hidden: { pages, personalSections }, version }` ("onde é usada"). Usos em páginas que quem pede não pode ver e em seções pessoais de outras pessoas só entram nas contagens de `hidden` (data-model, "Permissões") |
| PATCH | `/site/images/:id` | edit | `{ altDefault, version }` → `{ version }` |
| DELETE | `/site/images/:id?version=` | delete | `204`; `409 image_in_use` com a lista de usos, filtrada como em `GET /site/images/:id` |

## Diretório (`directory.entries`)

| Método | Rota | Ação | Corpo / resposta |
|---|---|---|---|
| GET | `/directory/categories?kind=` | view | `{ items: [{ id, kind, name, position, itemCount, version }] }` |
| POST | `/directory/categories` | create | `{ kind, name }` → `201 { id, version }`; `409 name_taken` com nome já usado no mesmo tipo (também no `PATCH`) |
| PATCH | `/directory/categories/:id` | edit | `{ name, version }` |
| DELETE | `/directory/categories/:id?version=` | delete | `204`; `409 category_in_use` |
| GET | `/directory/departments?q=&categoryId=&active=&page=&pageSize=` | view | paginado; todos os campos, inclusive os ocultos no site |
| POST | `/directory/departments` | create | campos do data-model (sem `id`, `version` e datas) → `201 { id, version }` |
| GET | `/directory/departments/:id` | view | item + `version` |
| PATCH | `/directory/departments/:id` | edit | campos parciais + `version`; `active` ativa e desativa (FR-027) |
| DELETE | `/directory/departments/:id?version=` | delete | `204`; os filhos e os sistemas vinculados ficam sem vínculo (`SET NULL`), e a tela avisa antes |
| GET/POST/GET/PATCH/DELETE | `/directory/systems…` | idem | mesma forma, com os campos de sistema |
| PUT | `/directory/:collection/order` | edit | `:collection` ∈ `categories`, `departments`, `systems`. `{ scope: { kind? , categoryId? }, ids: number[] }` → `204`. Grava `position` numa transação. `409 order_mismatch` se `ids` não é o conjunto atual do escopo. Auditoria `directory.reorder`. |
| GET | `/directory/area-options` | view | `{ items: [{ id, name }] }`: áreas ativas, para o vínculo opcional |
| GET | `/directory/sample.csv?kind=departments\|systems` | view | planilha de exemplo com o cabeçalho e uma linha de exemplo (csv-diretorio.md, "Planilha de exemplo para download") |
| GET | `/directory/export.csv?kind=departments\|systems` | view | exportação completa (ativos e inativos), com proteção contra fórmulas; `X-Total-Rows`; auditada (`directory.export`) |
| POST | `/directory/import/preview?kind=` | view + serviço | Corpo bruto do arquivo (stream, até 2 MiB; o `Content-Type` não é exigido, valem os bytes) → `200 { totals: { rows, create, update, unchanged, rejected }, categoriesToCreate: [name], items: [{ line, action: "create" \| "update" \| "unchanged", key, changes?: [campo] }], rejected: [{ line, key?, reasons: [string] }], planHash }`. Não grava nada. Permissões: a rota declara `directory.entries: view`; depois de montar o plano, o serviço chama `ctx.authz.check(session, "directory.entries", "create")` se há criações (inclusive categorias novas) e `ctx.authz.check(…, "edit")` se há atualizações. O `authz.check` grava o `denied` com a ação certa (`directory.entries.create` ou `.edit`). Regra completa em csv-diretorio.md, item 10. |
| POST | `/directory/import/commit?kind=&planHash=` | view + serviço | Mesmo corpo, mesmas permissões da pré-visualização, conferidas de novo sobre o plano refeito. O servidor refaz o plano. Se o hash diverge, `409 plan_changed`. Senão, grava tudo numa transação: se algo falha, nada muda. Resposta `{ created, updated, rejected, categoriesCreated }`. Auditoria `directory.import`. |

## Visibilidade dos campos (`directory.settings`, somente Administrador)

| Método | Rota | Corpo / resposta |
|---|---|---|
| GET | `/directory/visibility` | `{ department: [{ field, label, visibility, version }], system: [...] }` |
| PUT | `/directory/visibility` | `{ items: [{ entity, field, visibility, version }] }` → mesma forma do GET. Atômico; `409 version_mismatch` se alguma linha mudou. Auditoria `directory.visibility.update` com as mudanças. |

## Mudanças em rotas da fase 001

- `/auth/me`, `/auth/logout` e `/auth/password`: **inalteradas** e sob as faixas de IP.
  `POST /auth/login` passa a exigir o token CSRF pré-sessão (`preSessionCsrf: true` no lugar de
  `csrfTokenExempt`), obtido na rota nova `GET /auth/csrf` (sob as faixas de IP); o resto do
  login não muda ("Token CSRF pré-sessão"). Todas ficam no padrão `sessionChannels: ["panel"]`, então
  sessões `site` recebem `401`.
  O login do painel continua criando sessões `channel = "panel"`.
- `GET /audit/export.csv` passa a usar o `csvField` do núcleo (`core/http/csv.ts`), sem mudança
  de comportamento. O `csvLine(AuditEventDto)` continua em `modules/audit`.
- `/public/site` continua `{ name }`. O menu e o layout ficam em `/public/chrome`.

## Cabeçalhos de segurança

Sem mudança na CSP global e **sem exceção por rota** (research R3): `style-src 'self'
'nonce-<por resposta>'`, sem `'unsafe-inline'`, no painel, no editor e no site. O dnd-kit
recebe o nonce pela opção nativa do `StyleInjector`; o canvas e a pré-visualização usam um único
`<style nonce>` com o CSS do mesmo gerador do servidor; o site público usa só folhas servidas por
`'self'` (`/site-css/*`), sem `style=""` nem `<style>`. Imagens (`/media/site/*`) e folhas
(`/site-css/*`) têm cabeçalhos próprios e o `secureHeaders` global não roda nesses caminhos
(seção "Arquivos públicos fora de `/api`").
