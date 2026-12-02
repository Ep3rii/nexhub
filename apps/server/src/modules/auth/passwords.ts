import { hashPassword, verifyDummy, verifyPassword } from "../../core/crypto/password.ts";

/**
 * Operações de senha usadas pelo login e pela troca de senha. Injetáveis só para os testes
 * (hash rápido, contagem de chamadas, fila cheia); em produção, scrypt pela fila do processo.
 */
export interface AuthPasswords {
  hash(password: string): Promise<string>;
  verify(password: string, stored: string): Promise<{ ok: boolean; needsRehash: boolean }>;
  /** Mesmo custo de uma verificação real, para conta inexistente ou desativada (FR-013). */
  dummy(password: string): Promise<void>;
}

export const scryptPasswords: AuthPasswords = {
  hash: (p) => hashPassword(p),
  verify: (p, stored) => verifyPassword(p, stored),
  dummy: async (p) => {
    await verifyDummy(p);
  },
};
