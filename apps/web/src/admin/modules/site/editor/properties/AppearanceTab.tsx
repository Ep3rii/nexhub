import type { DocNode } from "@nexhub/shared/site/doc";
import type { Palette } from "@nexhub/shared/site/style/contrast";
import type { Color, StyleSpec } from "@nexhub/shared/site/style/style";
import {
  BG_FITS,
  BG_POSITIONS,
  BORDER_WIDTHS,
  OVERLAY_OPACITIES,
  RADII,
  SHADOWS,
  type Space,
  TEXT_ALIGNS,
  TEXT_SIZES,
} from "@nexhub/shared/site/style/tokens";
import type { ReactNode } from "react";
import { ColorInput } from "../fields/Color.tsx";
import { ImageInput } from "../fields/Image.tsx";
import { SelectInput } from "../fields/Select.tsx";
import { SpacingInput } from "../fields/Spacing.tsx";
import type { FieldResult, SelectChoice } from "../fields/types.ts";
import { useEditor } from "../model/EditorModel.tsx";
import { contrastFor, entryLabel, getIn, setStyleAt, toFieldResult } from "./helpers.ts";

/**
 * Aba "Aparência" (T087; FR-010; contracts/blocks.md, "Estilo"): fundo (cor ou imagem com véu),
 * cor, tamanho e alinhamento do texto, espaçamentos, borda, cantos e sombra. Cada alteração é um
 * comando `updateStyle` com o `style` inteiro; o modelo recusa o que deixaria algum texto do nó
 * ou dos descendentes abaixo do contraste mínimo, e o campo mostra o motivo sem aplicar a cor.
 */

const DEFAULT = "";

export const TEXT_SIZE_LABELS: Record<(typeof TEXT_SIZES)[number], string> = {
  sm: "Pequeno",
  base: "Normal",
  lg: "Grande",
  xl: "Muito grande",
  "2xl": "Título",
  "3xl": "Título grande",
};
const ALIGN_LABELS: Record<(typeof TEXT_ALIGNS)[number], string> = {
  start: "À esquerda",
  center: "Centralizado",
  end: "À direita",
};
const RADIUS_LABELS: Record<(typeof RADII)[number], string> = {
  none: "Retos",
  sm: "Levemente arredondados",
  md: "Arredondados",
  lg: "Bem arredondados",
  xl: "Muito arredondados",
  full: "Totalmente arredondados",
};
const SHADOW_LABELS: Record<(typeof SHADOWS)[number], string> = {
  none: "Sem sombra",
  sm: "Leve",
  md: "Média",
  lg: "Forte",
};
const BORDER_LABELS: Record<(typeof BORDER_WIDTHS)[number], string> = {
  "1": "Fina (1 px)",
  "2": "Média (2 px)",
  "4": "Grossa (4 px)",
};
const FIT_LABELS: Record<(typeof BG_FITS)[number], string> = {
  cover: "Cobrir toda a área (pode cortar)",
  contain: "Mostrar a imagem inteira",
};
const POSITION_LABELS: Record<(typeof BG_POSITIONS)[number], string> = {
  center: "Centro",
  top: "Topo",
  bottom: "Base",
};

/** Véu padrão ao escolher uma imagem de fundo: texto por cima continua legível (P18). */
export const DEFAULT_OVERLAY = Object.freeze({ color: { token: "black" } as Color, opacity: 75 as const });

type BgImage = NonNullable<NonNullable<StyleSpec["bg"]>["image"]>;

/** Imagem de fundo nova (ou trocada): mantém ajuste, posição e véu; a primeira já vem com véu. */
function backgroundImage(imageId: number, current: BgImage | undefined): BgImage {
  const out: BgImage = { imageId, fit: current?.fit ?? "cover", position: current?.position ?? "center" };
  const overlay = current ? current.overlay : { ...DEFAULT_OVERLAY };
  if (overlay) out.overlay = overlay;
  return out;
}

const withDefault = <T extends string>(values: readonly T[], labels: Record<T, string>): SelectChoice[] => [
  { value: DEFAULT, label: "Padrão" },
  ...values.map((v) => ({ value: v, label: labels[v] })),
];

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3 border-t border-ink-200 pt-3">
      <legend className="pr-2 text-sm font-semibold text-ink-900">{title}</legend>
      {children}
    </fieldset>
  );
}

export function AppearanceTab({ node, palette }: { node: DocNode; palette: Palette }) {
  const { state, index, run } = useEditor();
  const style = node.style;
  const contrast = contrastFor(state.doc, node, palette, index);
  const nodeLabel = (e: { id: string }) => entryLabel(e, index);

  const update = (next: StyleSpec | undefined, field: string): FieldResult =>
    toFieldResult(run({ type: "updateStyle", id: node.id, style: next, field }));
  const set = (path: readonly string[], value: unknown): FieldResult =>
    update(setStyleAt(style, path, value), path.join("."));
  const str = (path: readonly string[]) => {
    const v = getIn(style, path);
    return typeof v === "string" ? v : DEFAULT;
  };
  const color = (path: readonly string[]) => getIn(style, path) as Color | undefined;
  const orUndef = (v: string) => (v === DEFAULT ? undefined : v);

  const bgImage = style?.bg?.image;
  const overlay = bgImage?.overlay;

  return (
    <div className="flex flex-col gap-4">
      <Group title="Fundo">
        <ColorInput
          label="Cor de fundo"
          noneLabel="Sem cor"
          palette={palette}
          value={color(["bg", "color"])}
          contrast={bgImage ? null : contrast}
          nodeLabel={nodeLabel}
          onChange={(c) => set(["bg", "color"], c)}
          onUseAutoText={(c) =>
            update(
              setStyleAt(setStyleAt(style, ["bg", "color"], c), ["text", "color"], undefined),
              "bg.color",
            )
          }
        />
        <ImageInput
          label="Imagem de fundo"
          optional
          value={bgImage?.imageId ?? null}
          onChange={(id) => set(["bg", "image"], id === null ? undefined : backgroundImage(id, bgImage))}
        />
        {bgImage && (
          <>
            <SelectInput
              label="Ajuste da imagem"
              options={BG_FITS.map((v) => ({ value: v, label: FIT_LABELS[v] }))}
              value={bgImage.fit}
              onChange={(v) => set(["bg", "image", "fit"], v)}
            />
            <SelectInput
              label="Posição da imagem"
              options={BG_POSITIONS.map((v) => ({ value: v, label: POSITION_LABELS[v] }))}
              value={bgImage.position}
              onChange={(v) => set(["bg", "image", "position"], v)}
            />
            <SelectInput
              label="Véu sobre a imagem"
              hint="O véu é obrigatório quando há texto sobre a imagem."
              options={[
                { value: DEFAULT, label: "Sem véu" },
                ...OVERLAY_OPACITIES.map((o) => ({ value: String(o), label: `${o} % de opacidade` })),
              ]}
              value={overlay ? String(overlay.opacity) : DEFAULT}
              onChange={(v) =>
                set(
                  ["bg", "image", "overlay"],
                  v === DEFAULT
                    ? undefined
                    : { color: overlay?.color ?? DEFAULT_OVERLAY.color, opacity: Number(v) },
                )
              }
            />
            {overlay && (
              <ColorInput
                label="Cor do véu"
                palette={palette}
                value={overlay.color}
                contrast={contrast}
                nodeLabel={nodeLabel}
                onChange={(c) => set(["bg", "image", "overlay", "color"], c ?? DEFAULT_OVERLAY.color)}
                onUseAutoText={(c) =>
                  update(
                    setStyleAt(
                      setStyleAt(style, ["bg", "image", "overlay", "color"], c ?? DEFAULT_OVERLAY.color),
                      ["text", "color"],
                      undefined,
                    ),
                    "bg.image.overlay.color",
                  )
                }
              />
            )}
          </>
        )}
      </Group>

      <Group title="Texto">
        <ColorInput
          label="Cor do texto"
          noneLabel="Automática"
          hint="Automática: branco ou preto, o que tiver mais contraste com o fundo."
          palette={palette}
          value={color(["text", "color"])}
          contrast={contrast}
          nodeLabel={nodeLabel}
          onChange={(c) => set(["text", "color"], c)}
          onUseAutoText={() => set(["text", "color"], undefined)}
        />
        <SelectInput
          label="Tamanho do texto"
          options={withDefault(TEXT_SIZES, TEXT_SIZE_LABELS)}
          value={str(["text", "size"])}
          onChange={(v) => set(["text", "size"], orUndef(v))}
        />
        <SelectInput
          label="Alinhamento"
          options={withDefault(TEXT_ALIGNS, ALIGN_LABELS)}
          value={str(["text", "align"])}
          onChange={(v) => set(["text", "align"], orUndef(v))}
        />
      </Group>

      <Group title="Espaçamento">
        <SpacingInput
          label="Espaço interno acima e abaixo"
          allowDefault
          value={style?.padding?.y}
          onChange={(v: Space | undefined) => set(["padding", "y"], v)}
        />
        <SpacingInput
          label="Espaço interno nas laterais"
          allowDefault
          value={style?.padding?.x}
          onChange={(v: Space | undefined) => set(["padding", "x"], v)}
        />
        <SpacingInput
          label="Margem acima"
          allowDefault
          value={style?.margin?.top}
          onChange={(v: Space | undefined) => set(["margin", "top"], v)}
        />
        <SpacingInput
          label="Margem abaixo"
          allowDefault
          value={style?.margin?.bottom}
          onChange={(v: Space | undefined) => set(["margin", "bottom"], v)}
        />
      </Group>

      <Group title="Borda, cantos e sombra">
        <SelectInput
          label="Borda"
          options={[
            { value: DEFAULT, label: "Sem borda" },
            ...BORDER_WIDTHS.map((w) => ({ value: w, label: BORDER_LABELS[w] })),
          ]}
          value={style?.border?.width ?? DEFAULT}
          onChange={(v) =>
            set(
              ["border"],
              v === DEFAULT ? undefined : { width: v, color: style?.border?.color ?? { token: "text" } },
            )
          }
        />
        {style?.border && (
          <ColorInput
            label="Cor da borda"
            palette={palette}
            value={style.border.color}
            onChange={(c) => set(["border", "color"], c ?? { token: "text" })}
          />
        )}
        <SelectInput
          label="Cantos"
          options={withDefault(RADII, RADIUS_LABELS)}
          value={str(["radius"])}
          onChange={(v) => set(["radius"], orUndef(v))}
        />
        <SelectInput
          label="Sombra"
          options={withDefault(SHADOWS, SHADOW_LABELS)}
          value={str(["shadow"])}
          onChange={(v) => set(["shadow"], orUndef(v))}
        />
      </Group>
    </div>
  );
}
