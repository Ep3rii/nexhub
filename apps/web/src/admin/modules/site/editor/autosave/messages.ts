import { formatDateTime, formatTime } from "@nexhub/shared/i18n/format";

/**
 * Textos em pt-BR do salvamento automático e da cópia local (FR-017a, research R25). As horas
 * saem de `format.ts` ("Salvo às 14:32").
 */
export const AUTOSAVE_TEXT = {
  saving: "Salvando…",
  unsaved: "Alterações não salvas",
  saved: "Salvo",
  savedAt: (at: number | Date) => `Salvo às ${formatTime(at)}`,
  conflict:
    "Outra pessoa (ou outra aba) salvou esta página. Recarregue para ver a versão atual; suas alterações ficam guardadas neste navegador.",
  reload: "Recarregar",
  contrast: (n: number) =>
    n === 1
      ? "O tema do site mudou e 1 bloco ficou com contraste insuficiente. Ajuste-o para voltar a salvar."
      : `O tema do site mudou e ${n} blocos ficaram com contraste insuficiente. Ajuste-os para voltar a salvar.`,
  contrastNode: "Contraste insuficiente com o tema atual",
  goToFirst: "Ir para o primeiro",
  goToBlock: "Ir para o bloco",
  confirmRecovered:
    "As alterações recuperadas vão substituir o que outra pessoa salvou depois. O salvamento automático fica parado até você clicar em Salvar para confirmar.",
  error: (message: string) => `Não foi possível salvar automaticamente. ${message}`,
  errorRetry: "Uma nova tentativa será feita em instantes; suas alterações ficam guardadas neste navegador.",
  quota:
    "Não foi possível guardar uma cópia das alterações neste navegador (espaço esgotado). Salve antes de fechar a aba.",
  recoveryTitle: "Alterações não salvas encontradas",
  recoveryBody: (at: number) =>
    `Há alterações deste documento que não foram salvas, guardadas neste navegador em ${formatDateTime(at)}.`,
  recoveryOverwrite:
    "Outra pessoa salvou este documento depois disso. Recuperar vai substituir o que ela salvou, mas só quando você clicar em Salvar.",
  recover: "Recuperar alterações não salvas",
  discard: "Descartar",
} as const;
