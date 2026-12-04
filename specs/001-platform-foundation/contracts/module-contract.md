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
  resolve(token: string, now: Date): Promise<{ sessionId: string; user: AuthUser; csrfToken: string } | null>;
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
`csrfTokenExempt`, `streamingBody`, `ipRestricted`, `duringMaintenance`).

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
