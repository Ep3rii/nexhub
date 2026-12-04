import { useCallback, useState } from "react";
import { useToast } from "../../ui/index.ts";
import { describeError } from "../api/client.ts";
import { useSession } from "../session.tsx";

/**
 * "Sair" com tratamento de erro: se o servidor não confirmar (sem rede, manutenção), a sessão
 * continua na tela, um aviso explica e o botão volta a funcionar para tentar de novo.
 */
export function useLogout() {
  const { logout } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    setBusy(true);
    try {
      await logout();
    } catch (err) {
      const { message, reference } = describeError(err);
      toast({
        title: "Não foi possível sair",
        description: `${message} Tente de novo.${reference ? ` Código de referência: ${reference}.` : ""}`,
        variant: "error",
      });
      setBusy(false);
      return;
    }
    // com sucesso a casca troca para o login e este botão some
  }, [logout, toast]);

  return { busy, logout: run };
}
