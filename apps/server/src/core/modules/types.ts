import type { DatabaseSync } from "node:sqlite";
import type { Action, Grant, ResourceDefinition } from "@nexhub/shared";
import type { Context } from "hono";
import type { Config } from "../config/index.ts";
import type { DbHandle } from "../db/connection.ts";
import type { Migration } from "../db/migrator.ts";
import type { Logger } from "../log/index.ts";

// Contrato: specs/001-platform-foundation/contracts/module-contract.md

/** Usuário autenticado como o núcleo o enxerga. */
export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: { id: number; name: string; isSystem: boolean };
  mustChangePassword: boolean;
}

/** Canal em que a sessão foi criada: login do painel (`panel`) ou do site público (`site`). */
export type SessionChannel = "panel" | "site";
export const SESSION_CHANNELS: readonly SessionChannel[] = ["panel", "site"];

export interface SessionInfo {
  sessionId: string;
  user: AuthUser;
  csrfToken: string;
  /** Fase 002: canal da sessão (contracts/api.md, "Canal da sessão"). */
  channel: SessionChannel;
}

// ---------------------------------------------------------------- providers

export interface SessionResolver {
  /** `null` (e sessão apagada) se inválida, expirada ou de usuário inexistente/desativado. */
  resolve(token: string, now: Date): Promise<SessionInfo | null>;
}

export interface PermissionProvider {
  grantsFor(userId: number): Promise<{ isAdmin: boolean; grants: Grant[] }>;
}

export interface AreaUsageProvider {
  countItemsInArea(areaId: number): Promise<number>;
}

export interface AuditEvent {
  userId: number | null;
  username: string;
  action: string;
  resource?: string;
  itemId?: string;
  outcome: "success" | "denied" | "error";
  summary?: Record<string, unknown>;
  ip?: string;
}

export interface AuditSink {
  record(event: AuditEvent): void;
}

/** Faixas de IP que podem usar o login e o painel (FR-010a). */
export interface IpAllowlist {
  allows(ip: string): boolean;
}

export interface CoreProviders {
  sessionResolver: SessionResolver;
  ipAllowlist: IpAllowlist;
  permissionProvider: PermissionProvider;
  areaUsage: AreaUsageProvider[];
  auditSink: AuditSink;
}

// ---------------------------------------------------------------- rotas

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Quem pode chamar a rota. Toda rota declara exatamente um destes (SC-003). */
export type RouteAccess =
  | { public: true }
  | { authenticated: true }
  | { adminOnly: true }
  | { resource: string; action: Action };

export interface RouteOptions {
  access: RouteAccess;
  /** Liberada mesmo com troca de senha obrigatória (`me`, `password`, `logout`). */
  allowDuringPasswordChange?: boolean;
  /**
   * Fase 002 (R15a): exige o token CSRF **pré-sessão** (`GET …/csrf`) em vez do token da sessão.
   * Só nos logins; conferida antes do atalho das rotas `{ public: true }`. O `Origin` continua
   * conferido antes, no middleware global. Nenhuma rota dispensa o token.
   */
  preSessionCsrf?: boolean;
  /** Corpo maior que 1 MB em stream (upload de backup). */
  streamingBody?: boolean;
  /** Sujeita às faixas de IP do painel (FR-010a). Padrão: sim; `false` para o site público e o health. */
  ipRestricted?: boolean;
  /** Responde durante a manutenção (padrão: não, `503`). Só o health, que não toca no banco fechado. */
  duringMaintenance?: boolean;
  /**
   * Fase 002: limite do corpo em bytes no lugar do padrão de 1 MB (ex.: 1,25 MiB na gravação de
   * documento). Acima dele, `413 payload_too_large`. Não combina com `streamingBody`.
   */
  bodyLimitBytes?: number;
  /**
   * Fase 002: canais de sessão aceitos. Padrão `["panel"]`; nas rotas `{ public: true }`,
   * `["panel", "site"]`. Sessão de canal não aceito conta como ausente (`401` ou "sem sessão").
   */
  sessionChannels?: SessionChannel[];
}

// ---------------------------------------------------------------- arquivos públicos

/** Cache de um arquivo público: longo e imutável, ou nenhum (com `Vary: Cookie`). */
export type PublicCache = "immutable" | "no-store";

/**
 * Arquivos servidos pelo núcleo fora de `/api` (fase 002; contracts/api.md, "Arquivos públicos
 * fora de `/api`"). O núcleo valida o nome, resolve a sessão do cookie e aplica os cabeçalhos
 * fixos; a decisão de acesso é do módulo (`null` = `404`).
 */
export type PublicFileMount =
  | {
      /** Ex.: "/media/<módulo>" (fora de /api). */
      mount: string;
      /** Nome aceito; o resto é `404`. */
      namePattern: RegExp;
      kind: "dir";
      /** Relativo a data/, ex.: "uploads/<módulo>". Só arquivos regulares, sem seguir links. */
      dir: string;
      /**
       * Decide o acesso (`null` = `404`). Pode ser assíncrono: a decisão pode depender das
       * permissões da sessão (`ctx.authz`), que são lidas de forma assíncrona.
       */
      lookup(
        name: string,
        session: SessionInfo | null,
      ):
        | { contentType: string; cache: PublicCache }
        | null
        | Promise<{ contentType: string; cache: PublicCache } | null>;
    }
  | {
      /** Ex.: "/<módulo>-css". */
      mount: string;
      namePattern: RegExp;
      kind: "generated";
      produce(
        name: string,
        session: SessionInfo | null,
      ): { body: string | Uint8Array; contentType: string; cache: PublicCache } | null;
    };

/** `PublicFileMount` registrado, com o módulo que o declarou. */
export type RegisteredPublicFiles = PublicFileMount & { module: string };

export type RouteHandler = (c: Context<AppEnv>) => Response | Promise<Response>;

export interface RouteDefinition extends RouteOptions {
  module: string;
  method: HttpMethod;
  /** Relativo a /api/v1, ex.: "/users/:id" */
  path: string;
  handler: RouteHandler;
}

export interface Router {
  get(path: string, opts: RouteOptions, handler: RouteHandler): void;
  post(path: string, opts: RouteOptions, handler: RouteHandler): void;
  put(path: string, opts: RouteOptions, handler: RouteHandler): void;
  patch(path: string, opts: RouteOptions, handler: RouteHandler): void;
  delete(path: string, opts: RouteOptions, handler: RouteHandler): void;
}

// ---------------------------------------------------------------- jobs

export interface JobDefinition {
  id: string;
  /** Horário local diário "HH:MM", ou função lida a cada agendamento (null = desativado). */
  dailyAt: string | (() => string | null);
  /** `signal` é abortado quando o servidor está encerrando: esperas longas devem desistir. */
  run(signal: AbortSignal): Promise<void> | void;
}

// ---------------------------------------------------------------- módulo

export interface ServerModule {
  name: string;
  migrations: Migration[];
  resources?: ResourceDefinition[];
  services?(ctx: CoreContext): object;
  /** Chamado após serviços e providers, antes das rotas (ex.: sincronizar recursos). */
  onBoot?(ctx: CoreContext): void | Promise<void>;
  routes?(router: Router, ctx: CoreContext): void;
  jobs?(ctx: CoreContext): JobDefinition[];
  backup?: {
    /** Diretórios relativos a data/ incluídos no backup e trocados na restauração. */
    paths?: string[];
    /** Passo 5 da restauração (backup-format.md): só tabelas do próprio módulo. */
    onRestore?(staged: DatabaseSync, current: DatabaseSync, info: RestoreInfo): void;
  };
  providers?(ctx: CoreContext): Partial<CoreProviders>;
  /**
   * Fase 002: arquivos servidos fora de /api (ver `PublicFileMount`). Aceita também uma função
   * do contexto, chamada no boot depois do `onBoot`, para `lookup`/`produce` usarem `ctx.db`.
   */
  publicFiles?: PublicFileMount[] | ((ctx: CoreContext) => PublicFileMount[]);
}

/** Dados autenticados do backup sendo restaurado (header verificado pelo `keyCheck`). */
export interface RestoreInfo {
  /** Instante em que o snapshot do banco foi concluído. */
  snapshotAt: string;
}

export interface ResourceRegistry {
  get(id: string): ResourceDefinition | undefined;
  all(): ResourceDefinition[];
}

/** Quem faz a requisição, do ponto de vista das permissões. */
export interface Principal {
  isAdmin: boolean;
  grants: Grant[];
}

export interface Authz {
  /** Permissões de quem faz a requisição (lidas uma vez por requisição). */
  principal(user: AuthUser): Promise<Principal>;
  /** Lança 403 (auditado) se o usuário não tiver a ação em nenhum alcance. */
  check(session: SessionInfo, resource: string, action: Action, ip?: string): Promise<void>;
  /** Restrição a aplicar no WHERE do repositório. */
  filter(
    user: AuthUser,
    resource: string,
    action: Action,
  ): Promise<{ all: true } | { all: false; ownerId?: number; areaIds?: number[]; none?: boolean }>;
}

export interface CoreContext {
  db: DbHandle;
  config: Config;
  logger: Logger;
  clock: () => Date;
  /** Disponível após o boot (todos os módulos registrados). */
  readonly providers: CoreProviders;
  audit: AuditSink;
  resources: ResourceRegistry;
  authz: Authz;
  /** Serviços de outros módulos, por nome do módulo. */
  service<T = unknown>(module: string): T;
  maintenance: MaintenanceState;
  /** Visão da plataforma para backup e restauração (todos os módulos, caminhos, jobs). */
  platform: PlatformControl;
}

export interface PlatformControl {
  /** Módulos na ordem de boot (migrações e ganchos `backup.onRestore`). */
  modules(): readonly ServerModule[];
  /** União dos `backup.paths` declarados (diretórios relativos a data/). */
  backupPaths(): readonly string[];
  /** Pausa e retoma os jobs agendados (sem efeito antes de o agendador subir). */
  pauseJobs(): void;
  resumeJobs(): void;
  /** Recalcula os horários dos jobs (ex.: depois de mudar o horário do backup). */
  rescheduleJobs(): void;
  /**
   * Deixa o sistema quieto para mexer no banco e nos arquivos: entra em manutenção (cancela os
   * streams em andamento), pausa os jobs e espera as requisições terminarem. `idle` é falso se o
   * prazo acabou antes; `release()` (idempotente) sai da manutenção e retoma os jobs.
   */
  quiesce(reason: string, drainMs: number): Promise<{ idle: boolean; release(): void }>;
}

export interface MaintenanceState {
  readonly active: boolean;
  enter(reason: string): void;
  leave(): void;
  /** Requisições em andamento (fora o health). */
  readonly inflight: number;
  /** Espera as requisições em andamento terminarem; `false` se o prazo acabar antes. */
  waitIdle(timeoutMs: number): Promise<boolean>;
  /** Uso interno do middleware. */
  track(delta: 1 | -1): void;
  /** Registra o que cancelar ao entrar em manutenção (streams em andamento); devolve o "desfazer". */
  onEnter(abort: () => void): () => void;
}

// ---------------------------------------------------------------- Hono

export interface AppVariables {
  requestId: string;
  ip: string;
  session: SessionInfo | null;
  logger: Logger;
  /** Rota casada (definida pela guarda), para o tratador de erros auditar recusas do serviço. */
  route?: RouteDefinition;
}

export interface AppEnv {
  Variables: AppVariables;
}
