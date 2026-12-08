# Contrato de Módulo (servidor e painel)

Garante a Constituição III: o núcleo não conhece módulos; módulos se registram.

## Servidor (`apps/server/src/modules/<nome>/index.ts`)

```ts
export interface ServerModule {
  name: string;                       // "access", "audit", ... (prefixo de tabelas e ações)
  migrations: Migration[];            // { version, up(db) } — aplicadas no boot, em ordem
  resources?: ResourceDefinition[];   // entram na matriz de permissões (FR-024)
  services?(ctx: CoreContext): object; // serviços públicos expostos a outros módulos
  onBoot?(ctx: CoreContext): void | Promise<void>; // após serviços e providers, antes das rotas
  routes?(router: Router, ctx: CoreContext): void; // montadas em /api/v1
  jobs?(ctx: CoreContext): JobDefinition[]; // tarefas agendadas (ex.: backup diário, retenção)
  backup?: {
    paths?: string[];                 // diretórios relativos a data/ incluídos no backup e trocados na restauração
    onRestore?(staged: DatabaseSync, current: DatabaseSync, info: { snapshotAt: string }): void; // passo 5 de backup-format.md: leva do banco atual
  };                                  // para o restaurado o que deve sobreviver (só tabelas do próprio módulo)
  providers?(ctx: CoreContext): Partial<CoreProviders>; // implementações de interfaces do núcleo
  publicFiles?: PublicFileMount[];    // fase 002: arquivos servidos fora de /api (ver abaixo)
}

export interface JobDefinition {
  id: string;
  dailyAt: string | (() => string | null); // "HH:MM" local, ou lido a cada agendamento (null = desativado)
  run(signal: AbortSignal): Promise<void> | void; // `signal` abortado no encerramento do servidor
}

// Interfaces definidas pelo núcleo e implementadas por módulos (o núcleo nunca importa módulos)
export interface CoreProviders {
  sessionResolver: SessionResolver;   // fornecido por `auth`
  ipAllowlist: IpAllowlist;           // fornecido por `system` (faixas de IP, FR-010a)
  permissionProvider: PermissionProvider; // fornecido por `access`
  areaUsage: AreaUsageProvider[];     // qualquer módulo com itens vinculados a áreas
  auditSink: AuditSink;               // fornecido por `audit`; usado pelo núcleo (recusas 403, faixas de IP)
}
export interface AuditSink {
  record(event: {
    userId: number | null; username: string; action: string; resource?: string;
    itemId?: string; outcome: "success" | "denied" | "error";
    summary?: Record<string, unknown>; // gravado como JSON, sem valores sensíveis (FR-030)
    ip?: string;
  }): void;
}
export interface SessionResolver {
  resolve(token: string, now: Date): Promise<SessionInfo | null>; // SessionInfo abaixo (com `channel` desde a fase 002)
  // devolve null (e apaga a sessão) se o usuário não existir mais ou estiver desativado,
  // consultando `ctx.services.access`: não há FK entre tabelas de módulos diferentes
}
export interface PermissionProvider {
  grantsFor(userId: number): Promise<{ isAdmin: boolean; grants: Grant[] }>; // Grant = resource, action, scope, allAreas, areaIds
}
export interface AreaUsageProvider {
  countItemsInArea(areaId: number): Promise<number>;
}

export interface ResourceDefinition {
  id: string;                         // "<módulo>.<recurso>"
  label: string;                      // pt-BR
  actions: Array<"view" | "create" | "edit" | "delete" | "publish">;
  ownable: boolean;                   // permite alcance "Próprios"
  areaScoped: boolean;                // permite restrição por área
  adminOnly?: boolean;                // fora da matriz; só Administrador
  defaultGrants?: Partial<Record<"editor" | "author", Array<{ action: Action; scope: Scope }>>>;
                                      // aplicado só no primeiro registro do recurso (data-model `access_known_resources`)
}

// Sessão resolvida pelo núcleo e entregue às rotas, ao `authz` e aos `publicFiles`
export interface SessionInfo {
  sessionId: string;
  user: AuthUser;
  csrfToken: string;
  channel: "panel" | "site";          // fase 002: canal em que a sessão foi criada (ver "Canal da sessão")
}

// Arquivos públicos fora de /api (fase 002). O núcleo monta a rota; a decisão de acesso é do módulo.
type PublicCache = "immutable" | "no-store";
type PublicFileMount =
  | {
      mount: string;                  // ex.: "/media/site" (fora de /api)
      namePattern: RegExp;            // nome aceito; o resto é 404
      kind: "dir";
      dir: string;                    // relativo a data/, ex.: "uploads/site"
      /** Consulta o banco do módulo e decide o acesso. null = 404. Pode devolver uma Promise
       *  (a decisão pode depender das permissões da sessão, lidas por `ctx.authz`). */
      lookup(name: string, session: SessionInfo | null):
        | { contentType: string; cache: PublicCache }
        | null
        | Promise<{ contentType: string; cache: PublicCache } | null>;
    }
  | {
      mount: string;                  // ex.: "/site-css"
      namePattern: RegExp;
      kind: "generated";
      /** Gera o conteúdo e decide o acesso. null = 404. */
      produce(name: string, session: SessionInfo | null):
        | { body: string | Uint8Array; contentType: string; cache: PublicCache }
        | null;
    };
```

`CoreContext` oferece: `db` (**`DbHandle`**: `db.get()` devolve a conexão atual; módulos nunca
guardam a conexão em variável, porque a restauração fecha e reabre o banco), `config`, `logger`,
`audit.record()` (atalho para `providers.auditSink.record`), `providers` (resolvidos após o
registro de todos os módulos; o boot falha se `sessionResolver`, `permissionProvider` ou
`auditSink` faltarem),
`authz.check(session, resource, action, ip?)` (lança `403` já auditado),
`authz.principal(user)` e `authz.filter(user, resource, action)` (retorna
`{ all } | { ownerId?, areaIds?, none? }` para montar o `WHERE` do repositório),
`clock`, `service(nome)` (serviços de outros módulos), `maintenance` e `platform` (backup e
restauração).

A guarda das rotas é declarada nas opções de cada rota (`access`, `allowDuringPasswordChange`,
`preSessionCsrf`, `streamingBody`, `bodyLimitBytes`, `ipRestricted`, `duringMaintenance`,
`sessionChannels`):

```ts
export interface RouteOptions {
  access: RouteAccess;                // { public } | { authenticated } | { adminOnly } | { resource, action }
  allowDuringPasswordChange?: boolean;
  /** Fase 002 (R15a): exige o token CSRF pré-sessão em vez do token da sessão (só os logins). */
  preSessionCsrf?: boolean;
  streamingBody?: boolean;            // corpo em stream, com limite próprio da rota
  /** Fase 002: limite do corpo em bytes no lugar do padrão de 1 MB (ex.: 1,25 MiB na gravação de documento). */
  bodyLimitBytes?: number;
  ipRestricted?: boolean;             // padrão true
  duringMaintenance?: boolean;
  /** Fase 002: canais de sessão aceitos. Padrão ["panel"]; nas rotas { public: true }, ["panel", "site"]. */
  sessionChannels?: Array<"panel" | "site">;
}
```

A opção `csrfTokenExempt` da fase 001 **foi removida** (fase 002, R15a): nenhuma rota dispensa o
token CSRF. Os logins (`POST /auth/login` e `POST /public/auth/login`) declaram
`preSessionCsrf: true` e exigem o token pré-sessão descrito em [api.md](api.md), convenção
"CSRF"; todas as outras rotas não-GET exigem o token da sessão. A verificação de `Origin`
continua em todas.

## Extensões da fase 002 (gate 4 do plano da 002)

Genéricas: o núcleo não conhece `site` nem `directory`, nem prefixos de rota de módulo algum
(Constituição III). Detalhes em
[../../002-site-builder/contracts/api.md](../../002-site-builder/contracts/api.md).

- **Canal da sessão** (`SessionInfo.channel`, coluna `auth_sessions.channel`): sessões criadas por
  `/auth/login` têm `channel = "panel"`; por `/public/auth/login`, `channel = "site"`. Cada rota
  declara em `sessionChannels` os canais que aceita (padrão `["panel"]`; `["panel", "site"]` nas
  rotas `{ public: true }`). O `routeGuard` trata uma sessão de canal não aceito como ausente:
  `401 unauthenticated` nas rotas que exigem sessão e "sem sessão" nas públicas. Uma sessão
  `panel` vale também no site. A varredura de autorização chama cada rota também com uma sessão
  `site`.
- **`bodyLimitBytes`**: limite de corpo por rota, para rotas que precisam de um pouco mais que o
  padrão sem virar `streamingBody` (acima dele, `413 payload_too_large`).
- **`preSessionCsrf`**: ver acima e [api.md](api.md), convenção "CSRF".
- **`publicFiles`** (variantes `dir` e `generated`): rotas `GET` montadas pelo núcleo **fora de
  `/api`** (ex.: `/media/site/*`, `/site-css/*`), sem faixas de IP e com `503` durante a
  manutenção. O núcleo valida o nome contra `namePattern` (senão `404`), resolve a sessão do
  cookie com as mesmas regras de `/api` (canais `["panel", "site"]`, troca de senha pendente) e
  a entrega a `lookup`/`produce`; a decisão de acesso é do módulo, e `null` vira `404` (o mesmo
  de arquivo inexistente). Na variante `dir`, serve só arquivos regulares dentro de `dir`, sem
  seguir links. Os cabeçalhos são **fixos por `mount`** (CSP restritiva própria com
  `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`,
  `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy: same-origin`); `immutable` vira
  `Cache-Control: public, max-age=31536000, immutable` nas folhas geradas e `private, …` nas
  imagens; `no-store` sempre vem com `Vary: Cookie`. O `secureHeaders` global é registrado
  **com exceção dos `mount`** (passa direto quando o caminho começa por um deles), porque ele
  sobrescreveria a CSP própria dessas rotas.
- **`SessionService`** (módulo `auth`, em `modules/service-contracts.ts`):
  - `registerPublicLoginDemand(fn: () => boolean)`: um módulo de produto declara, no `onBoot`, um
    provedor de "há demanda de login no site" (o `site`: existe página publicada "somente com
    login"; o `directory`: algum campo com visibilidade `login`);
  - `publicLoginAvailable(): boolean`: `true` se algum provedor declarou demanda. Controla o
    `loginAvailable` de `/public/chrome` e o `404 site_login_disabled` do login do site. O `auth`
    não conhece os módulos que registram: a dependência vai do produto para a 001.
- **`AccessService`** (módulo `access`), para que `site` e `directory` não leiam as tabelas de
  `access`/`auth` (Princípio III):
  - `areaExists(id: number): boolean`;
  - `listActiveAreas(): Array<{ id: number; name: string }>`;
  - `displayNames(ids: number[]): Map<number, string>`: nomes de exibição, **inclusive de
    usuários desativados** (autoria e histórico continuam legíveis).

Recusas `403`: a guarda, o `authz.check` e as faixas de IP gravam o evento `denied` e lançam
`AppError("forbidden", { audited: true })`. Um serviço que recusa por regra própria (escopo,
delegação, perfil de sistema, conta de administrador) só lança `AppError("forbidden")`: o
tratador de erros do núcleo grava o `denied` com a ação da rota (`<recurso>.<ação>`, ou
`<módulo>.<método>` nas rotas só do administrador), o `itemId` do `:id` e `{ motivo }`.

Regras:
- Um módulo só acessa as próprias tabelas; dados de outro módulo, só por `ctx.services`.
  Chaves estrangeiras só entre tabelas do mesmo módulo; referências a outro módulo (ex.:
  `user_id`) são guardadas como valor simples.
- O registro de recursos pertence ao registry de módulos (T019); o motor de autorização e o
  módulo `access` apenas o consultam.
- Toda rota declara `resource`/`action` (ou `adminOnly`) ou é explicitamente `public`, e tem
  uma **fixture de teste** (corpo/params válidos) em `apps/server/test/fixtures/routes.ts`, com a
  chave `"MÉTODO /caminho"`, fora do pacote de produção. A varredura de autorização percorre
  todas as rotas registradas e, para cada uma, exige: anônimo → `401`; usuário sem a permissão
  → `403`; usuário com a permissão → status de sucesso esperado (SC-003). Rota sem declaração
  ou sem fixture, e fixture de rota que não existe mais, fazem o teste falhar.

## Painel (`apps/web/src/admin/modules/<nome>/index.ts`)

```ts
export interface AdminModule {
  name: string;
  menu: Array<{ label: string; path: string; icon: string; resource: string; action: "view" }>;
  routes: Array<{ path: string; load: () => Promise<{ default: React.ComponentType }> }>;
}
```

O menu só exibe itens cujas permissões o usuário possui (FR-026). As telas são carregadas sob
demanda; o bundle público (`#/`) nunca importa `src/admin/**` (FR-061; verificado por teste do
build).
