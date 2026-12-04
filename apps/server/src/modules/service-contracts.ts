// Interfaces dos serviços que um módulo expõe aos outros via `ctx.service(nome)`.
// Módulos importam daqui apenas tipos; nunca o código de outro módulo (Constituição III).

import type { SettingKey, SettingValue } from "@nexhub/shared";
import type { AuthUser } from "../core/modules/types.ts";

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
}

export interface SessionService {
  create(
    userId: number,
    meta: { ip: string; userAgent: string },
  ): {
    token: string;
    sessionId: string;
    csrfToken: string;
    maxAgeSeconds: number;
  };
  destroy(sessionId: string): void;
  /** Encerra as sessões do usuário, exceto a indicada. */
  invalidateUser(userId: number, exceptSessionId?: string): number;
  invalidateAll(): number;
  /** Apaga o bloqueio e as falhas de login da conta (recuperação local). */
  unlockUser(username: string): void;
}
