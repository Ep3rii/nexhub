import { z } from "zod";
import { ptBR } from "zod/locales";

/**
 * Textos e formatos em pt-BR (T111), compartilhados pelo servidor e pelo navegador.
 *
 * - Mensagens de validação: os esquemas com texto próprio continuam com ele; nos demais, os erros
 *   comuns ganham uma frase curta e amigável e o resto usa a tradução pt-BR do Zod (nunca inglês).
 * - Datas, horas e tamanhos de arquivo no formato brasileiro.
 */

type Issue = z.core.$ZodRawIssue;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Mensagem amigável para os erros mais comuns; `undefined` = usar a tradução do Zod. */
export function friendlyIssue(issue: Issue): string | undefined {
  const i = issue as Issue & Record<string, unknown>;
  switch (i.code) {
    case "invalid_type":
      if (i.input === undefined || i.input === null) return "Preencha este campo.";
      if (i.expected === "number" || i.expected === "int") return "Informe um número.";
      if (i.expected === "boolean") return "Escolha sim ou não.";
      return "Valor inválido.";
    case "too_small": {
      const min = Number(i.minimum);
      if (i.origin === "string")
        return min <= 1 ? "Preencha este campo." : `Use no mínimo ${plural(min, "caractere", "caracteres")}.`;
      if (i.origin === "number") return `Informe um número a partir de ${min.toLocaleString("pt-BR")}.`;
      if (i.origin === "array")
        return min <= 1 ? "Escolha ao menos um item." : `Escolha ao menos ${min} itens.`;
      return undefined;
    }
    case "too_big": {
      const max = Number(i.maximum);
      if (i.origin === "string") return `Use no máximo ${plural(max, "caractere", "caracteres")}.`;
      if (i.origin === "number") return `Informe um número até ${max.toLocaleString("pt-BR")}.`;
      if (i.origin === "array") return `Escolha no máximo ${max} itens.`;
      return undefined;
    }
    case "invalid_format":
      if (i.format === "email") return "E-mail inválido.";
      if (i.format === "datetime" || i.format === "date") return "Data inválida.";
      return "Formato inválido.";
    case "invalid_value":
      return "Escolha uma das opções.";
    case "unrecognized_keys":
      return "Campos não reconhecidos.";
    default:
      return undefined;
  }
}

const locale = ptBR();
z.config({
  ...locale,
  customError: friendlyIssue,
});

// ---------------------------------------------------------------- formatos

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const dateOnly = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" });

/** "02/12/2026, 14:30" no fuso do navegador/servidor; `vazio` quando não há data. */
export function formatDateTime(iso: string | null | undefined, vazio = "Nunca"): string {
  if (!iso) return vazio;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? vazio : dateTime.format(d);
}

export function formatDate(iso: string | null | undefined, vazio = "—"): string {
  if (!iso) return vazio;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? vazio : dateOnly.format(d);
}

/** "512 KB", "3,0 MB", "1,25 GB". */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2).replace(".", ",")} GB`;
}
