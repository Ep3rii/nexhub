import type { ContrastEntry } from "@nexhub/shared/site/style/contrast";

/**
 * Contrato dos campos do painel de propriedades (T086; research R22, "Painel de propriedades").
 *
 * Os campos são controlados: o valor vem do modelo do editor e cada alteração vira um comando
 * (`updateProps`, `updateStyle`, `updateResponsive`). O comando pode ser recusado (esquema,
 * limites, contraste); nesse caso o campo **não** muda e mostra o motivo em pt-BR. Por isso
 * `onChange` devolve o resultado na hora.
 */

export type FieldResult = { ok: true } | { ok: false; message: string; contrast?: ContrastEntry };

export const FIELD_OK: FieldResult = Object.freeze({ ok: true });

export interface FieldBaseProps<T> {
  label: string;
  value: T;
  onChange: (value: T) => FieldResult;
  hint?: string | undefined;
  disabled?: boolean | undefined;
}

export type SelectChoice = { value: string; label: string; disabled?: boolean };

/**
 * Definição declarativa de um campo das props de um bloco (usada por `editorBlocks`, T088). O
 * `key` é o nome da prop no nível de cima de `props`; um campo `object` agrupa subcampos de uma
 * prop composta (ex.: `Grid.columns`).
 *
 * - `optional`: valor vazio grava a ausência da prop (ex.: título opcional).
 * - `visible(props)`: o campo só aparece quando devolve `true` (ex.: texto alternativo de uma
 *   imagem que não é decorativa).
 * - `effects(value, props)`: outras props alteradas no **mesmo** comando (ex.: marcar a imagem
 *   como decorativa apaga o texto alternativo).
 */
export type FieldDef = FieldCommon &
  (
    | { kind: "text"; max: number; placeholder?: string; inputType?: "text" | "url" | "email" | "tel" }
    | { kind: "textarea"; max: number; rows?: number }
    | { kind: "number"; min: number; max: number }
    | { kind: "select"; options: readonly SelectChoice[] }
    | { kind: "toggle" }
    | { kind: "spacing" }
    | { kind: "link" }
    | { kind: "image"; altKey?: string }
    | { kind: "richtext" }
    | { kind: "table" }
    /** Tipos e categorias do diretório; `kindsKey` é a prop dos tipos, alterada no mesmo comando. */
    | { kind: "categories"; kindsKey: string }
    | {
        kind: "list";
        max: number;
        itemLabel: string;
        itemFields: readonly FieldDef[];
        newItem: () => Record<string, unknown>;
        /** Rótulo do item na lista (ex.: o texto do link), para os botões e o anúncio. */
        describe?: (item: Record<string, unknown>, index: number) => string;
      }
    | { kind: "object"; fields: readonly FieldDef[] }
  );

type FieldCommon = {
  key: string;
  label: string;
  hint?: string;
  optional?: boolean;
  visible?: (props: Record<string, unknown>) => boolean;
  effects?: (value: unknown, props: Record<string, unknown>) => Record<string, unknown>;
};

export type FieldKind = FieldDef["kind"];
