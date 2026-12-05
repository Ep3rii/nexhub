# Contrato da API HTTP — Fundação

Base: `/api/v1`. JSON UTF-8. Toda entrada é validada por esquemas do pacote `shared`
(Constituição III). Datas ISO-8601 UTC.

## Convenções

- **Origem pública**: `NEXHUB_PUBLIC_ORIGIN` (ex.: `https://nexhub.org.local`) é a origem que o
  navegador usa. Obrigatória em todos os modos (perguntada pelo instalador; em desenvolvimento
  `http://localhost:5173`). O painel só funciona pela origem configurada. Uma requisição é "segura" quando `NEXHUB_TRANSPORT=https`, ou quando
  `NEXHUB_TRANSPORT=proxy` e `NEXHUB_PUBLIC_ORIGIN` começa com `https://`.
- **Autenticação**: em requisição segura, cookie `__Host-nexhub_session` (HttpOnly, Secure,
  SameSite=Strict, Path=/). Caso contrário, `nexhub_session` (HttpOnly, SameSite=Strict, sem Secure).
- **CSRF**: toda requisição não-GET exige `X-CSRF-Token` **e** cabeçalho `Origin` igual a
  `NEXHUB_PUBLIC_ORIGIN` (ou, na ausência de `Origin`, `Sec-Fetch-Site: same-origin`). Nunca se
  compara com a URL interna vista pelo servidor. Não há rota isenta do token (emenda da fase
  002, R15a; antes o login era isento).
  - **Token da sessão**: nas rotas com sessão, o `X-CSRF-Token` é igual ao token da sessão
    (obtido em `GET /auth/me` ou na resposta do login).
  - **Token pré-sessão** (só nos logins, opção de rota `preSessionCsrf: true`): double-submit
    assinado, sem estado no servidor. `GET /auth/csrf` responde `200 { csrfToken }` e grava o
    cookie `__Host-nexhub_precsrf` (em requisição não segura, `nexhub_precsrf` sem `Secure`, como o
    cookie de sessão; HttpOnly, SameSite=Strict, Path=/, Max-Age 7200) com o valor
    `issuedAt.nonce` (segundos desde a época e 32 bytes aleatórios em base64url); cada `GET`
    gera um par novo. `csrfToken = base64url(HMAC-SHA256(NEXHUB_SESSION_SECRET, "precsrf:" +
    issuedAt + "." + nonce))`; nada é gravado no banco. O núcleo recalcula o HMAC a partir do
    cookie, compara em tempo constante e recusa `issuedAt` com mais de 7200 s ou no futuro (o
    prazo de 2 h é conferido no servidor, não só pelo Max-Age). A recusa acontece antes do
    handler: não conta tentativa de senha nem ocupa a fila do scrypt. No sucesso do login, o
    cookie pré-sessão é apagado e o token da sessão assume; nas recusas `401`/`429` ele fica, e o
    cliente busca um token novo antes de cada envio. O site público tem a rota equivalente
    `GET /public/auth/csrf`, sobre a mesma função (fase 002).
  - **Recusas** → `403` auditado: `auth.origin` (antes de ler a sessão, como `anônimo`, sem
    `reason`) e `auth.csrf` (com o usuário da sessão; como `anônimo` no token pré-sessão). **Toda**
    recusa de token CSRF, pré-sessão ou da sessão (cabeçalho ausente, cookie pré-sessão ausente,
    valor diferente ou par vencido), responde `403 forbidden` com `reason: "csrf"`.
- **Limite de corpo**: 1 MB em todas as rotas, exceto `PUT /backups/upload` (streaming, limite
  `NEXHUB_UPLOAD_MAX_BYTES`). Desde a fase 002, uma rota pode declarar `bodyLimitBytes` (limite
  próprio) ou `streamingBody` com limite próprio (module-contract.md).
- **Faixas de IP** (FR-010a): todo `/api/v1/*` exceto `/api/v1/public/*` e `/api/v1/health`
  responde `403 forbidden` para origens fora de `access.ipRanges`.
- **Permissão**: cada rota declara `resource` + `action`; o escopo (`own`/`all`, áreas) é
  aplicado no serviço. Recusa → `403` + evento de auditoria `outcome=denied` (um só por
  recusa): a guarda e a matriz gravam `<recurso>.<ação>` (ou `<módulo>.<método>` nas rotas só do
  Administrador); recusas por regra do serviço (escopo, delegação, perfil de sistema, conta de
  administrador) são gravadas pelo tratador central com a mesma ação, `itemId` e `{ motivo }`.
  Com troca de senha obrigatória pendente, as rotas não liberadas respondem
  `403 forbidden/must_change_password` e gravam `auth.must_change_password`.
- **Concorrência**: recursos editáveis retornam `version`; `PATCH`/`PUT` exigem `version`;
  divergência → `409 conflict`.
- **Paginação**: `?page=1&pageSize=25` (máx. 100) → `{ items, page, pageSize, total }`.
- **Erros**: `{ "error": { "code": <genérico>, "reason"?: <específico>, "message": "<pt-BR>",
  "fields"?: { "<campo>": "<mensagem>" }, "ref": "<id da requisição>" } }`. Sem stack trace.
  - `code` (enum fechado): `validation` (400) \| `unauthenticated` (401) \| `forbidden` (403) \|
    `not_found` (404) \| `conflict` (409) \| `payload_too_large` (413) \| `unprocessable` (422)
    \| `locked` (429) \| `maintenance` (503) \| `internal` (500).
  - `reason` (enum fechado, nesta fase): `version_mismatch`, `last_admin`, `role_in_use`,
    `area_in_use`, `self_lockout`, `busy`, `bad_backup_password`, `invalid_backup`,
    `newer_version`, `unverified_backup`, `password_policy`, `must_change_password`, `csrf`
    (acrescentado pela fase 002: toda recusa de token CSRF, convenção "CSRF"). A fase 002 soma
    os próprios `reason` em [../../002-site-builder/contracts/api.md](../../002-site-builder/contracts/api.md).
  - `ref` (FR-052): id aleatório gerado por requisição, enviado também no cabeçalho
    `X-Request-Id` e gravado em todo log da requisição. A interface mostra "Código de referência:
    `<ref>`".
- **Manutenção**: durante restauração toda rota responde `503 maintenance` (exceto health).

## Públicas

| Método | Rota | Resposta |
|---|---|---|
| GET | `/health` | `200 { status: "ok", db: "ok", disk: "ok"\|"low" }` ou `503` — sem versões/caminhos (FR-009) |
| GET | `/public/site` | `{ name }` (FR-060) |

## Autenticação (`auth`)

| Método | Rota | Corpo | Resposta / regras |
|---|---|---|---|
| GET | `/auth/csrf` | — | `200 { csrfToken }` + cookie `__Host-nexhub_precsrf` (convenção "CSRF", token pré-sessão). `{ public: true }`, sob as faixas de IP, sem auditoria. Fase 002. |
| POST | `/auth/login` | `{ username, password }` | `200 { user, csrfToken, mustChangePassword }` + cookie de sessão (`channel = "panel"`), e o cookie pré-sessão é apagado; `401 unauthenticated` genérico; `429 locked` com `retryAfterSeconds` (FR-013). Exige `Origin` same-origin **e** `X-CSRF-Token` pré-sessão obtido em `GET /auth/csrf` (rota `preSessionCsrf: true`); sem ele, com valor que não confere com o cookie ou com par de mais de 2 h → `403 forbidden/csrf`, auditado `auth.csrf` como `anônimo`, antes de conferir a senha. Auditoria `auth.login`: nas recusas, o nome vai só quando a conta existe (na grafia cadastrada); senão `anônimo` (o campo pode conter uma senha digitada no lugar errado). |
| POST | `/auth/logout` | — | `204`; invalida sessão (FR-014) |
| GET | `/auth/me` | — | `{ user: { id, username, displayName, role }, permissions: [{ resource, action, scope, areaIds }], csrfToken, mustChangePassword }` |
| POST | `/auth/password` | `{ currentPassword, newPassword }` | `204`; encerra as outras sessões (US2-3). Quando `mustChangePassword`, é a única rota (além de `me`/`logout`) liberada. |

## Usuários (`access.users`)

| Método | Rota | Ação | Notas |
|---|---|---|---|
| GET | `/users?q=&status=&roleId=` | view | paginado |
| GET | `/users/role-options` | view | `{ items: [{ id, name, isSystem }] }`: perfis para o formulário, sem exigir "ver perfis" |
| POST | `/users` | create | `{ username, displayName, email?, roleId, password }`; a conta nasce com `mustChangePassword` (quem criou conhece a senha) |
| GET | `/users/:id` | view | |
| PATCH | `/users/:id` | edit | `{ displayName?, email?, roleId?, status?, version }`; `409 conflict/last_admin` se violar FR-027 |
| DELETE | `/users/:id` | delete | idem FR-027 |
| POST | `/users/:id/reset-password` | edit | `200 { temporaryPassword }` exibida uma vez (FR-018); encerra as sessões da conta (menos a atual, se for a própria) |

Escalada de privilégio: só um administrador cria conta com o perfil Administrador, atribui ou
retira esse perfil, ou altera, exclui ou redefine a senha de uma conta de administrador (`403`).
Quem tem só a permissão da matriz administra as demais contas. Delegação (decisão do checkpoint
da US3): quem não é administrador só concede o que já tem. Em `PUT /roles/:id`, cada célula que
amplia o perfil precisa caber nas permissões de quem edita (alcance e áreas); reduzir ou manter é
sempre permitido; o próprio perfil não pode ser alterado. Em `/users`, só atribui perfis cujas
permissões estão todas cobertas pelas suas e não troca o próprio perfil (`403` com a mensagem). Desativar encerra as sessões na
hora (US3-5). Nomes de perfis e áreas são únicos sem diferenciar maiúsculas nem acentos de
caixa ("Comunicação" = "COMUNICAÇÃO").

## Perfis (`access.roles`)

| Método | Rota | Ação | Notas |
|---|---|---|---|
| GET | `/roles` | view | inclui `userCount` |
| POST | `/roles` | create | `{ name, description }` |
| GET | `/roles/:id` | view | `{ ..., permissions: [{ resource, action, scope, areaIds }], version }` |
| PUT | `/roles/:id` | edit | substitui nome/descrição/matriz atomicamente; `version` obrigatório; perfil de sistema → `403` |
| DELETE | `/roles/:id` | delete | `409 conflict/role_in_use` se houver usuários (US3-7) |
| GET | `/resources` | view (`access.roles`) | catálogo da matriz: `{ items: [{ id, label, actions, ownable, areaScoped }], areas: [{ id, name, active, version }] }` (as áreas vêm junto para quem edita perfis sem "ver áreas") |

## Áreas (`access.areas`)

`GET /areas`, `POST /areas { name }`, `PATCH /areas/:id { name?, active?, version }`,
`DELETE /areas/:id` (`409 conflict/area_in_use` se houver vínculos → usar `active=false`).

## Auditoria (`audit.events`)

| Método | Rota | Notas |
|---|---|---|
| GET | `/audit?from=&to=&userId=&action=&resource=&outcome=&page=&pageSize=` | paginado, mais recente primeiro; `from` inclusivo e `to` exclusivo, ISO 8601 com fuso |
| GET | `/audit/facets` | `{ actions, resources, users: [{ id, username }] }` existentes, para os filtros da tela |
| GET | `/audit/export.csv?<mesmos filtros>` | CSV UTF-8 com BOM, `;` como separador, máx. 100 mil linhas (`X-Total-Rows`; `X-Truncated: true` quando cortado); células que começam com `= + - @` recebem `'` (proteção contra fórmulas); a exportação é auditada (`audit.export`) |

Não há `POST/PATCH/DELETE` (FR-031). Todas exigem `audit.events: view` (delegável pela matriz; o
Administrador sempre). Retenção: job diário `audit.retention` apaga eventos com mais de 365 dias
(única rotina com o `DELETE` liberado) e registra `audit.retention` a cada execução, também com
0 removidos (`summary: { removidos, dias }`). O filtro exige `from` anterior a `to` comparando os
instantes (não o texto), então fusos diferentes funcionam.

## Site público (sem sessão)

| Método | Rota | Notas |
|---|---|---|
| GET | `/public/site` | `{ name }` — só o nome (FR-060) |
| GET | `/public/manifest.webmanifest` | manifest do PWA com o nome atual, ícones em `/icons/`, `start_url: "/#/"` |

## Configurações do sistema (`system.settings`, somente Administrador)

| Método | Rota | Corpo |
|---|---|---|
| GET | `/settings` | `{ site: { name }, security: {...}, ipRanges: [...], versions }` |
| PATCH | `/settings/site` | `{ name, version }` → `{ site: { name }, version }`; auditado (`system.settings.site`) |
| PATCH | `/settings/security` | parâmetros FR-016a + `version`; fora dos limites → `400` |
| PUT | `/settings/ip-ranges` | `{ ranges: [{ cidr, description }], version }`; `409 conflict/self_lockout` se excluir o IP atual (FR-010b) |

## Backup (`backup.runs`, somente Administrador)

| Método | Rota | Notas |
|---|---|---|
| GET | `/backups` | lista + `{ schedule, scheduleVersion, lastSuccessAt, alert, running }` (FR-046); linhas `failed` trazem só mensagem amigável com o id (FR-052) |
| POST | `/backups` | inicia backup manual → `202 { id }`; `409 conflict/busy` se outro em andamento |
| GET | `/backups/:id` | status |
| GET | `/backups/:id/download` | stream do arquivo `.nxbk` |
| DELETE | `/backups/:id` | `204`; `409 conflict/busy` enquanto um backup ou uma restauração estiver em andamento (mesma trava) |
| PUT | `/backups/schedule` | `{ enabled, time, retentionDays, version }` → `{ schedule, version }` |
| PUT | `/backups/password` | `{ currentPassword, newPassword }` — ambos obrigatórios; nova senha com no mínimo 12 caracteres; gera um novo par de chaves e recifra o cofre do keyring (FR-042b, backup-format.md); senha atual errada → `400 validation/bad_backup_password` + auditoria |
| PUT | `/backups/upload` | Corpo bruto `application/octet-stream` (o arquivo `.nxbk`), gravado em stream em `data/tmp/` com contador de bytes (acima de `NEXHUB_UPLOAD_MAX_BYTES` → `413`, arquivo parcial removido); valida magic e header e move para `data/backups/` com nome gerado pelo servidor (`kind=uploaded`) → `201 { id, signature }`. Sem multipart. |
| POST | `/backups/:id/restore` | `{ confirm: "RESTAURAR", backupPassword, acceptUnverified? }` (`acceptUnverified` obrigatório quando o backup não é verificado → senão `422 unprocessable/unverified_backup`, backup-format.md); header, senha, extração e verificação completas (blocos, manifesto, assinatura) feitas **antes** de responder, sem manutenção nem backup de segurança → `202`; senha errada → `400 validation/bad_backup_password` (+ auditoria); a 5ª senha errada em 15 min abre um bloqueio fixo de 15 min → `429 locked` com `retryAfterSeconds` (contador compartilhado com `PUT /backups/password`); arquivo inválido → `422 unprocessable/invalid_backup` (+ auditoria `error`); versão mais nova → `422 unprocessable/newer_version` |

## Cabeçalhos de segurança (FR-051) em todas as respostas

`Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self'
'nonce-<aleatório por resposta>'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action
'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`,
`Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(),
geolocation=()`, `Strict-Transport-Security` (só em HTTPS), `Cache-Control: no-store` em
`/api/*`.

O nonce de `style-src` é novo a cada resposta e é o único jeito de um `<style>` em linha ser
aceito (nunca `'unsafe-inline'`). O `index.html` (servido em `/` e `/index.html` com
`Cache-Control: no-store`) recebe o mesmo nonce no lugar do marcador `__NEXHUB_CSP_NONCE__` gravado
pelo build (`html.cspNonce` do Vite); o frontend o entrega à Radix (`get-nonce` e
`Select.Viewport nonce`), que injeta `<style>` ao abrir diálogos e listas.
