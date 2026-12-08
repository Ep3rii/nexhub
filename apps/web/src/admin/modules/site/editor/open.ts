import type { Doc, DocScope } from "@nexhub/shared/site/doc";
import { type MigrateOptions, migrateDoc, type NewerType } from "@nexhub/shared/site/migrations";
import { type EditorText, editorText } from "./i18n.ts";

/**
 * Abertura de um documento no editor (T090; FR-013; contracts/blocks.md, "Versões de formato e
 * migrações"). O servidor já entrega o rascunho migrado (`GET /site/pages/:id`); o editor repete a
 * conversão ao abrir porque o documento também pode vir da cópia local do navegador
 * (`draft-storage.ts`), guardada antes de uma atualização do Nexhub. A conversão é pura e só vale
 * na memória: o documento só é regravado no formato atual no próximo salvamento.
 *
 * Um tipo gravado numa versão **maior** que a conhecida (backup de uma instalação mais nova)
 * recusa a edição com mensagem; um documento sem o formato esperado também.
 */

export type OpenedDoc =
  | { ok: true; doc: Doc; migrated: boolean }
  | {
      ok: false;
      kind: "newer" | "invalid";
      /** Título da mensagem. */
      title: string;
      /** Explicação e um item por problema, em pt-BR. */
      lines: string[];
      newer: NewerType[];
    };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function invalid(T: EditorText, lines: string[]): OpenedDoc {
  return { ok: false, kind: "invalid", title: T.invalidDoc, lines, newer: [] };
}

/** Converte `raw` ao formato atual para editar no escopo `scope` (padrão `page`). */
export function openDoc(raw: unknown, scope: DocScope = "page", opts: MigrateOptions = {}): OpenedDoc {
  const T = editorText(scope);
  if (!isObject(raw) || raw.format !== 1 || !isObject(raw.types) || !Array.isArray(raw.nodes))
    return invalid(T, []);
  if (raw.scope !== scope) return invalid(T, [T.wrongScope]);
  const result = migrateDoc(raw, { ...opts, mode: "edit" });
  if (!result.ok) {
    const lines = result.fields.map((f) => f.message);
    if (result.newer.length > 0)
      return {
        ok: false,
        kind: "newer",
        title: T.newerFormat,
        lines: [T.newerFormatBody, ...lines],
        newer: result.newer,
      };
    return invalid(T, lines);
  }
  return { ok: true, doc: result.doc as Doc, migrated: result.changed };
}
