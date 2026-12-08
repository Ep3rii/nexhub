// Interfaces dos serviços que um módulo expõe aos outros via `ctx.service(nome)`.
// Módulos importam daqui apenas tipos; nunca o código de outro módulo (Constituição III).

import type { SettingKey, SettingValue } from "@nexhub/shared";
import type { DocNode, DocScope } from "@nexhub/shared/site/doc";
import type { AuthUser, SessionChannel } from "../core/modules/types.ts";

export interface SettingsService {
  /** Valor atual (ou padrão) e versão; versão 0 = nunca gravado e sem padrão. */
  get<K extends SettingKey>(key: K): { value: SettingValue<K>; version: number };
  /** Valor, ou `undefined` se a chave não tem valor nem padrão. */
  tryGet<K extends SettingKey>(key: K): SettingValue<K> | undefined;
  /**
   * Grava com controle otimista: `expectedVersion` divergente → `409 conflict/version_mismatch`.
   * `updatedBy` nulo quando a gravação vem do instalador.
   */
  set<K extends SettingKey>(
    key: K,
    value: SettingValue<K>,
    opts?: { expectedVersion?: number; updatedBy?: number | null },
  ): number;
}

export interface UserForLogin {
  id: number;
  username: string;
  status: "active" | "disabled";
  passwordHash: string;
}

export interface CreateUserInput {
  username: string;
  displayName: string;
  email?: string | null;
  roleId: number;
  password: string;
  mustChangePassword?: boolean;
}

export interface AccessService {
  createUser(input: CreateUserInput): Promise<{ id: number }>;
  /** Só usuários ativos, com perfil e `mustChangePassword`; `null` caso contrário. */
  getAuthUser(id: number): AuthUser | null;
  findForLogin(username: string): UserForLogin | null;
  setPassword(id: number, passwordHash: string, opts: { mustChange: boolean }): void;
  /** Gera senha temporária, grava o hash e marca troca obrigatória. Devolve a senha uma vez. */
  resetTemporaryPassword(id: number): Promise<string>;
  recordLogin(id: number): void;
  /** Id do perfil de sistema "Administrador". */
  adminRoleId(): number;
  /** Administradores ativos; o bootstrap só cria o primeiro quando não há nenhum. */
  countActiveAdmins(): number;
  /** Fase 002: a área existe (ativa ou não). Para `site`/`directory` não lerem `access_areas`. */
  areaExists(id: number): boolean;
  /** Fase 002: áreas ativas, em ordem de nome (seletores de área do painel). */
  listActiveAreas(): Array<{ id: number; name: string }>;
  /**
   * Fase 002: nomes de exibição por id, **inclusive de usuários desativados** (autoria e
   * histórico continuam legíveis). Ids inexistentes ficam de fora do mapa.
   */
  displayNames(ids: number[]): Map<number, string>;
}

export interface SessionService {
  create(
    userId: number,
    /** `channel` padrão `"panel"`; o login do site cria sessões `"site"` (fase 002). */
    meta: { ip: string; userAgent: string; channel?: SessionChannel },
  ): {
    token: string;
    sessionId: string;
    csrfToken: string;
    maxAgeSeconds: number;
  };
  destroy(sessionId: string): void;
  /**
   * Encerra as sessões do usuário, exceto a indicada. Com `channel`, só as desse canal (a troca
   * de senha pelo site encerra as outras sessões `site` e mantém as `panel`; fase 002).
   */
  invalidateUser(userId: number, exceptSessionId?: string, channel?: SessionChannel): number;
  invalidateAll(): number;
  /** Apaga o bloqueio e as falhas de login da conta, no painel e no site (recuperação local). */
  unlockUser(username: string): void;
  /**
   * Fase 002 (research R15): um módulo de produto declara, no `onBoot`, um provedor de "há
   * demanda de login no site". O `auth` não conhece quem registra.
   */
  registerPublicLoginDemand(provider: () => boolean): void;
  /** `true` se algum provedor declarou demanda (`loginAvailable` e o login do site). */
  publicLoginAvailable(): boolean;
}

/** Dados do nó passados ao validador de bloco registrado no `site`. */
export interface SiteBlockValidatorInfo {
  /** Caminho do nó no documento (ex.: `nodes[0].children[1].children[0]`). */
  path: string;
  scope: DocScope;
  /** Gravação do rascunho ou publicação. */
  level: "draft" | "publish";
}

/**
 * Recusa de um validador: `null`/`undefined` = aceito; mensagem única ou lista de campos
 * (relativos ao nó, ex.: `props.categoryIds`). A recusa vira `content_invalid` com o caminho do nó.
 */
export type SiteBlockValidatorResult = null | undefined | string | Array<{ field?: string; message: string }>;

export type SiteBlockValidator = (
  node: DocNode,
  info: SiteBlockValidatorInfo,
) => SiteBlockValidatorResult | Promise<SiteBlockValidatorResult>;

/**
 * Fase 002 (contracts/blocks.md, "Registrar blocos de fases futuras"): outro módulo valida a
 * configuração dos próprios blocos sem o `site` depender dele (ex.: o `directory` registra o
 * validador do bloco `Directory` no `onBoot`). Tipo fora da lista fechada de blocos → erro.
 */
export interface SiteService {
  registerBlockValidator(type: string, fn: SiteBlockValidator): void;
}
