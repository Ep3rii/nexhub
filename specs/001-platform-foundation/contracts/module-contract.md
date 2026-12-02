# Contrato de Módulo (servidor e painel)

Garante a Constituição III: o núcleo não conhece módulos; módulos se registram.

## Servidor (`apps/server/src/modules/<nome>/index.ts`)

```ts
export interface ServerModule {
  name: string;                       // "access", "audit", ... (prefixo de tabelas e ações)
  migrations: Migration[];            // { version, up(db) } — aplicadas no boot, em ordem
  resources?: ResourceDefinition[];   // entram na matriz de permissões (FR-024)
  services(ctx: CoreContext): object; // serviços públicos expostos a outros módulos
  routes?(app: Router, ctx: CoreContext): void; // montadas em /api/v1
  jobs?: JobDefinition[];             // tarefas agendadas (ex.: backup diário, retenção)
  backup?: { paths: string[] };       // diretórios de data/ incluídos no backup
}

export interface ResourceDefinition {
  id: string;                         // "<módulo>.<recurso>"
  label: string;                      // pt-BR
  actions: Array<"view" | "create" | "edit" | "delete" | "publish">;
  ownable: boolean;                   // permite alcance "Próprios"
  areaScoped: boolean;                // permite restrição por área
  adminOnly?: boolean;                // fora da matriz; só Administrador
}
```

`CoreContext` oferece: `db` (conexão), `config`, `logger`, `audit.record()`,
`authz.require(resource, action)` (middleware) e `authz.filter(user, resource, action)`
(retorna `{ all } | { ownerId?, areaIds? }` para montar o `WHERE` do repositório),
`clock`, `services` (de outros módulos, por nome).

Regras:
- Um módulo só acessa as próprias tabelas; dados de outro módulo, só por `ctx.services`.
- Toda rota declara `resource`/`action` ou é explicitamente `public` — um teste varre o
  roteador e falha se houver rota sem declaração (SC-003).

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
