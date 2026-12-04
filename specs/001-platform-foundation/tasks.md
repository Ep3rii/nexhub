---

description: "Task list for 001-platform-foundation"
---

# Tasks: Fundação da Plataforma

**Input**: Design documents from `specs/001-platform-foundation/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: INCLUÍDOS. A spec exige verificação automatizada (SC-003, SC-008, SC-009) e a
Constituição V exige testes de serviço e de autorização por rota. Os testes de cada história
são escritos primeiro e devem falhar antes da implementação.

**Organization**: tarefas agrupadas por história de usuário (US1–US6 da spec).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivos diferentes, sem dependência pendente)
- **[Story]**: história atendida (US1…US6)
- Caminhos relativos à raiz do repositório; testes ficam ao lado do código (`*.test.ts`), com
  integração em `apps/server/test/` e E2E em `apps/server/test/e2e/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: monorepo, ferramentas e gates de qualidade

- [X] T001 Criar `package.json` raiz com npm workspaces (`apps/*`, `packages/*`), `engines.node >= 26`, scripts `dev`, `check`, `build` (gera `dist/`), `package` (gera o zip, T054), `test`, `test:e2e`, `test:a11y`, `bench:backup` (`node scripts/bench-backup.mjs`, T096); `.nvmrc` = 26; `.editorconfig`; `.gitignore` (`node_modules`, `dist`, `release`, `.data`, `.env*`); `.gitattributes` com `* text=auto eol=lf` e exceções `*.ps1`, `*.cmd`, `*.bat` → `eol=crlf`, `*.exe` → `binary`
- [X] T002 [P] Criar `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, ES2024, `moduleResolution: bundler`) e `tsconfig.json` de cada workspace em `apps/server/`, `apps/web/`, `packages/shared/`
- [X] T003 [P] Configurar Biome 2 em `biome.json` (formatação, lint, `noRestrictedImports` impedindo `apps/server/src/core/**` de importar `apps/server/src/modules/**` e `apps/web/src/public/**` de importar `apps/web/src/admin/**`)
- [X] T004 [P] Inicializar `packages/shared` (`package.json`, `src/index.ts`) com dependência Zod 4.x
- [X] T005 [P] Inicializar `apps/server` (`package.json` com Hono 4.x fixo, `@hono/node-server` 2.x, node-tar 8.x; Vitest) e `apps/server/vitest.config.ts`
- [X] T006 [P] Inicializar `apps/web` com Vite, React 19, Tailwind CSS 4, Radix UI, lucide-react em `apps/web/package.json`, `apps/web/vite.config.ts` (proxy `/api` → 8020, divisão de chunks), `apps/web/index.html`
- [X] T007 [P] Criar `scripts/check-native-deps.mjs`, que percorre a árvore de dependências de **produção** (`dependencies` dos workspaces, ou seja, o que entra no bundle de runtime) e falha se algum pacote tiver `binding.gyp`, arquivos `.node` ou `prebuild`/`node-gyp` nos scripts (Constituição II). Ferramentas de desenvolvimento (Biome, esbuild, Playwright) ficam fora da verificação, porque não vão para o pacote de release
- [X] T008 [P] Criar workflow de CI `.github/workflows/ci.yml` (Node 26: `npm ci`, `check-native-deps`, `npm run check`, `npm run build`, Playwright)
- [X] T009 Configurar o script `check` raiz (`tsc -b` + `biome check` + `vitest run`) e o script `dev` (`node scripts/dev.mjs`, criado em T055a) em `package.json`

**Checkpoint**: `npm ci && npm run check` passa com o repositório vazio

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: núcleo, banco, segurança HTTP, autorização, auditoria e as tabelas de usuários e
perfis que todas as histórias usam

**⚠️ CRITICAL**: nenhuma história começa antes desta fase terminar

### Contratos compartilhados

- [X] T010 [P] Definir tipos `Action`, `Scope`, `ResourceDefinition` e o esquema de permissão (`resource`, `action`, `scope`, `areaIds`) em `packages/shared/src/permissions.ts` conforme [contracts/module-contract.md](contracts/module-contract.md) e data-model.md `access_role_permissions.action`/`.scope`
- [X] T011 [P] Definir o esquema de erro `{ error: { code, reason?, message, fields?, ref } }` com os enums fechados de `code` e `reason` de [contracts/api.md](contracts/api.md) e a paginação `{ items, page, pageSize, total }` em `packages/shared/src/schemas/common.ts` ([contracts/api.md](contracts/api.md), Convenções)
- [X] T012 [P] Definir os esquemas Zod de `system_settings` (`site.name`, `security.params`, `access.ipRanges`, `backup.schedule`, `backup.keyring`, `jobs.lastRun`) com limites e padrões, recusando chaves desconhecidas, em `packages/shared/src/schemas/settings.ts`, citando data-model.md `system_settings.value` (chaves e faixas)
- [X] T012a [P] Definir os esquemas Zod de autenticação (login, troca de senha, resposta de `me`) em `packages/shared/src/schemas/auth.ts` e de backup (lista, schedule, password, restore com `confirm: "RESTAURAR"`; senha de backup nova com no mínimo 12 caracteres, regra fixa de FR-042a) em `packages/shared/src/schemas/backup.ts`, conforme [contracts/api.md](contracts/api.md)

### Núcleo do servidor

- [X] T013 Implementar a leitura e validação do `.env` (todas as variáveis de [contracts/config.md](contracts/config.md), incluindo `NEXHUB_PUBLIC_ORIGIN` obrigatória em todos os modos, e o indicador "requisição segura" de [contracts/api.md](contracts/api.md); falha no boot com motivo legível) em `apps/server/src/core/config/index.ts` + teste `config.test.ts`
- [X] T014 [P] Implementar o logger JSON com níveis, redação de chaves sensíveis (`password`, `token`, `cookie`, `secret`), arquivo diário em `NEXHUB_DATA_DIR/logs` com retenção de 30 dias, em `apps/server/src/core/log/index.ts` + teste de redação
- [X] T015 Implementar o `DbHandle` sobre `node:sqlite` (`get()` devolve a conexão atual; `close()` e `reopen()` para a restauração; WAL, `foreign_keys`, `busy_timeout`, `synchronous=NORMAL`, `defensive`) e o helper `transaction()` com `BEGIN IMMEDIATE` em `apps/server/src/core/db/connection.ts` + teste (após `reopen()`, `get()` devolve a nova conexão e a antiga recusa uso)
- [X] T016 Implementar o migrador por módulo (data-model.md `system_migrations.module`/`.version`, aplicação em ordem e idempotente) em `apps/server/src/core/db/migrator.ts` + teste
- [X] T017 [P] Implementar os utilitários de criptografia: scrypt (N=2^17, r=8, p=1, **`maxmem: 256 MiB`**, formato `scrypt$N$r$p$salt$hash` de data-model.md `access_users.password_hash`, rehash quando os parâmetros mudam), semáforo de **1 hash por vez** com fila de no máximo 20 (cheia → erro `locked`, research R5), `verifyDummy()` contra um hash fictício fixo (research R5), `timingSafeEqual`, tokens aleatórios base64url e SHA-256, em `apps/server/src/core/crypto/password.ts` e `apps/server/src/core/crypto/tokens.ts` + testes (hash com os parâmetros padrão não lança erro; duas chamadas simultâneas executam em série)
- [X] T018 [P] Embutir a lista das 10 mil senhas mais comuns e a função `isCommonPassword` em `apps/server/src/core/crypto/common-passwords.ts` (dados em `apps/server/src/core/crypto/common-passwords.txt`)
- [X] T018a Implementar a política de senha `validatePassword(senha, security.params)` (tamanho mínimo + `isCommonPassword`, erro `validation/password_policy`, FR-016) em `apps/server/src/core/crypto/password-policy.ts` + teste; usada pelo bootstrap (T048), pela troca de senha (T065) e pelo cadastro de usuários (T075)
- [X] T018b Implementar o keyring de backup conforme [contracts/backup-format.md](contracts/backup-format.md), Chaves: `generateKeyring(senha)` (senha ≥ 12 caracteres e fora da lista comum; par X25519 com `exportWrap` e `vault`), `openVault(keyring, senha)` e `unwrapExport(wrappedKey, senha)` (scrypt pelo semáforo do T017, parâmetros limitados a `N ≤ 2^17`, `r=8`, `p=1`; falha → `bad_backup_password`), `rotate(keyring, atual, nova)` (novo par atual, `vault` com todas as chaves recifrado com a nova), `deriveFileKeys` para cifrar (par efêmero → X25519 → HKDF-SHA256 `nxbk/v1` → `fileKey` + `checkKey`) e para decifrar, `keyCheck` (HMAC-SHA256 dos bytes exatos do preâmbulo + header) e a assinatura de procedência (chave Ed25519 derivada de `NEXHUB_BACKUP_SIGNING_SEED`; `sign`/`verify` sobre `"nxbk-sig/v1" ‖ SHA-256`), em `apps/server/src/core/crypto/backup-keyring.ts` + testes (ida e volta; senha errada; após `rotate`, arquivo antigo abre com a senha nova; com a senha antiga, o `exportWrap` antigo não decifra arquivos gerados após a troca; senha curta recusada)
- [X] T019 Definir o contrato `ServerModule`/`CoreContext`, as interfaces `CoreProviders` (`SessionResolver`, `PermissionProvider`, `AreaUsageProvider`, `AuditSink`) e o registro de módulos (ordem de boot, coleta de migrações, recursos, rotas com fixture de teste, jobs, `backup.paths` e `backup.onRestore`, e providers; é o **dono do registro de recursos**, consultado por T032a e T033; boot falha se `sessionResolver`, `permissionProvider` ou `auditSink` não forem fornecidos; todos chegam na própria Foundational: T063a, T032a, T029a) em `apps/server/src/core/modules/registry.ts` conforme [contracts/module-contract.md](contracts/module-contract.md)
- [X] T020 Implementar o app Hono base: middleware de id de requisição (`X-Request-Id`, propagado ao logger e ao `ref` dos erros), erros padronizados `code/reason/ref` em pt-BR sem stack trace, `bodyLimit` de 1 MB em todas as rotas exceto `PUT /api/v1/backups/upload`, `Cache-Control: no-store` em `/api/*`, `secureHeaders` com a CSP de [contracts/api.md](contracts/api.md) (FR-051), em `apps/server/src/core/http/app.ts` e `apps/server/src/core/http/errors.ts`
- [X] T021 Implementar trust proxy (só aceita `X-Forwarded-*` de `NEXHUB_TRUSTED_PROXIES`) e a resolução do IP de origem em `apps/server/src/core/http/client-ip.ts` + teste
- [X] T022 [P] Implementar o servidor HTTP/HTTPS (PFX ou PEM, falha no boot com certificado inválido) e o listener opcional de redirecionamento HTTP→HTTPS (FR-050), com HSTS enviado quando a requisição é segura (em `https`, ou em `proxy` com `NEXHUB_PUBLIC_ORIGIN` `https://`), em `apps/server/src/core/http/server.ts`
- [X] T023 [P] Implementar o fallback estático e de SPA (servir `dist/public`, `index.html` para `/`) em `apps/server/src/core/http/static.ts`
- [X] T024 [P] Implementar o modo manutenção (flag em memória; primeiro middleware da cadeia, antes de IP, sessão e auditoria; toda rota exceto `/api/v1/health` responde `503 maintenance`; o health responde `503` sem consultar o banco enquanto o `DbHandle` estiver fechado) em `apps/server/src/core/maintenance/index.ts`
- [X] T025 [P] Implementar o agendador interno (`setTimeout` recalculado por horário local, `lastRunDate` por job para não repetir no mesmo dia, lido e gravado por uma interface `JobStateStore` injetada pelo `main.ts`, que o persiste em data-model.md `system_settings.value` chave `jobs.lastRun`) em `apps/server/src/core/jobs/scheduler.ts` + teste com relógio falso (reinício no mesmo dia não repete o job)
- [X] T026 Implementar `main.ts` (config → log → **recuperação do journal `data/restore.journal`** antes de abrir o banco, só com operações de arquivo: `prepared` → devolve os caminhos de `data/.previous-<id>/` e grava `data/restore.failed`; `swapped` → só limpa, conforme [contracts/backup-format.md](contracts/backup-format.md) → db → migrações dos módulos → serviços → providers → rotas → servidor → jobs; desligamento gracioso em SIGINT/SIGTERM/Ctrl+C fechando o banco) em `apps/server/src/main.ts`; a recuperação fica em `apps/server/src/core/db/restore-journal.ts` + teste com os dois estados do journal, journal ilegível (tratado como `prepared`) e sobra de `restore.journal.tmp`

### Módulo `system`

- [X] T027 Criar a migração 1 de `system_settings` (data-model.md `system_settings.key`/`.value`/`.version`/`.updated_by`) e o repositório/serviço tipado de settings com controle otimista (`409 conflict`) em `apps/server/src/modules/system/` (`migrations/001.ts`, `repo.ts`, `service.ts`) + teste; data-model.md `system_settings.updated_by` fica nulo quando a gravação vem do instalador

### Módulo `audit` (gravação; a consulta fica na US5)

- [X] T028 Criar a migração de `audit_events` com índices e gatilhos que proíbem `UPDATE` e `DELETE` fora da rotina de retenção (data-model.md `audit_events.*`; data-model.md `audit_events.user_id` sem FK, para preservar o histórico após excluir o usuário) em `apps/server/src/modules/audit/migrations/001.ts`
- [X] T029 Implementar `audit.record()` (data-model.md `audit_events.username` = `anônimo` sem sessão, `audit_events.outcome`, `audit_events.summary` sem valores sensíveis) exposto como provider `auditSink` em `apps/server/src/modules/audit/service.ts` + teste que verifica que senhas nunca aparecem no `summary`
- [X] T029a Registrar o módulo `audit` (migrações, provider `auditSink`) em `apps/server/src/modules/audit/index.ts`; a US5 acrescenta rotas, recurso e retenção (T101)
- [X] T029b Registrar o módulo `system` (migrações, serviço de settings, `JobStateStore` de `jobs.lastRun` para o agendador T025) em `apps/server/src/modules/system/index.ts`; as histórias acrescentam rotas (T044, T069a, T105, T106)

### Módulo `auth` (sessão e CSRF; login, bloqueio e telas ficam na US2)

- [X] T058 [P] Testes de CSRF (POST sem token, com token errado, com `Origin` diferente de `NEXHUB_PUBLIC_ORIGIN` ou com `Sec-Fetch-Site: cross-site` → `403`; em `proxy` com `NEXHUB_PUBLIC_ORIGIN=https://...` a requisição interna em HTTP com `Origin` igual à origem pública é aceita; usa as rotas de teste de T034) em `apps/server/test/csrf.test.ts`
- [X] T060 Criar as migrações de `auth_sessions` e `auth_login_attempts` (data-model.md `auth_sessions.id_hash` como SHA-256 do token, `auth_sessions.user_id` sem FK, `auth_sessions.csrf_token`, `auth_sessions.expires_at`, `auth_sessions.user_agent` truncado; `auth_login_attempts.key` com prefixos `u:`/`ip:`; `auth_lockouts.key`/`auth_lockouts.locked_until`) em `apps/server/src/modules/auth/migrations/001.ts`
- [X] T061 Implementar o serviço de sessão (criar, validar com `security.params.idleMinutes`/`maxSessionHours`, data-model.md `auth_sessions.last_seen_at` atualizado no máximo 1×/min, invalidar por usuário/todas) e o `SessionResolver` do `CoreProviders` (recusa e apaga a sessão se `ctx.services.access` indicar usuário inexistente ou desativado) em `apps/server/src/modules/auth/sessions.ts`
- [X] T063 Implementar o middleware de sessão e CSRF usando `ctx.providers.sessionResolver` (cookie `__Host-nexhub_session` com `Secure` quando a requisição é segura, senão `nexhub_session`; `X-CSRF-Token` + `Origin` comparado com `NEXHUB_PUBLIC_ORIGIN`, ou `Sec-Fetch-Site: same-origin` na ausência de `Origin`, conforme [contracts/api.md](contracts/api.md), FR-015; com data-model.md `access_users.must_change_password` = 1 só libera `GET /auth/me`, `POST /auth/password` e `POST /auth/logout`, e as demais rotas respondem `403 forbidden/must_change_password`, FR-018) em `apps/server/src/core/http/session-middleware.ts`
- [X] T063a Registrar o módulo `auth` (migrações, provider `sessionResolver`, job de limpeza de sessões expiradas e de usuários removidos, gancho `onRestore` vazio até T091) em `apps/server/src/modules/auth/index.ts`

### Módulo `access` (esquema e autorização)

- [X] T030 Criar as migrações de `access_areas`, `access_roles`, `access_role_permissions`, `access_role_permission_areas` e `access_users` com as restrições de data-model.md (`access_users.username` único NOCASE com o padrão de caracteres, `access_users.status`, `access_users.role_id` RESTRICT, `access_roles.name` único NOCASE, `access_roles.is_system`, `access_roles.seed_key`, `access_areas.name` único NOCASE, `access_areas.version`, `access_role_permissions.scope`, `access_role_permissions.all_areas`, `access_role_permission_areas.area_id` ON DELETE RESTRICT, FK de `access_role_permission_areas` para `access_role_permissions` ON DELETE CASCADE, tabela `access_known_resources`) em `apps/server/src/modules/access/migrations/001.ts`
- [X] T031 Criar o seed dos perfis `Administrador` (is_system=1), `Editor` e `Autor` com data-model.md `access_roles.seed_key` (`editor`, `author`; Administrador sem `seed_key`) e sem permissões nesta fase; os alcances vêm dos `defaultGrants` de cada recurso (FR-024/029, T032a) em `apps/server/src/modules/access/migrations/002-seed.ts`
- [X] T032 Implementar os repositórios de usuários e perfis (leitura de permissões com `all_areas` e áreas; consultas parametrizadas) em `apps/server/src/modules/access/repo.ts`
- [X] T032a Implementar os providers e o registro inicial do módulo `access` em `apps/server/src/modules/access/providers.ts` e `apps/server/src/modules/access/index.ts` (migrações, recursos, providers; as rotas entram na US3): `PermissionProvider.grantsFor(userId)` e a sincronização de recursos no boot (recurso ausente de data-model.md `access_known_resources.resource` é inserido e seus `defaultGrants` aplicados uma única vez aos perfis com `seed_key` `editor`/`author`; recurso já conhecido nunca é alterado) + teste (aplica uma vez; permissão removida pelo admin não volta no boot seguinte; perfis personalizados ficam com `none`)
- [X] T032b Implementar o serviço mínimo de usuários exposto em `ctx.services.access`, usado pela sessão, pelo login e pela recuperação: `createUser` (validação com T018a, hash com T017, data-model.md `access_users.must_change_password`), `getAuthUser(id)` (só ativos, com perfil e `mustChangePassword`), `findForLogin(username)`, `setPassword(id, hash, { mustChange })` (grava data-model.md `access_users.password_hash`), `resetTemporaryPassword(id)` e `recordLogin(id)` (data-model.md `access_users.last_login_at`), em `apps/server/src/modules/access/users.service.ts` + teste; a US3 (T075) amplia este serviço
- [X] T033 Implementar o motor de autorização sobre o registro de recursos de T019, com dados vindos de `ctx.providers.permissionProvider` (o núcleo não importa `access`): `require(resource, action)` (middleware, recusa `403` + auditoria `denied`), `filter(user, resource, action)` → `{ all } | { ownerId?, areaIds? }` (`all_areas=0` sem áreas = nenhum item), `adminOnly`, Administrador com tudo, recurso novo = `none` salvo `defaultGrants` (FR-023/023a/024/025/028), em `apps/server/src/core/authz/index.ts` + testes unitários cobrindo Nenhum/Próprios/Todos × áreas com o recurso `test.documents`
- [X] T034 Criar o recurso de teste `test.documents` (ownable + areaScoped) com rotas só de teste (listar, criar, editar, excluir, mais uma rota `public` de teste) e suas fixtures, registradas apenas no app de teste, e os helpers de teste (app em memória com SQLite temporário, fábrica de usuários e perfis, sessão autenticada criada direto pelo serviço de sessão T061, sem depender da rota de login da US2) em `apps/server/test/helpers/`
- [X] T035 Implementar o teste de varredura de autorização: percorre todas as rotas registradas e falha se alguma não declarar `resource/action`, `adminOnly` ou `public`, ou não tiver fixture; para cada rota protegida exige anônimo → `401`, usuário sem a permissão → `403` e usuário com a permissão → status de sucesso esperado, além de usuário com troca de senha obrigatória → `403 must_change_password` (SC-003, FR-018, [contracts/module-contract.md](contracts/module-contract.md)), em `apps/server/test/authz-sweep.test.ts`; cada história acrescenta as fixtures das suas rotas

### Base do frontend

- [X] T036 [P] Implementar o roteador por hash mínimo (`hashchange`, rota curinga, 404) em `apps/web/src/router/index.ts` + teste
- [X] T037 [P] Implementar `apps/web/src/main.tsx`: `#/` carrega `public/`, e `#/admin*` usa `import('./admin')` dinâmico (chunk separado)
- [X] T038 [P] Criar os componentes acessíveis base (Button, TextField, PasswordField, Select, Checkbox, Dialog, Table com paginação, Alert, Toast, FormErrors) sobre Radix + Tailwind em `apps/web/src/ui/`
- [X] T039 [P] Implementar o cliente HTTP tipado (esquemas do `shared`, cabeçalho `X-CSRF-Token` automático, tratamento de `401`/`403`/`409`/`503`, mensagens em pt-BR) em `apps/web/src/admin/api/client.ts`

**Checkpoint**: o servidor sobe com `.env` de desenvolvimento (módulos `system`, `audit`, `auth` e `access` registrados com seus providers), aplica migrações, responde com os cabeçalhos de segurança, recusa requisições sem sessão com `401` e sem CSRF com `403`, e os testes do núcleo e a varredura T035 passam

---

## Phase 3: User Story 1 - Instalar e colocar no ar (Priority: P1) 🎯 MVP

**Goal**: `node setup.mjs` instala em Windows e Linux, cria o admin e a senha de backup,
registra o serviço e o site provisório responde

**Independent Test**: quickstart cenários 1–5 (instalação limpa em VMs Windows e Linux,
reinício, idempotência, HTTPS)

### Tests for User Story 1 ⚠️

- [X] T040 [P] [US1] Teste de integração do `install --non-interactive` num diretório temporário: gera `.env` válido, aplica migrações, cria o admin com a política de senha, gera o keyring de backup (a chave privada abre com a senha informada e não com outra; senha de backup com menos de 12 caracteres é recusada), grava `NEXHUB_PUBLIC_ORIGIN` informada, copia o certificado para `data/tls/`, não imprime segredos (FR-002/003) em `apps/server/test/setup-install.test.ts`
- [X] T041 [P] [US1] Teste de idempotência: uma segunda execução não altera `.env`, segredos, dados nem o admin (FR-005) em `apps/server/test/setup-idempotent.test.ts`
- [X] T042 [P] [US1] Teste de boot HTTPS com PFX/PEM de teste, recusa de certificado inválido e redirecionamento HTTP→HTTPS em `apps/server/test/https.test.ts`
- [X] T043 [P] [US1] Teste de `GET /api/v1/health` (sem dados internos, `disk: low` simulado) em `apps/server/src/modules/system/health.test.ts`

### Implementation for User Story 1

- [X] T044 [US1] Implementar a rota `GET /api/v1/health` (db, espaço em disco; `503` sem tocar no banco durante a troca da restauração; FR-009) em `apps/server/src/modules/system/routes.ts`
- [X] T045 [US1] Implementar a estrutura do `setup.mjs` (JS puro, roteamento de subcomandos, mensagens pt-BR, códigos de saída 0/1/2) conforme [contracts/cli.md](contracts/cli.md) em `setup.mjs` e `scripts/setup/cli.mjs`
- [X] T046 [US1] Implementar o assistente interativo e o modo `--non-interactive` (senhas só por `NEXHUB_SETUP_ADMIN_PASSWORD`/`NEXHUB_SETUP_BACKUP_PASSWORD`), criação da conta de serviço antes de gravar qualquer arquivo ([contracts/cli.md](contracts/cli.md), passo 4), geração de `NEXHUB_BACKUP_SIGNING_SEED`, pergunta da origem pública (`--public-origin`, sugestão `<esquema>://<nome do host>:<porta>`), senha de backup com no mínimo 12 caracteres, verificação da versão do Node (≥ 26) e da porta livre, em `scripts/setup/install.mjs`
- [X] T047 [US1] Implementar a geração do `.env` e a cópia do certificado para `NEXHUB_DATA_DIR/tls/` (opção `--update-tls` para renovar), ambos com permissões restritas (`chmod 600` e dono = usuário do serviço no Linux; `icacls` no Windows para LocalService e Administradores), em `scripts/setup/env-file.mjs` e `scripts/setup/tls.mjs`
- [X] T048 [US1] Implementar o bootstrap de dados chamando o servidor empacotado em modo `--bootstrap` (migrações; admin via `createUser` T032b; `site.name`; keyring via `generateKeyring` T018b gravado em data-model.md `system_settings.value` chave `backup.keyring`) em `apps/server/src/bootstrap.ts`
- [X] T049 [P] [US1] Criar o template WinSW `deploy/windows/nexhub.xml.tpl` (LocalService, `onfailure restart 10 sec`, `stoptimeout 15 sec`, logs em `data/logs`) e incluir `WinSW-x64.exe`, `WinSW-arm64.exe` e `LICENSE-WinSW` (v2.14.x; confirmar se são autocontidos, senão usar `WinSW.NET462.exe`, conforme research R7)
- [X] T050 [P] [US1] Criar o template systemd `deploy/linux/nexhub.service.tpl` (usuário dedicado, `Restart=on-failure`, `ProtectSystem=strict`, `ReadWritePaths`, `NoNewPrivileges`, `PrivateTmp`)
- [X] T051 [US1] Implementar `service install|uninstall|start|stop|status` (Windows via WinSW; Linux via `systemctl` com a conta já criada pelo `install`, conferindo `chown -R` de `data/`; detecção de privilégio com código 2 e o comando exato; `uninstall` preserva `data/`, FR-004/008) em `scripts/setup/service.mjs`
- [X] T052 [P] [US1] Implementar `doctor` (Node, porta, certificado com validade, leitura pela conta do serviço e nome compatível com o host de `NEXHUB_PUBLIC_ORIGIN`, dono e permissões de tudo em `data/`, disco, serviço; [contracts/cli.md](contracts/cli.md)) em `scripts/setup/doctor.mjs`
- [X] T053 [P] [US1] Criar `deploy/docker/Dockerfile` (Node 26 slim, usuário não-root, volume `/data`, healthcheck em `/api/v1/health`) e `deploy/docker/compose.yaml`
- [X] T054 [US1] Criar `scripts/package.mjs`: build do web → build do servidor num único `dist/server.mjs` com **esbuild** (devDependency; `platform=node`, `format=esm`, `target=node26`) → zip `release/nexhub-<versão>.zip` com `dist/`, `setup.mjs`, `scripts/setup/`, `deploy/`, `LICENSES/`; falha se algum template de `deploy/linux/` ou arquivo `.mjs`/`.sh` do pacote contiver CRLF
- [X] T055 [US1] Exibir no fim do `install` a URL do site e do `#/admin` e o aviso permanente quando `NEXHUB_TRANSPORT=http`, em `scripts/setup/install.mjs`
- [X] T055a [US1] Criar `scripts/dev.mjs`: na primeira execução gera `.env.development` (`NEXHUB_TRANSPORT=http`, `NEXHUB_DATA_DIR=./.data`, `NEXHUB_PUBLIC_ORIGIN=http://localhost:5173`, segredo aleatório) e roda o bootstrap (T048) criando `admin` com senha impressa uma única vez; depois sobe o servidor com `node --watch` e o Vite em paralelo (quickstart, Desenvolvimento)

**Checkpoint**: o zip instala e roda em VMs Windows e Linux limpas (quickstart 1–5)

---

## Phase 4: User Story 2 - Entrar e sair do painel com segurança (Priority: P1)

**Goal**: login, logout, troca de senha, bloqueio e faixas de IP sobre a sessão e o CSRF da Foundational

**Independent Test**: quickstart cenários 6, 7 e 8

### Tests for User Story 2 ⚠️

- [X] T056 [P] [US2] Testes de integração de `/auth/login` (sucesso; falha genérica; bloqueio na 6ª tentativa por conta (sem bloqueio por IP, decisão de 2026-12-04) com `429` e `retryAfterSeconds`; bloqueio fixo de 15 min contados da 5ª falha: tentativas durante o bloqueio, inclusive com a senha certa, são recusadas sem verificar a senha e não prolongam o bloqueio; após o prazo o login volta a funcionar; usuário inexistente e desativado passam pelo hash fictício; durante o bloqueio nenhum hash é calculado; com a fila do semáforo cheia → `429`; usuário desativado; `Origin` estrangeiro; o cookie emitido é `__Host-nexhub_session` com `Secure` em `https` e em `proxy` com `NEXHUB_PUBLIC_ORIGIN=https://...`, e `nexhub_session` sem `Secure` em `http`) em `apps/server/src/modules/auth/login.test.ts`
- [X] T057 [P] [US2] Testes de sessão: expiração por inatividade e duração máxima com relógio falso; logout invalida no servidor; troca de senha encerra as outras sessões; `mustChangePassword` libera só `me`/`password`/`logout` em `apps/server/src/modules/auth/session.test.ts`
- [X] T059 [P] [US2] Testes de faixas de IP: fora da faixa → `403` nas rotas protegidas e `200` na rota `public` de teste (T034); atrás de proxy usa só `X-Forwarded-For` confiável e ignora o cabeçalho vindo de fora de `NEXHUB_TRUSTED_PROXIES`, em `apps/server/test/ip-ranges.test.ts`

### Implementation for User Story 2

- [X] T062 [US2] Implementar o controle de tentativas e bloqueio (`maxAttempts`, `lockWindowMinutes`, chave só por conta, sem bloqueio por IP (decisão de 2026-12-04); na falha que atinge o limite grava data-model.md `auth_lockouts.locked_until` fixo; durante o bloqueio recusa sem calcular hash nem gravar nova tentativa — a chave `u:` vale também para nomes inexistentes, então a resposta não revela se a conta existe, FR-013) em `apps/server/src/modules/auth/attempts.ts`
- [X] T064 [US2] Implementar o middleware de faixas de IP sobre `/api/v1/*` (exceto `public/*` e `health`), lendo `access.ipRanges`, com recusa auditada (FR-010a), em `apps/server/src/core/http/ip-allowlist.ts` + parser de CIDR IPv4/IPv6 `apps/server/src/core/http/cidr.ts` com testes
- [X] T065 [US2] Implementar as rotas `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/password` com a política de senha (T018a, FR-016/017) e auditoria de cada evento em `apps/server/src/modules/auth/routes.ts`
- [X] T066 [US2] Acrescentar ao módulo `auth` (T063a) as rotas, as fixtures da varredura T035 e os jobs de limpeza de tentativas com mais de 24 h e bloqueios vencidos em `apps/server/src/modules/auth/index.ts`
- [X] T067 [P] [US2] Criar a tela de login do painel (mensagem genérica, contagem do bloqueio, foco e leitores de tela) em `apps/web/src/admin/shell/LoginPage.tsx`
- [X] T068 [P] [US2] Criar a tela de troca de senha (obrigatória quando `mustChangePassword` e voluntária pelo menu do usuário) com indicador da política em `apps/web/src/admin/shell/ChangePasswordPage.tsx`
- [X] T069 [US2] Criar o shell do painel (provider de sessão via `/auth/me`, layout, menu filtrado por permissão FR-026, logout, aviso de conexão sem criptografia, redirecionamento ao login em `401`) em `apps/web/src/admin/shell/AdminApp.tsx` e `apps/web/src/admin/index.tsx`

- [X] T069a [US2] Implementar `GET /settings`, `PATCH /settings/security` (limites FR-016a, auditado) e `PUT /settings/ip-ranges` (`409 self_lockout`, FR-010b), todos `adminOnly`, em `apps/server/src/modules/system/settings.routes.ts` + testes em `apps/server/src/modules/system/settings.test.ts`
- [X] T069b [P] [US2] Criar a tela de configurações do sistema com as abas "Segurança" (parâmetros com limites) e "Acesso ao painel" (editor de faixas de IP com aviso de auto-bloqueio) em `apps/web/src/admin/modules/settings/`
- [X] T069c [US2] Implementar os comandos de recuperação local `reset-ip-ranges` e `reset-admin-password` (auditados, FR-010b/FR-018), recusados enquanto existir `data/restore.journal`, executados como a conta do serviço (no Linux, `process.setgid`/`setuid` para `nexhub` antes de abrir `data/` quando rodados como root, [contracts/cli.md](contracts/cli.md)) executados pelo servidor empacotado (`node dist/server.mjs --recover <comando>`, reaproveitando política de senha, hash e auditoria dos módulos) com `scripts/setup/recovery.mjs` só como invólucro, em `apps/server/src/recover.ts` + teste em `apps/server/test/setup-recovery.test.ts`

**Checkpoint**: o admin criado na US1 entra, troca a senha e sai; bloqueio, CSRF, faixas de IP e parâmetros de segurança verificados

---

## Phase 5: User Story 3 - Gerenciar usuários e perfis com permissões (Priority: P2)

**Goal**: CRUD de usuários, perfis com matriz (alcance × áreas), áreas e as regras do último admin

**Independent Test**: quickstart cenários 9 e 10

### Tests for User Story 3 ⚠️

- [X] T070 [P] [US3] Testes de integração de `/users` (CRUD, `409 last_admin` ao desativar, excluir ou rebaixar o último admin FR-027, desativação encerra sessões, `reset-password` gera senha temporária e marca `must_change_password`, `version` divergente → `409`) em `apps/server/src/modules/access/users.test.ts`
- [X] T071 [P] [US3] Testes de `/roles` e `/resources` (perfil de sistema imutável → `403`; `409 role_in_use`; `PUT` atômico da matriz, inclusive substituindo permissões que tinham áreas; excluir perfil com permissões restritas a áreas; `own` recusado em recurso não ownable; `create` só `none`/`all`; mudança vale na próxima requisição) em `apps/server/src/modules/access/roles.test.ts`
- [X] T072 [P] [US3] Testes de `/areas` (nome único NOCASE; `version` divergente → `409`; `409 conflict/area_in_use` quando há itens vinculados, via `AreaUsageProvider`, ou quando alguma permissão referencia a área; área desativada fora da seleção; desativar ou tentar excluir uma área nunca amplia o alcance de uma permissão restrita a ela) e dos cenários US3-8 com `test.documents` em `apps/server/src/modules/access/areas.test.ts`
- [X] T073 [P] [US3] Registrar as fixtures de todas as rotas de `access` para a varredura T035 e confirmar que ela cobre cada rota nos três casos, em `apps/server/src/modules/access/routes.fixtures.ts`

### Implementation for User Story 3

- [X] T074 [P] [US3] Definir os esquemas Zod de usuário (data-model.md `access_users.username` 3–40 `[a-z0-9._-]`, `access_users.display_name` 1–120, `access_users.email` opcional), perfil (`access_roles.name` 1–60, `access_roles.description` ≤ 300), matriz e área (`access_areas.name` 1–80) em `packages/shared/src/schemas/access.ts`
- [X] T075 [US3] Ampliar o serviço de usuários de T032b (criar com política de senha; editar com `version` de data-model.md `access_users.version`; marcar data-model.md `access_users.must_change_password` na redefinição pelo admin e limpar na troca de senha; transições de data-model.md `access_users.status`; invariante do último admin na mesma transação; redefinição de senha temporária, FR-018/020/021/027) em `apps/server/src/modules/access/users.service.ts`
- [X] T076 [US3] Implementar o serviço de perfis e matriz (validação de data-model.md `access_role_permissions.resource` contra o registro de recursos, recusando ids desconhecidos; data-model.md `access_role_permissions.scope` com `own` só em `ownable`; data-model.md `access_role_permissions.all_areas` como opção explícita "todas as áreas" e data-model.md `access_role_permission_areas.area_id` só em recursos `areaScoped`, com `all_areas=0` sem linhas = nenhuma área; data-model.md `access_roles.version` otimista; exclusão restrita) em `apps/server/src/modules/access/roles.service.ts`
- [X] T077 [US3] Implementar o serviço de áreas (data-model.md `access_areas.active`; data-model.md `access_areas.version` otimista com `409 conflict/version_mismatch`; exclusão recusada com `409 conflict/area_in_use` quando a soma de `ctx.providers.areaUsage[].countItemsInArea` > 0 ou a área é referenciada por permissão, sugerindo desativar, FR-023a/023b) em `apps/server/src/modules/access/areas.service.ts`
- [X] T078 [US3] Implementar as rotas `/users`, `/roles`, `/resources`, `/areas` com `require()` e auditoria com resumo das alterações em `apps/server/src/modules/access/routes.ts`; acrescentar as rotas ao módulo registrado em `apps/server/src/modules/access/index.ts` (T032a)
- [X] T079 [P] [US3] Criar as telas de usuários (lista com busca e filtros, formulário, desativar/reativar, redefinir senha com a senha temporária exibida uma vez) em `apps/web/src/admin/modules/users/`
- [X] T080 [P] [US3] Criar as telas de perfis com o editor de matriz (linhas = recursos, colunas = ações, seletor Nenhum/Próprios/Todos, seletor de áreas por célula, aviso de conflito `409`) em `apps/web/src/admin/modules/roles/`
- [X] T081 [P] [US3] Criar as telas de áreas (lista, criar, renomear, desativar) em `apps/web/src/admin/modules/areas/`
- [X] T082 [US3] Registrar os módulos de admin `users`, `roles` e `areas` (menu + rotas lazy) em `apps/web/src/admin/modules/index.ts`

**Checkpoint**: perfil com "ver usuários" lista mas não altera; alcance e áreas verificados com `test.documents`

---

## Phase 6: User Story 4 - Backup e restauração pelo painel (Priority: P2)

**Goal**: backup cifrado `.nxbk` agendado e manual, retenção, download, upload e restauração segura

**Independent Test**: quickstart cenários 11, 12 e 13

### Tests for User Story 4 ⚠️

- [X] T083 [P] [US4] Testes do `stream-aead`: ida e volta; adulteração de header, de chunk ou de tag; truncamento (remoção do último chunk); reordenação; chave errada → falha de autenticação, em `apps/server/src/core/crypto/stream-aead.test.ts`
- [X] T084 [P] [US4] Testes do formato `.nxbk` (magic, versão, header como AAD; senha errada → `bad_backup_password`; header adulterado com senha certa → `keyCheck` divergente → `invalid_backup`; `keyId` de outra instalação usa a chave privada do próprio header, com parâmetros de scrypt fora do limite recusados; `header length` acima de 64 KiB recusado; `paths` fora dos `backup.paths` declarados recusado; `schemaVersions` mais nova → `newer_version`; tar com `..`/link/absoluto recusado; manifesto com SHA-256 divergente; `kind` derivado do nome do arquivo, ignorando o header; assinatura válida desta instalação → `valid`; assinatura ausente, inválida, de outra chave ou arquivo forjado com uma `publicKey` antiga → `unverified`) em `apps/server/src/modules/backup/format.test.ts`
- [X] T085 [P] [US4] Testes de integração: backup manual → excluir usuário → restaurar → usuário volta, sessões invalidadas, backup `safety` criado; `409 busy` com dois simultâneos; retenção só de `scheduled`; não-admin recebe `403` em todas as rotas; restauração de backup com `schemaVersions` menores que as atuais (fixture com migração extra simulada) aplica as migrações e o site volta funcional; alerta FR-046 com relógio falso (último backup automático falho → alerta; nenhum backup bem-sucedido há mais de 2 dias → alerta; backup recente → sem alerta); eventos de auditoria posteriores ao backup preservados após a restauração; `jobs.lastRun` preservado; o backup `safety` não gera `409 busy` (trava reentrante); queda simulada após cada passo do journal → o boot seguinte conclui ou desfaz e banco e arquivos ficam do mesmo momento; após trocar a senha de backup, um backup antigo desta instalação restaura com a senha nova; restaurar (inclusive backup de outra instalação) mantém o `backup.keyring` atual; eventos de auditoria não são duplicados; `EBUSY` simulado na troca desfaz tudo e mantém o estado atual; senha de backup nova com menos de 12 caracteres → `400`; restauração com senha errada responde `400` sem entrar em manutenção nem gerar backup `safety`, e a 6ª senha errada em 15 min → `429`; backup interrompido (processo encerrado no meio) não aparece na lista, a linha `running` vira `failed` no boot e o próximo backup não recebe `409 busy`; o alerta FR-046 de falha sobrevive a reinício e a restauração; restaurar backup `unverified` sem `acceptUnverified` → `422 unverified_backup` sem alterar nada, e com `acceptUnverified` funciona (FR-043a), em `apps/server/src/modules/backup/backup.test.ts`
- [X] T086 [P] [US4] Teste de que o site responde durante o backup (requisições a `/` durante a geração), em `apps/server/src/modules/backup/availability.test.ts`

### Implementation for User Story 4

- [X] T087 [US4] Implementar `stream-aead` (STREAM com AES-256-GCM sob o `fileKey` de T018b, chunks de 1 MiB, nonce = prefixo 7 B ‖ contador u32 ‖ flag de último, header como AAD) como Transform streams em `apps/server/src/core/crypto/stream-aead.ts`, conforme [contracts/backup-format.md](contracts/backup-format.md)
- [X] T088 [US4] Criar a migração de `backup_runs` (data-model.md `backup_runs.kind`, `backup_runs.status` com índice parcial único para `running`, `backup_runs.schema_versions`, `backup_runs.sha256`) em `apps/server/src/modules/backup/migrations/001.ts`
- [X] T089 [US4] Implementar o escritor e leitor do formato `.nxbk` conforme [contracts/backup-format.md](contracts/backup-format.md) (header JSON com `keyId`, `wrappedPrivateKey`, `ephemeralPublicKey`, `hkdfSalt`, `noncePrefix`, `keyCheck`, `paths`; chaves via T018b; trecho final de assinatura Ed25519 calculado em stream; validações 1–6; tar via node-tar 8, **verificando primeiro o tipo de stream de `create()`/`extract()`** e isolando o adaptador, research R6; gzip; filtro que recusa links e limita tamanho) em `apps/server/src/modules/backup/format.ts`
- [X] T090 [US4] Implementar o runner de backup (data-model.md `backup_runs.file_name` gerado pelo servidor, sempre dentro de `NEXHUB_DATA_DIR/backups/`, nome no padrão de [contracts/backup-format.md](contracts/backup-format.md), com `kind` derivado do nome; cifragem só com a chave pública de `backup.keyring`, sem senha; assinatura de procedência e data-model.md `backup_runs.signature`; trava de exclusão mútua reentrante FR-045; snapshot com `sqlite.backup()`; inclusão dos caminhos `backup.paths` declarados pelos módulos; manifesto; gravação em `data/tmp/<nome>.partial` com rename só ao final; status `running→completed|failed`; data-model.md `backup_runs.error` com o detalhe técnico só no log e no registro, e a tela mostra mensagem amigável + id do backup (FR-052); reconciliação no boot conforme data-model.md `backup_runs.status`; gancho `onRestore` que preserva `backup_runs`) em `apps/server/src/modules/backup/runner.ts`
- [X] T091 [US4] Implementar a restauração conforme os passos 1–8 de [contracts/backup-format.md](contracts/backup-format.md) (verificação síncrona de header e senha antes do `202`, com limite de 5 senhas erradas em 15 min; extração em `data/tmp/` com o site no ar; modo manutenção; backup `safety` com a trava reentrante; preparo completo do banco restaurado numa conexão separada — migrações e ganchos `onRestore` — **antes** da troca; `db.close()`; troca dos diretórios de `backup.paths` sob `data/restore.journal` gravado de forma atômica, com repetição em `EBUSY`/`EPERM` e desfazimento; `db.reopen()`; registro de `data/restore.failed` no boot, FR-044) em `apps/server/src/modules/backup/restore.ts`, e os ganchos `onRestore` dos módulos `system` (`backup.keyring`, `jobs.lastRun`), `audit` (eventos após `snapshotAt`, sem `id`, sem duplicar, evento `backup.restore`) e `auth` (apaga sessões e bloqueios) em `apps/server/src/modules/{system,audit,auth}/restore-hook.ts`
- [X] T092 [US4] Implementar a troca da senha de backup (senha atual obrigatória; nova com no mínimo 12 caracteres; `rotate` T018b em data-model.md `system_settings.value` chave `backup.keyring` — novo par atual e cofre recifrado —, sem guardar a senha; senha atual errada → `400 validation/bad_backup_password` auditado; avisos FR-042a/042b) em `apps/server/src/modules/backup/password.ts`
- [X] T093 [US4] Implementar o agendamento diário e a retenção (data-model.md `system_settings.value` chave `backup.schedule`; remove só `scheduled` mais antigos que `retentionDays`) e o alerta FR-046 a partir das linhas `failed`/`completed` de data-model.md `backup_runs.status` em `apps/server/src/modules/backup/schedule.ts`
- [X] T094 [US4] Implementar as rotas de backup (listar, criar `202`, status, download em stream, excluir, schedule, password, `PUT /backups/upload` com corpo bruto em stream para `data/tmp/`, contador de bytes e `413` acima de `NEXHUB_UPLOAD_MAX_BYTES` (arquivo parcial removido), nome gerado pelo servidor com `kind=uploaded` e assinatura verificada em stream, restore com `confirm: "RESTAURAR"` + `backupPassword` + `acceptUnverified` quando necessário), todas `adminOnly`, em `apps/server/src/modules/backup/routes.ts`; registrar em `apps/server/src/modules/backup/index.ts`
- [X] T095 [P] [US4] Criar a tela de backups (lista com status, gerar agora, baixar, excluir, enviar arquivo, selo "verificado"/"não verificado" por backup, restaurar com diálogo de confirmação digitada + senha (e aviso destacado com confirmação adicional para backup não verificado), configuração de horário e retenção, troca da senha de backup com aviso, banner de alerta) em `apps/web/src/admin/modules/backup/`
- [X] T096 [P] [US4] Criar `scripts/bench-backup.mjs` (gera 1 GB de uploads fictícios e mede backup e restauração, SC-006)
- [X] T097 [US4] Solicitar e registrar a revisão de segurança do `backup-keyring`, do `stream-aead`, do `format` e do journal de restauração (checklist em `specs/001-platform-foundation/checklists/crypto-review.md`)

**Checkpoint**: backup → exclusão → restauração devolve o estado; backups inválidos recusados sem efeito

---

## Phase 7: User Story 5 - Consultar a auditoria (Priority: P3)

**Goal**: tela de auditoria com filtros, paginação, exportação CSV e retenção de 365 dias

**Independent Test**: quickstart cenário 14

### Tests for User Story 5 ⚠️

- [X] T098 [P] [US5] Testes de `/audit` (filtros, ordem decrescente, paginação, CSV com BOM e `;`, limite de 100 mil linhas, sem rotas de escrita) e da retenção de 365 dias (gatilho permite só a rotina) em `apps/server/src/modules/audit/audit.test.ts`
- [X] T099 [P] [US5] Teste de cobertura da auditoria: executa todas as ações administrativas das US1–US4 e confere um evento correto por ação (SC-008) em `apps/server/test/audit-coverage.test.ts`

### Implementation for User Story 5

- [X] T100 [US5] Implementar as consultas filtradas e o export CSV em stream (data-model.md `audit_events.at`/`.user_id`/`.action`/`.resource`/`.outcome`) em `apps/server/src/modules/audit/repo.ts` e `apps/server/src/modules/audit/routes.ts`
- [X] T101 [US5] Implementar o job de retenção de 365 dias (FR-031) e acrescentar ao módulo `audit` (T029a) as rotas e o recurso `audit.events` (só `view`) em `apps/server/src/modules/audit/index.ts`
- [X] T102 [P] [US5] Criar a tela de auditoria (filtros por período, usuário, ação, recurso e resultado; tabela paginada; detalhes do resumo; exportar CSV) em `apps/web/src/admin/modules/audit/`

**Checkpoint**: todas as ações dos cenários anteriores aparecem na auditoria filtrada e exportada

---

## Phase 8: User Story 6 - Site público provisório (Priority: P3)

**Goal**: `#/` mostra o nome do site, sem nenhum vestígio do painel

**Independent Test**: quickstart cenário 15

### Tests for User Story 6 ⚠️

- [X] T103 [P] [US6] Teste do bundle: após `vite build`, nenhum chunk carregado por `#/` referencia módulos de `src/admin`, e o HTML público não contém link para `#/admin` (FR-061) em `apps/web/test/bundle.test.ts`
- [X] T104 [P] [US6] Teste E2E (Playwright): `#/` mostra o nome do site; rota inexistente mostra a página "não encontrada" em `apps/server/test/e2e/public.spec.ts`

### Implementation for User Story 6

- [X] T105 [US6] Implementar `GET /api/v1/public/site` (só `{ name }`, FR-060) em `apps/server/src/modules/system/routes.ts`
- [X] T106 [US6] Implementar `PATCH /settings/site` (nome do site, `adminOnly`, `version`) em `apps/server/src/modules/system/settings.routes.ts` + teste
- [X] T107 [P] [US6] Criar a página pública provisória (nome do site, responsiva, acessível) e a página 404 em `apps/web/src/public/`
- [X] T107a [US6] Tornar o site público instalável como PWA (Constituição VII) — **feito com service worker próprio em `apps/web/pwa/` (decisão da US6), sem `vite-plugin-pwa`; manifest servido em `/api/v1/public/manifest.webmanifest` com o nome atual** — (plano original: `vite-plugin-pwa` em `apps/web/vite.config.ts` com manifest (nome do site, ícones em `apps/web/public/icons/`, `theme_color`, `start_url: "/#/"`), service worker com precache só do shell público e **sem** cache de `/api/*` nem do chunk do painel; o cache offline de notícias entra na fase 003
- [X] T107b [P] [US6] Teste de que o manifest é servido, o service worker registra e o precache não contém arquivos de `src/admin` nem rotas `/api`, em `apps/web/test/pwa.test.ts`
- [X] T108 [P] [US6] Criar a aba "Site" da tela de configurações (nome do site) em `apps/web/src/admin/modules/settings/SiteTab.tsx`

**Checkpoint**: todas as histórias funcionam de forma independente

---

## Phase 9: Polish & Cross-Cutting Concerns

- [X] T110 [P] Testes de acessibilidade (axe + navegação por teclado) em todas as telas desta fase (SC-009) em `apps/server/test/a11y/admin.spec.ts`
  - Concluído na Phase 9: axe com as regras WCAG 2.2 AA (`wcag22aa`) em todas as telas do painel e do site público; fluxo só de teclado (menu, diálogo com foco preso, foco devolvido ao fechar), que revelou e corrigiu duas falhas reais: o foco não entrava nas confirmações (`AlertDialog` sem `Cancel` da Radix) e o Tab escapava para as notificações. Histórico:
  - Iniciado no checkpoint da US2: login, início, troca de senha (voluntária e obrigatória), configurações e página não encontrada já cobertos; nas US4–US6 entraram backups, auditoria e o site público (início e não encontrada); no checkpoint da US3 entraram usuários (lista, ficha, formulário com erros, confirmação), perfis (lista, editor de matriz) e áreas. As telas das US4–US5 entram na mesma suíte; o seletor de áreas da matriz, quando houver recurso separado por área. E2E dos cenários 6–8 em `apps/server/test/e2e/auth.spec.ts` e do checkpoint da US3 em `apps/server/test/e2e/users.spec.ts`.
- [X] T111 [P] Revisar todas as mensagens de erro e textos da interface em pt-BR e formatar datas em pt-BR, em `packages/shared/src/i18n/pt-BR.ts`
- [X] T112 [P] Escrever `README.md` (visão geral, requisitos, instalação Windows/Linux/Docker, operação, backup e restauração, solução de problemas) e `docs/arquitetura.md` (núcleo, contrato de módulo, como criar um módulo)
- [X] T113 [P] Criar `LICENSES/` com os avisos de terceiros (Hono, Zod, node-tar BlueOak, React, Radix, WinSW, lucide) gerados por `scripts/package.mjs`
- [X] T114 Rodar `/simplify` e `/code-review` nas mudanças da fase e corrigir os achados
  - Feito (2026-12-03):
    - `/code-review`: 10 achados. 9 corrigidos com testes:
      - corrida no bloqueio de login;
      - troca de senha sem limite;
      - delegação contornável por redefinição de senha;
      - agendamento não rearmado;
      - retenção após falha;
      - grupos do root;
      - `.env` com apóstrofo;
      - caminho com espaço no systemd;
      - CSV durante restauração.

      Decisão do usuário (2026-12-04): o bloqueio por IP foi desligado (só por conta); FR-013, data-model e testes atualizados.
    - `/simplify`: 4 revisões. Aplicados:
      - auxiliares compartilhados;
      - casts e exportações mortas;
      - esquemas reutilizados;
      - STREAM sem cópias repetidas;
      - índice da auditoria;
      - bug da senha temporária que sumia.
  - Pendências estruturais. Feitas em 2026-12-04, a pedido do usuário:
    1. **Feito.** A manutenção é dona das respostas em stream: conta até o fim do corpo e cancela os streams ao entrar. `ctx.platform.quiesce()` é usado pela restauração.
    2. **Feito.** Principal por requisição: `authz.principal`, com as permissões lidas uma vez.
    3. **Feito.** Política de delegação única: `delegationPolicy` em `delegation.ts`.
    4. **Feito.** Fixtures com `body` em função, sem zerar `version` no banco.
       - **Feito (2026-12-04):** as fixtures saíram do bundle de produção para `apps/server/test/fixtures/routes.ts` (chave `"MÉTODO /caminho"`); a varredura também falha com fixture órfã.
    5. **Feito.** Opções de rota `ipRestricted` e `duringMaintenance` no lugar dos caminhos fixos.
    6. **Feito.** Um único mecanismo de foco ao trocar de tela, na casca do painel.
    7. **Feito.** `useSubmit` e `ConfirmDialog`, com `useLoad` nas Configurações.
       - **Feito (2026-12-04):** formulário de usuário, editor de perfil, abas de segurança e de faixas de IP e troca de senha também usam `useSubmit` (opção `conflictProblem` para quem mostra o próprio aviso de conflito).
    8. Eficiência.
       - **Feito:**
         - cache de consultas preparadas (`DbHandle.prepare`) nos caminhos quentes;
         - valores das configurações validados uma vez (e congelados);
         - assinatura de backups avulsos conferida fora da inicialização.
       - Ficou:
         - **Feito (2026-12-04):** hash do upload e da assinatura numa só leitura (`StreamingBackupHash`); o backup enviado passa a gravar o `sha256`;
         - limpeza de sessões numa consulta, porque exigiria o módulo `auth` ler tabelas de `access`, o que quebra a fronteira entre módulos.
- [X] T116 [US2] [US4] Revisão de 2026-12-04, servidor. (a) Recusas `403` do serviço (escopo, delegação, perfil de sistema, alterar administrador) gravam auditoria `denied` num ponto central. (b) Origin inválido, token CSRF inválido e troca de senha obrigatória pendente também gravam `denied`. (c) O bloqueio da senha de backup fica fixo por 15 min a partir da 5ª falha, com `retryAfterSeconds`. (d) No login, o nome digitado só vai para a auditoria quando a conta existe. (e) `audit.retention` é registrado sempre, inclusive com 0 removidos. (f) O filtro `from < to` da auditoria compara instantes, não texto. (g) `DELETE /backups/:id` respeita a trava de backup e restauração (`409 busy`). (h) A extração e a verificação do arquivo acontecem antes do `202` da restauração, que responde `422 invalid_backup` como diz o contrato. Testes de regressão em cada item.
- [X] T117 [US4] Bytes mágicos do formato de backup `MIBK`/`MISG` → `NXBK`/`NXSG` (decisão do usuário, 2026-12-04; a compatibilidade com backups antigos já tinha sido quebrada pelo rename), em `format.ts`, testes e [contracts/backup-format.md](contracts/backup-format.md).
- [X] T118 [US1] [US3] [US4] Revisão de 2026-12-04, painel. (a) Uma restauração que termina sem derrubar a sessão sai de "em andamento" e avisa a falha. (b) Error boundary com mensagem e "Recarregar" em volta dos trechos carregados sob demanda. (c) Formulários de configurações e de agendamento remontam com a versão nova depois de um conflito. (d) Os links do resumo de erros levam ao campo em todos os formulários. (e) Renomear área recarrega a lista depois de um conflito. (f) A tabela mostra "Carregando…" e o erro em vez de "nenhum cadastrado". (g) Aviso global de manutenção, e o erro da carga inicial aparece na tela de login. (h) O código de referência aparece junto dos erros por campo. (i) Editar a própria conta atualiza o menu e o cabeçalho. (j) Downloads via `fetch`, com tratamento de erro e aviso de `X-Truncated`. (k) Sair sem rede avisa e permite tentar de novo. Testes de componente para cada item.
- [X] T119 [US1] [US2] Revisão de 2026-12-04, instalação e deploy. (a) `install --update-tls` reinicia o serviço também no Windows. (b) `--update-tls` passa uma instalação `http` para `https`. (c) `--http-redirect-port` documentado no HELP, no contrato e no quickstart. (d) Os comandos `reset-*` sem privilégio saem com o código `2` e o comando a repetir. (e) O assistente sugere "Nexhub" como nome do site. (f) A tabela de caminhos TLS do contrato de configuração fica de acordo com o código. (g) Serviço e volume do Docker passam a se chamar `nexhub`/`nexhub-data`.
- [X] T120 Revisão de 2026-12-04, documentos. (a) Retirar o bloqueio por IP de US2-2, data-model, T056, T062, SECURITY.md e README. (b) FR-029: o Autor cria em "Todos". (c) O roteiro da T115 aponta a próxima pré-release, e o cenário 13 deixa de constar como automatizado. (d) O contrato da CLI ganha `--skip-service`, `NEXHUB_SETUP_TLS_PASSPHRASE` e `--data-dir` como opcional. (e) O contrato de módulo fica de acordo com `core/modules/types.ts`. (f) A nota de retenção em api.md fica de acordo com o código. (g) Constituição 1.0.3 (PATCH: rename) com o Sync Impact Report. (h) Verificação do FR-070 registrada.
- [ ] T115 Executar a validação completa do [quickstart.md](quickstart.md) (cenários 1–20) em VMs Windows Server e Linux e registrar os resultados, incluindo o tempo medido do SC-004 no cenário 9, em `specs/001-platform-foundation/checklists/quickstart-run.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (1)** → **Foundational (2)** → histórias (3–8) → **Polish (9)**
- A Foundational bloqueia todas as histórias

### User Story Dependencies

- **US1 (P1)**: após a Foundational. Entrega instalação e serviço, mas o admin só entra no painel com a US2
- **US2 (P1)**: após a Foundational; testável sem a US1 (o admin é criado pelos helpers de teste)
- **US3 (P2)**: depende da US2 (sessão e shell do painel)
- **US4 (P2)**: depende da US2 (sessão); a tela usa o shell da US2
- **US5 (P3)**: depende da US2; o teste de cobertura T099 depende de US1–US4
- **US6 (P3)**: a página pública e o PWA só dependem da Foundational; a aba "Site" depende da US2 (shell e tela de configurações T069b)

### Within Each User Story

- Testes primeiro (devem falhar) → migrações e esquemas → serviços → rotas → telas → registro do módulo

### Parallel Opportunities

- Setup: T002–T008 em paralelo
- Foundational: T010–T012, T014, T017, T018, T022–T025 e T036–T039 em paralelo após T013/T015; T018a após T018; T018b após T017 e T018; T029a/T029b após T027–T029; T060→T061→T063→T063a após T019, T027 e T032b; T032a/T032b após T030–T032 e T019; T033 após T032a; T034 e T035 após T033 e T063a
- Após a US2: US3, US4, US5 e US6 em paralelo (módulos e pastas distintos)
- Em cada história, todos os testes marcados [P] e as telas [P] em paralelo

---

## Parallel Example: User Story 4

```bash
# Testes primeiro, juntos:
Task: "Testes do stream-aead em apps/server/src/core/crypto/stream-aead.test.ts"
Task: "Testes do formato .nxbk em apps/server/src/modules/backup/format.test.ts"
Task: "Testes de integração de backup em apps/server/src/modules/backup/backup.test.ts"

# Depois, tela e benchmark em paralelo com os serviços:
Task: "Tela de backups em apps/web/src/admin/modules/backup/"
Task: "Benchmark em scripts/bench-backup.mjs"
```

---

## Implementation Strategy

### MVP First

1. Phase 1 + Phase 2
2. **US1 + US2** juntas (as duas são P1): instalação + login = produto mínimo utilizável
3. **Parar e validar**: quickstart 1–8 (inclui faixas de IP e parâmetros de segurança, agora na US2)

### Incremental Delivery

1. MVP (US1 + US2) → demo
2. US3 (delegação com permissões) → demo
3. US4 (backup) → **requisito para uso em produção**
4. US5 + US6 → fechamento da fase 001 e início da spec 002 (construtor visual)

---

## Notes

- Cada tarefa cita os campos de `data-model.md` que implementa; as restrições não são repetidas aqui
- Commits pequenos em Conventional Commits, um por tarefa ou grupo lógico
- O keyring (T018b) e o stream-aead (T087) só são dados como concluídos após a revisão T097
