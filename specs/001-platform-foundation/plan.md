# Implementation Plan: Fundação da Plataforma

**Branch**: `001-platform-foundation` | **Date**: 2026-12-02 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-platform-foundation/spec.md`

## Summary

Construir a base do **Nexhub**: um único processo Node com SQLite embutido que serve
o site público (`#/`, página provisória) e o painel (`#/admin`, em um bundle separado), com
login de contas locais, matriz de permissões (ação × alcance Nenhum/Próprios/Todos × áreas),
restrição do painel por faixas de IP, auditoria somente de inserção e backup cifrado embutido.
A instalação é feita por um único `node setup.mjs`, idêntico em Windows (WinSW) e Linux
(systemd), com Docker opcional. A arquitetura é modular: o núcleo não conhece os módulos, e
cada módulo (`system`, `access`, `auth`, `audit`, `backup`) declara migrações, recursos, rotas
e jobs por contrato ([contracts/module-contract.md](contracts/module-contract.md)).

## Technical Context

**Language/Version**: TypeScript (`strict`) sobre Node.js 26 LTS (`engines >= 26`)

**Primary Dependencies**: Hono 4.x + @hono/node-server 2.x; Zod 4.x; node-tar 8.x; React 19;
Vite; service worker próprio (sem vite-plugin-pwa, decisão da US6); Tailwind CSS 4; Radix UI (primitivas); lucide-react. Ferramentas de desenvolvimento:
Biome 2, Vitest, Playwright + axe, esbuild

**Storage**: SQLite via `node:sqlite` (WAL), arquivo em `NEXHUB_DATA_DIR/db/app.sqlite`; arquivos em
`NEXHUB_DATA_DIR/{uploads,backups,logs,tmp}`

**Testing**: Vitest (unidade: serviços e criptografia; integração: rotas via `app.request()`
com SQLite temporário; teste de varredura de autorização em todas as rotas); Playwright + axe
(E2E e WCAG); teste do bundle (isolamento do painel)

**Target Platform**: Windows Server 2019+ (x64/arm64) e Linux x64/arm64 com systemd; navegadores
evergreen

**Project Type**: aplicação web (servidor + SPA) em monorepo com npm workspaces

**Performance Goals**: página pública < 1 s na rede interna; ações do painel < 300 ms (p95);
backup e restauração de 1 GB em < 5 min (SC-006); site disponível durante o backup (SC-007)

**Constraints**: zero dependências nativas; um único processo; memória < 300 MB em operação
normal, com pico limitado (no máximo 1 hash scrypt de 128 MiB por vez); corpo de
requisição ≤ 1 MB, exceto o envio de backup em stream; instalação em < 10 min (SC-001); toda a interface em pt-BR e WCAG 2.2 AA

**Scale/Scope**: centenas de visitantes simultâneos, dezenas de usuários do painel; 5 módulos
de servidor e cerca de 10 telas de painel nesta fase

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Verificação | Status |
|---|---|---|
| I. Segurança por padrão | Autorização no servidor por rota com varredura automática; scrypt; sessão no servidor com cookie `__Host-` HttpOnly/SameSite=Strict; CSRF por token + Origin; bloqueio de login configurável; Zod em todas as entradas; SQL só parametrizado; CSP restritiva e demais cabeçalhos; endpoints públicos mínimos (`/health`, `/public/site`); segredos só no `.env`; backup cifrado; faixas de IP no painel | ✅ |
| II. Instalação mínima e portável | Só Node; `node:sqlite`; nenhuma dependência nativa (verificada por script no CI: falha se algum pacote tiver `binding.gyp`, `.node` ou `prebuild`); `node setup.mjs` único; WinSW/systemd; HTTPS nativo e modo proxy; backup embutido; tudo em `NEXHUB_DATA_DIR` | ✅ |
| III. Arquitetura modular | Módulos verticais com contrato; núcleo sem imports de módulos (regra de lint `noRestrictedImports` + teste); tabelas com prefixo do módulo; contratos em `packages/shared`; migrações versionadas por módulo no boot | ✅ |
| IV. Construção visual | Fora do escopo desta fase (fase 002); o painel já é carregado só em `#/admin` com bundle separado e teste | ✅ (N/A parcial) |
| V. Qualidade verificável | TS strict; Vitest em serviços; teste de autorização por rota; Biome; `npm run check` como gate no CI; logs JSON com redação de dados sensíveis | ✅ |
| VI. Simplicidade e independência | Nada do legado; cada dependência justificada em [research.md](research.md); roteador, logger e agendador próprios e mínimos no lugar de bibliotecas | ✅ |
| VII. Acessível e pt-BR | Radix + axe no Playwright; textos em pt-BR; datas pt-BR; site público instalável como PWA já nesta fase (manifest + service worker só do shell público, T107a/T107b); o cache offline de notícias entra na fase 003 | ✅ |

**Pendências**:

- **P1 (resolvida)**: runtime definido como Node.js 26 LTS, com a constituição emendada para
  1.0.1.
- **P3 (resolvida)**: snapshot de backup via `sqlite.backup()` (online, não bloqueia o site,
  SC-007); constituição emendada para 1.0.2 para aceitar `VACUUM INTO` ou `backup()`.
- **P2 (Princípio VI)**: Puck continua 0.x (0.24). Mitigação na fase 002 com versão fixa e
  camada de adaptação. Não afeta a fase 001. **Superado (2026-12-04)**: a fase 002 trocou o Puck
  por um editor próprio sobre `@dnd-kit` (decisão D1, `specs/002-site-builder/research.md`).

## Project Structure

### Documentation (this feature)

```text
specs/001-platform-foundation/
├── plan.md              # este arquivo
├── research.md          # Fase 0
├── data-model.md        # Fase 1
├── quickstart.md        # Fase 1
├── contracts/           # Fase 1: api, config, cli, backup-format, module-contract
├── checklists/
└── tasks.md             # Fase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
package.json                 # npm workspaces, scripts: dev, check, build, package
setup.mjs                    # instalador/CLI (JS puro, sem build), contrato em contracts/cli.md
biome.json  tsconfig.base.json  .nvmrc  .editorconfig
deploy/
├── windows/                 # WinSW-x64.exe, WinSW-arm64.exe, nexhub.xml.tpl, LICENSE-WinSW
├── linux/                   # nexhub.service.tpl
└── docker/                  # Dockerfile, compose.yaml
scripts/                     # package.mjs, check-native-deps.mjs, bench-backup.mjs
└── setup/                   # cli, install, env-file, service, doctor, recovery (.mjs, JS puro)
packages/
└── shared/src/
    ├── schemas/             # Zod: auth, users, roles, areas, settings, backup, errors
    ├── permissions.ts       # tipos Action/Scope/ResourceDefinition
    └── index.ts
apps/
├── server/
│   ├── src/
│   │   ├── main.ts          # boot: config → recuperação do journal → db → migrations → módulos → http → jobs
│   │   ├── bootstrap.ts     # modo --bootstrap chamado pelo setup (migrações, admin, settings)
│   │   ├── core/
│   │   │   ├── config/      # leitura e validação do .env
│   │   │   ├── db/          # conexão, pragmas, transação, migrador
│   │   │   ├── http/        # app Hono, segurança (headers, CSRF, ip-ranges, trust proxy),
│   │   │   │                #   erros, static/SPA, servidor http/https/redirect
│   │   │   ├── authz/       # registro de recursos, require(), filter() — dados via PermissionProvider
│   │   │   ├── modules/     # contrato ServerModule, CoreProviders e registry
│   │   │   ├── jobs/        # agendador
│   │   │   ├── crypto/      # scrypt (maxmem, semáforo, hash fictício), tokens, password-policy,
│   │   │   │                #   backup-keyring (X25519), stream-aead
│   │   │   ├── log/         # logger JSON + redação
│   │   │   └── maintenance/ # modo manutenção
│   │   └── modules/
│   │       ├── system/      # settings (inclui faixas de IP e parâmetros de segurança), health, public/site
│   │       ├── access/      # users, roles, permissions, areas
│   │       ├── auth/        # login, logout, me, password, sessions, attempts
│   │       ├── audit/       # events, retention, export CSV
│   │       └── backup/      # runner, format (.nxbk), restore, schedule, uploads de backup
│   │       # cada módulo: index.ts, migrations/, repo.ts, service.ts, routes.ts, *.test.ts
│   └── test/                # helpers (app de teste, fixtures, recurso test.documents),
│                            #   authz-sweep.test.ts, e2e/ (Playwright), a11y/
└── web/
    ├── index.html
    ├── src/
    │   ├── main.tsx         # roteador por hash: #/ → public, #/admin → import('./admin')
    │   ├── router/          # roteador hash mínimo
    │   ├── public/          # página provisória (fase 002 substitui pelo site real)
    │   ├── admin/
    │   │   ├── shell/       # layout, menu por permissão, login, troca de senha obrigatória
    │   │   ├── modules/     # users, roles (matriz), areas, audit, settings, backup
    │   │   └── api/         # cliente HTTP tipado (shared), CSRF automático
    │   ├── ui/              # componentes acessíveis (Radix + Tailwind)
    │   └── styles/
    └── vite.config.ts
```

**Structure Decision**: monorepo com npm workspaces e três pacotes (`apps/server`, `apps/web`,
`packages/shared`). O servidor embute o build do `web` (`dist/public`) e serve tudo em um só
processo. O release é um zip único com `dist/server.mjs` (todo o servidor empacotado),
`dist/public/`, `setup.mjs`, `deploy/` e `LICENSES/`, sem `npm install` no servidor.

## Complexity Tracking

| Item | Por que é necessário | Alternativa mais simples rejeitada porque |
|---|---|---|
| Formato de backup próprio com AEAD por blocos | Cifrar arquivos de mais de 1 GB com detecção de truncamento (FR-042a/043) | Um fluxo GCM único libera dados antes de validar a tag; zip cifrado não tem JS puro confiável |
| Par de chaves X25519 para o backup | Backup automático sem senha digitada e arquivo que só abre com a senha (FR-041, FR-042a/b) | Chave derivada só da senha obrigaria a guardar a senha ou a chave em claro |
| Restauração com `DbHandle` reabrível e journal | Trocar banco aberto no Windows e sobreviver a queda no meio (FR-044) | Renomear o banco aberto falha no Windows; troca sem journal pode deixar banco e arquivos de momentos diferentes |
| Interfaces `CoreProviders` | Núcleo precisa de sessões e permissões sem importar módulos (Constituição III) | Pôr a lógica no núcleo violaria a posse das tabelas pelos módulos |
| Três pacotes no monorepo | Contratos compartilhados como fonte única (Constituição III) | Duplicar tipos entre servidor e cliente leva a divergência |

## Phase 0 / Phase 1 Outputs

- [research.md](research.md): R1–R12, sem NEEDS CLARIFICATION pendente.
- [data-model.md](data-model.md): tabelas por módulo, invariantes e transições.
- [contracts/api.md](contracts/api.md), [contracts/config.md](contracts/config.md),
  [contracts/cli.md](contracts/cli.md), [contracts/backup-format.md](contracts/backup-format.md),
  [contracts/module-contract.md](contracts/module-contract.md).
- [quickstart.md](quickstart.md): 20 cenários de validação.

**Re-check pós-design**: todos os princípios ✅. Itens que a implementação precisa garantir:
script `check-native-deps` no CI (só a árvore de produção); teste de varredura de autorização; teste do bundle público;
revisão de segurança do `stream-aead`.
