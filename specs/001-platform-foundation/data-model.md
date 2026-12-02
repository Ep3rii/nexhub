# Data Model: Fundação da Plataforma

Banco SQLite único (`data/db/app.sqlite`), modo WAL, `foreign_keys = ON`. Datas em UTC, formato
ISO-8601 (`TEXT`). IDs são `INTEGER PRIMARY KEY` internos; tokens externos são aleatórios
(base64url, 32 bytes). Cada módulo é dono das suas tabelas (prefixo = nome do módulo) e só as
acessa pelo próprio repositório (Constituição III).

Configuração da instalação **não** fica no banco: ver [contracts/config.md](contracts/config.md).

## Módulo `system`

### system_migrations

| Campo | Tipo | Regras |
|---|---|---|
| module | TEXT | parte da PK |
| version | INTEGER | parte da PK; sequencial por módulo |
| applied_at | TEXT | |

### system_settings

Chave/valor tipado por esquema (validado no serviço).

| Campo | Tipo | Regras |
|---|---|---|
| key | TEXT PK | ex.: `site.name`, `security.params`, `backup.schedule`, `access.ipRanges` |
| value | TEXT (JSON) | validado pelo esquema da chave |
| version | INTEGER | controle otimista (edição concorrente → 409) |
| updated_at | TEXT | |
| updated_by | INTEGER → access_users.id | nulo quando gravado pelo instalador |

Chaves desta fase e padrões:

- `site.name`: string 1–120.
- `security.params` (FR-016a): `{ idleMinutes: 15..1440 = 480, maxSessionHours: 1..720 = 168,
  maxAttempts: 3..10 = 5, lockWindowMinutes: 5..60 = 15, minPasswordLength: 10..64 = 12 }`.
- `access.ipRanges` (FR-010a): `[{ cidr, description }]`, padrão `127.0.0.0/8, ::1/128,
  10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7`. Lista vazia é inválida.
- `backup.schedule` (FR-041): `{ enabled = true, time: "HH:MM" = "02:00", retentionDays: 1..365 = 14 }`.
- `backup.keyCheck`: `{ kdf: "scrypt", salt, N, r, p, verifier }` — permite validar a senha de
  backup sem guardá-la (FR-042a).

## Módulo `access`

### access_areas

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| name | TEXT | único (case-insensitive, `COLLATE NOCASE`), 1–80 |
| active | INTEGER (0/1) | padrão 1; desativar no lugar de excluir se houver vínculos (FR-023b) |
| created_at / updated_at | TEXT | |

### access_roles

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| name | TEXT | único NOCASE, 1–60 |
| description | TEXT | ≤ 300 |
| is_system | INTEGER | 1 só para "Administrador": imutável, todas as permissões (FR-022) |
| version | INTEGER | controle otimista da matriz |
| created_at / updated_at | TEXT | |

Seed: `Administrador` (is_system=1), `Editor`, `Autor` (FR-029).

### access_role_permissions

| Campo | Tipo | Regras |
|---|---|---|
| role_id | INTEGER → access_roles.id ON DELETE CASCADE | PK composta |
| resource | TEXT | PK; deve existir no registro de recursos |
| action | TEXT | PK; `view` \| `create` \| `edit` \| `delete` \| `publish` |
| scope | TEXT | `none` \| `own` \| `all`; `own` só se o recurso tem dono |

Ausência de linha = `none` (recursos novos começam negados, FR-024). `create` usa apenas
`none`/`all`.

### access_role_permission_areas

| Campo | Tipo | Regras |
|---|---|---|
| role_id, resource, action | FK → access_role_permissions | PK composta + area_id |
| area_id | INTEGER → access_areas.id | |

Nenhuma linha = todas as áreas (FR-023a). Só para recursos marcados `areaScoped`.

### access_users

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| username | TEXT | único NOCASE, 3–40, `[a-z0-9._-]` |
| display_name | TEXT | 1–120 |
| email | TEXT NULL | formato e-mail |
| role_id | INTEGER → access_roles.id | obrigatório; RESTRICT ao excluir perfil (US3-7) |
| status | TEXT | `active` \| `disabled` |
| password_hash | TEXT | `scrypt$N$r$p$salt$hash` |
| must_change_password | INTEGER | 1 após redefinição pelo admin (FR-018) |
| password_changed_at | TEXT | |
| last_login_at | TEXT NULL | |
| created_at / updated_at | TEXT | |
| version | INTEGER | controle otimista |

Invariante (FR-027): sempre ≥ 1 usuário `active` com perfil `is_system=1`; verificado na
mesma transação de desativar/excluir/trocar perfil.

**Transições de status**: `active → disabled` (encerra sessões), `disabled → active`.
Exclusão física permitida; a auditoria guarda o `username` como texto, sem FK.

## Módulo `auth`

### auth_sessions

| Campo | Tipo | Regras |
|---|---|---|
| id_hash | TEXT PK | SHA-256 do token do cookie (o token nunca é gravado) |
| user_id | INTEGER → access_users.id ON DELETE CASCADE | |
| csrf_token | TEXT | aleatório por sessão |
| created_at | TEXT | |
| last_seen_at | TEXT | atualizado no máx. 1×/min |
| expires_at | TEXT | `created_at + maxSessionHours` |
| ip | TEXT | |
| user_agent | TEXT | truncado em 300 |

Válida se `now < expires_at` e `now - last_seen_at < idleMinutes`. Excluída no logout, na troca
de senha (outras sessões), na desativação e em toda restauração (FR-014).

### auth_login_attempts

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| key | TEXT | `u:<username normalizado>` ou `ip:<endereço>` |
| at | TEXT | |
| success | INTEGER | |

Bloqueio se nº de falhas para a chave em `lockWindowMinutes` ≥ `maxAttempts` (FR-013).
Limpeza periódica de registros com mais de 24 h.

## Módulo `audit`

### audit_events (somente inserção)

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| at | TEXT | indexado |
| user_id | INTEGER NULL | sem FK (preserva histórico) |
| username | TEXT | `anônimo` quando sem sessão |
| ip | TEXT | |
| action | TEXT | ex.: `auth.login`, `access.user.create`, `backup.restore` |
| resource | TEXT | |
| item_id | TEXT NULL | |
| outcome | TEXT | `success` \| `denied` \| `error` |
| summary | TEXT (JSON) | campos alterados, sem valores sensíveis (FR-030) |

Gatilhos SQLite impedem `UPDATE`; `DELETE` só pela rotina de retenção (365 dias, FR-031),
que roda com um sinalizador de conexão próprio. Índices: `(at)`, `(user_id, at)`,
`(action, at)`.

## Módulo `backup`

### backup_runs

| Campo | Tipo | Regras |
|---|---|---|
| id | INTEGER PK | |
| kind | TEXT | `scheduled` \| `manual` \| `safety` \| `uploaded` |
| status | TEXT | `running` → `completed` \| `failed` |
| file_name | TEXT NULL | em `data/backups/` |
| size_bytes | INTEGER NULL | |
| app_version | TEXT | |
| schema_versions | TEXT (JSON) | versão de migração por módulo |
| sha256 | TEXT NULL | do arquivo cifrado |
| error | TEXT NULL | detalhe técnico (só log e registro; a tela mostra mensagem amigável + id, FR-052) |
| started_at / finished_at | TEXT | |
| created_by | INTEGER NULL | |

Retenção (FR-041): remove `scheduled` concluídos mais antigos que `retentionDays`; `manual`,
`safety` e `uploaded` só por exclusão explícita. Exclusão mútua (FR-045) via trava em memória +
linha `running` única (índice parcial `WHERE status='running'`).

O registro de backups também é reconstruído a partir dos arquivos em `data/backups/` (cabeçalho
do formato), para que a lista sobreviva a uma restauração. Formato em
[contracts/backup-format.md](contracts/backup-format.md).

## Registro de recursos (em código, não em tabela)

Cada módulo declara seus recursos (Constituição III):

```text
{ id: "access.users", label: "Usuários", actions: [view, create, edit, delete],
  ownable: false, areaScoped: false, adminOnly: false }
```

Desta fase: `access.users`, `access.roles`, `access.areas`, `audit.events` (só `view`),
`system.settings` (adminOnly), `backup.runs` (adminOnly). Um recurso fictício
`test.documents` (ownable + areaScoped) existe apenas na suíte de testes para validar os
alcances Próprios e por área.
