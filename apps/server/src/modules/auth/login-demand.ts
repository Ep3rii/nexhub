/**
 * Demanda de login no site (research R15): módulos de produto registram, no `onBoot`, um provedor
 * de "há demanda" (o `site`: página publicada "somente com login"; o `directory`: campo com
 * visibilidade `login`). O `auth` não conhece quem registra: a dependência vai do produto para
 * a 001. `available()` é lido a cada requisição, então reflete o estado atual do banco.
 */
export interface LoginDemand {
  register(provider: () => boolean): void;
  available(): boolean;
}

export function createLoginDemand(): LoginDemand {
  const providers: Array<() => boolean> = [];
  return {
    register(provider) {
      if (typeof provider !== "function") throw new Error("Provedor de demanda de login inválido");
      providers.push(provider);
    },
    available() {
      return providers.some((p) => p() === true);
    },
  };
}
