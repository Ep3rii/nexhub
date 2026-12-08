import { generateNodeCss, generateThemeCss, StylesheetLimitError } from "@nexhub/shared/site/style/generate";

/**
 * Folhas da pré-visualização (T091; research R3, R4): tema, cabeçalho, rodapé e corpo gerados no
 * navegador pelo **mesmo gerador puro** do servidor, para a prévia exibir o que o site exibirá.
 * O resultado vai num único `<style nonce>` (PreviewStyles.tsx); nada de `style` inline.
 *
 * As entradas vêm da resposta de `POST /site/preview` (documentos já validados e resolvidos pelo
 * servidor); o gerador ainda assim só emite a gramática fechada dele e descarta o resto.
 */

export interface PreviewSheets {
  theme: unknown;
  header: unknown;
  footer: unknown;
  /** Corpo exibido: documento `page` ou `section` (seção salva é exibida como página). */
  body: unknown;
}

export interface PreviewCss {
  css: string;
  /** Alguma folha passou do limite do gerador (não acontece com documentos válidos). */
  tooLarge: boolean;
}

const scopeOf = (doc: unknown): "page" | "section" =>
  typeof doc === "object" && doc !== null && (doc as { scope?: unknown }).scope === "section"
    ? "section"
    : "page";

/** Junta as quatro folhas; uma folha acima do limite fica de fora e marca `tooLarge`. */
export function previewCss({ theme, header, footer, body }: PreviewSheets): PreviewCss {
  let tooLarge = false;
  const safe = (gen: () => string): string => {
    try {
      return gen();
    } catch (err) {
      if (err instanceof StylesheetLimitError) {
        tooLarge = true;
        return "";
      }
      throw err;
    }
  };
  const css = [
    safe(() => generateThemeCss(theme)),
    safe(() => generateNodeCss(header, "header")),
    safe(() => generateNodeCss(footer, "footer")),
    safe(() => generateNodeCss(body, scopeOf(body))),
  ].join("");
  return { css, tooLarge };
}
