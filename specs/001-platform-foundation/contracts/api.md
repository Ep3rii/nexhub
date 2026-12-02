# Contrato da API HTTP — Fundação

Base: `/api/v1`. JSON UTF-8. Toda entrada é validada por esquemas do pacote `shared`
(Constituição III). Datas ISO-8601 UTC.

## Convenções

- **Autenticação**: cookie de sessão `__Host-mi_session` (HttpOnly, Secure quando HTTPS,
  SameSite=Strict, Path=/). Sem HTTPS: nome `mi_session` (sem prefixo `__Host-`).
- **CSRF**: toda requisição não-GET exige o cabeçalho `X-CSRF-Token` igual ao token da sessão
  (obtido em `GET /auth/me`) **e** `Origin`/`Sec-Fetch-Site` same-origin.
- **Faixas de IP** (FR-010a): todo `/api/v1/*` exceto `/api/v1/public/*` e `/api/v1/health`
  responde `403 forbidden` para origens fora de `access.ipRanges`.
- **Permissão**: cada rota declara `resource` + `action`; o escopo (`own`/`all`, áreas) é
  aplicado no serviço. Recusa → `403` + evento de auditoria `outcome=denied`.
- **Concorrência**: recursos editáveis retornam `version`; `PATCH`/`PUT` exigem `version`;
  divergência → `409 conflict`.
- **Paginação**: `?page=1&pageSize=25` (máx. 100) → `{ items, page, pageSize, total }`.
- **Erros**: `{ "error": { "code": "validation" | "unauthenticated" | "forbidden" | "not_found"
  | "conflict" | "locked" | "rate_limited" | "maintenance" | "internal", "message": "<pt-BR>",
  "fields"?: { "<campo>": "<mensagem>" } } }`. Sem stack trace.
- **Manutenção**: durante restauração toda rota responde `503 maintenance` (exceto health).

## Públicas

| Método | Rota | Resposta |
|---|---|---|
| GET | `/health` | `200 { status: "ok", db: "ok", disk: "ok"\|"low" }` ou `503` — sem versões/caminhos (FR-009) |
| GET | `/public/site` | `{ name }` (FR-060) |

## Autenticação (`auth`)

| Método | Rota | Corpo | Resposta / regras |
|---|---|---|---|
| POST | `/auth/login` | `{ username, password }` | `200 { user, csrfToken, mustChangePassword }` + cookie; `401 unauthenticated` genérico; `429 locked` com `retryAfterSeconds` (FR-013). Isento de CSRF por token, mas exige `Origin` same-origin. |
| POST | `/auth/logout` | — | `204`; invalida sessão (FR-014) |
| GET | `/auth/me` | — | `{ user: { id, username, displayName, role }, permissions: [{ resource, action, scope, areaIds }], csrfToken, mustChangePassword }` |
| POST | `/auth/password` | `{ currentPassword, newPassword }` | `204`; encerra as outras sessões (US2-3). Quando `mustChangePassword`, é a única rota (além de `me`/`logout`) liberada. |

## Usuários (`access.users`)

| Método | Rota | Ação | Notas |
|---|---|---|---|
| GET | `/users?q=&status=&roleId=` | view | paginado |
| POST | `/users` | create | `{ username, displayName, email?, roleId, password }` |
| GET | `/users/:id` | view | |
| PATCH | `/users/:id` | edit | `{ displayName?, email?, roleId?, status?, version }`; `409 last_admin` se violar FR-027 |
| DELETE | `/users/:id` | delete | idem FR-027 |
| POST | `/users/:id/reset-password` | edit | `200 { temporaryPassword }` exibida uma vez (FR-018) |

## Perfis (`access.roles`)

| Método | Rota | Ação | Notas |
|---|---|---|---|
| GET | `/roles` | view | inclui `userCount` |
| POST | `/roles` | create | `{ name, description }` |
| GET | `/roles/:id` | view | `{ ..., permissions: [{ resource, action, scope, areaIds }], version }` |
| PUT | `/roles/:id` | edit | substitui nome/descrição/matriz atomicamente; `version` obrigatório; perfil de sistema → `403` |
| DELETE | `/roles/:id` | delete | `409 role_in_use` se houver usuários (US3-7) |
| GET | `/resources` | view (`access.roles`) | catálogo do registro: `[{ id, label, actions, ownable, areaScoped }]` |

## Áreas (`access.areas`)

`GET /areas`, `POST /areas { name }`, `PATCH /areas/:id { name?, active?, version }`,
`DELETE /areas/:id` (`409 area_in_use` se houver vínculos → usar `active=false`).

## Auditoria (`audit.events`)

| Método | Rota | Notas |
|---|---|---|
| GET | `/audit?from=&to=&userId=&action=&resource=&outcome=` | paginado, mais recente primeiro |
| GET | `/audit/export.csv?<mesmos filtros>` | CSV UTF-8 com BOM, `;` como separador, máx. 100 mil linhas |

Não há `POST/PATCH/DELETE` (FR-031).

## Configurações do sistema (`system.settings`, somente Administrador)

| Método | Rota | Corpo |
|---|---|---|
| GET | `/settings` | `{ site: { name }, security: {...}, ipRanges: [...], versions }` |
| PATCH | `/settings/site` | `{ name, version }` |
| PATCH | `/settings/security` | parâmetros FR-016a + `version`; fora dos limites → `400` |
| PUT | `/settings/ip-ranges` | `{ ranges: [{ cidr, description }], version }`; `409 self_lockout` se excluir o IP atual (FR-010b) |

## Backup (`backup.runs`, somente Administrador)

| Método | Rota | Notas |
|---|---|---|
| GET | `/backups` | lista + `{ schedule, lastSuccessAt, alert }` (FR-046) |
| POST | `/backups` | inicia backup manual → `202 { id }`; `409 busy` se outro em andamento |
| GET | `/backups/:id` | status |
| GET | `/backups/:id/download` | stream do arquivo `.mibk` |
| DELETE | `/backups/:id` | |
| PUT | `/backups/schedule` | `{ enabled, time, retentionDays, version }` |
| PUT | `/backups/password` | `{ currentPassword?, newPassword }` (FR-042b) |
| POST | `/backups/upload` | `multipart` com arquivo `.mibk` (limite configurável, padrão 10 GB) → `201 { id }` após validar cabeçalho |
| POST | `/backups/:id/restore` | `{ confirm: "RESTAURAR", backupPassword }` → `202`; senha errada → `400 bad_backup_password` (+ auditoria); arquivo inválido/versão mais nova → `422` |

## Cabeçalhos de segurança (FR-051) em todas as respostas

`Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self';
script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action
'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`,
`Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(),
geolocation=()`, `Strict-Transport-Security` (só em HTTPS), `Cache-Control: no-store` em
`/api/*`.
