import { ApiError, describeError } from "../../../api/client.ts";
import { UnreadableFileError } from "./UnreadableFileError.ts";

export type ImportActivity = "checking" | "importing";

export interface ImportFailure {
  title: string;
  message: string;
  /** Detalhes por coluna enviados pelo servidor (`fields`). */
  details: string[];
  reference: string | undefined;
  /** Conferir de novo pode resolver. */
  canRecheck: boolean;
}

const TITLES: Record<ImportActivity, string> = {
  checking: "Não foi possível conferir a planilha",
  importing: "Nada foi importado",
};

/** Sem uma recusa clara do servidor, a gravação pode ter acontecido antes de a resposta se perder. */
function isOutcomeUnknown(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return err.status < 400 || err.status >= 500;
}

function refusalMessage(err: ApiError): string {
  if (err.reason === "plan_changed") {
    return "O diretório ou o arquivo mudou depois da conferência. Confira a planilha de novo para ver o que será importado agora.";
  }
  if (err.status === 403 && !err.reason) {
    return "Seu perfil não tem permissão para criar ou editar os itens desta planilha. Peça o acesso a um administrador.";
  }
  return err.message;
}

/** No cabeçalho inválido, a mensagem do servidor já traz os campos: só entra o que falta nela. */
function fieldDetails({ fields, message }: ApiError): string[] {
  return Object.entries(fields ?? {})
    .filter(([, detail]) => !message.includes(detail))
    .map(([column, detail]) => `${column}: ${detail}`);
}

export function describeImportFailure(err: unknown, activity: ImportActivity): ImportFailure {
  const { message, reference } = describeError(err);
  const failure: ImportFailure = {
    title: TITLES[activity],
    message,
    details: [],
    reference,
    canRecheck: false,
  };
  if (err instanceof UnreadableFileError) {
    return {
      ...failure,
      message: "O arquivo mudou ou saiu do lugar depois de escolhido. Escolha o arquivo de novo.",
    };
  }
  if (activity === "importing" && isOutcomeUnknown(err)) {
    return {
      ...failure,
      title: "Não foi possível confirmar a importação",
      message: `${message} Confira a planilha de novo: se a importação foi gravada, os itens aparecem como "Sem mudança".`,
      canRecheck: true,
    };
  }
  if (!(err instanceof ApiError)) return failure;
  return {
    ...failure,
    message: refusalMessage(err),
    details: fieldDetails(err),
    canRecheck: err.reason === "plan_changed",
  };
}
