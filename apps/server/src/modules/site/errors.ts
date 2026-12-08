import type { ErrorBody } from "@nexhub/shared";
import type { ThemeDoc } from "@nexhub/shared/site/theme";
import { AppError } from "../../core/http/errors.ts";
import type { ContentFailure, ContentIssue } from "./content.ts";

/** Tema publicado atual, devolvido quando o editor tem outro (research R25). */
export interface ThemeRef {
  versionId: number;
  doc: ThemeDoc;
}

const MESSAGES: Record<ContentFailure["reason"], string> = {
  content_invalid: "O conteúdo tem blocos ou valores inválidos.",
  content_limits: "O conteúdo passou dos limites permitidos.",
  section_root: "A seção salva precisa ter exatamente uma seção na raiz.",
  contrast_insufficient: "Há texto com contraste insuficiente.",
  contrast_image_overlay: "Há texto sobre imagem de fundo sem véu.",
};

/**
 * Recusa de conteúdo (`400 validation` com `content_invalid`, `content_limits`, `section_root`,
 * `contrast_insufficient` ou `contrast_image_overlay`; contracts/api.md, "`reason` novos"). Ao
 * contrário dos erros da 001, `fields` é uma **lista** com o caminho do nó (SC-007) e, no
 * contraste, a medição (`ratio`, `minimum`, `foreground`, `background`). Com `theme`, a resposta
 * leva o tema publicado atual (research R25).
 */
export class SiteContentError extends AppError {
  readonly issues: ContentIssue[];
  readonly theme: ThemeRef | undefined;

  constructor(failure: ContentFailure, theme?: ThemeRef) {
    super("validation", { reason: failure.reason, message: MESSAGES[failure.reason] });
    this.name = "SiteContentError";
    this.issues = failure.fields;
    this.theme = theme;
  }

  override toBody(ref: string): ErrorBody {
    const body = super.toBody(ref);
    // `fields` em lista (contracts/api.md); o tipo `ErrorBody` da 001 só conhece o mapa
    const error = {
      ...body.error,
      fields: this.issues,
      ...(this.theme ? { theme: this.theme } : {}),
    };
    return { error } as unknown as ErrorBody;
  }
}
