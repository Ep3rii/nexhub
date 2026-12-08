import { formatRatio } from "@nexhub/shared/i18n/format";
import { type ContrastEntry, type Palette, resolveColor } from "@nexhub/shared/site/style/contrast";
import type { Color } from "@nexhub/shared/site/style/style";
import { COLOR_TOKENS, type ColorToken } from "@nexhub/shared/site/style/tokens";
import { useId, useState } from "react";
import { Button } from "../../../../../ui/Button.tsx";
import { controlClass } from "../../../../../ui/Field.tsx";
import type { FieldResult } from "./types.ts";

/**
 * Campo de cor (T087; FR-010, D2; research R24, "Contraste na interface").
 *
 * - Paleta do tema como grupo de opções (os oito tokens), mais "Cor personalizada" com o campo
 *   `#RRGGBB` e o seletor nativo (`input type="color"`).
 * - Mostra o contraste atual e o mínimo exigido do texto afetado, em pt-BR ("Contraste 7,5:1; o
 *   mínimo é 4,5:1").
 * - Uma cor que deixaria um texto abaixo do mínimo **não é aplicada** (o modelo recusa o comando):
 *   o campo continua com a cor anterior e explica qual bloco ficaria ilegível. Quando a recusa é
 *   por contraste, oferece "Usar cor de texto automática" (`onUseAutoText`), que aplica a cor e
 *   devolve o texto à cor automática (branco ou preto, o de maior contraste) no mesmo passo.
 *
 * As amostras são `<svg>` com `fill` (atributo de apresentação), sem `style` inline (CSP, R3).
 */

export const COLOR_TOKEN_LABELS: Record<ColorToken, string> = {
  primary: "Principal",
  secondary: "Secundária",
  accent: "Destaque",
  surface: "Fundo",
  "surface-alt": "Fundo alternativo",
  text: "Texto",
  white: "Branco",
  black: "Preto",
};

const HEX_INPUT = /^#[0-9a-fA-F]{6}$/;
const NONE = "none";
const CUSTOM = "custom";

/** Medição de contraste para exibir (atual ou a que recusou a cor). */
export type ContrastInfo = Pick<ContrastEntry, "ratio" | "minimum" | "ok" | "reason"> & {
  /** Bloco medido (ex.: "Texto", "Botão"). */
  nodeLabel: string;
};

export interface ColorInputProps {
  label: string;
  value: Color | undefined;
  palette: Palette;
  onChange: (value: Color | undefined) => FieldResult;
  /** Aplica a cor e volta o texto à cor automática, num único comando. */
  onUseAutoText?: ((value: Color | undefined) => FieldResult) | undefined;
  /** Opção "sem cor" (ex.: "Automática" para o texto, "Sem cor" para o fundo). */
  noneLabel?: string | undefined;
  /** Contraste atual do texto afetado por esta cor (`null` = sem texto para medir). */
  contrast?: ContrastInfo | null | undefined;
  /** Rótulo do bloco de uma medição (para a mensagem de recusa). */
  nodeLabel?: ((entry: ContrastEntry) => string) | undefined;
  hint?: string | undefined;
  disabled?: boolean | undefined;
}

export function contrastText(ratio: number, minimum: number): string {
  return `Contraste ${formatRatio(ratio)}; o mínimo é ${formatRatio(minimum)}`;
}

function Swatch({ hex }: { hex: string | null }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5 shrink-0" focusable="false">
      <rect x="0.5" y="0.5" width="19" height="19" rx="3" fill={hex ?? "#ffffff"} stroke="#646d8c" />
      {hex === null && <line x1="3" y1="17" x2="17" y2="3" stroke="#646d8c" strokeWidth="1.5" />}
    </svg>
  );
}

export function ColorInput({
  label,
  value,
  palette,
  onChange,
  onUseAutoText,
  noneLabel,
  contrast,
  nodeLabel,
  hint,
  disabled,
}: ColorInputProps) {
  const group = useId();
  const hexId = useId();
  const pickerId = useId();
  const currentHex = value && "hex" in value ? value.hex : null;
  const selected = value === undefined ? NONE : "token" in value ? value.token : CUSTOM;
  const [mode, setMode] = useState<string>(selected);
  const [hexDraft, setHexDraft] = useState(currentHex ?? resolveColor(value, palette) ?? "#000000");
  const [refusal, setRefusal] = useState<{
    message: string;
    value: Color | undefined;
    contrast: boolean;
  } | null>(null);
  const [hexError, setHexError] = useState<string | null>(null);

  // acompanha o modelo (desfazer, outro bloco selecionado)
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setMode(selected);
    if (currentHex) setHexDraft(currentHex);
    setRefusal(null);
    setHexError(null);
  }

  const apply = (next: Color | undefined): FieldResult => {
    const r = onChange(next);
    if (r.ok) {
      setRefusal(null);
      return r;
    }
    const where = r.contrast && nodeLabel ? ` no bloco ${nodeLabel(r.contrast)}` : "";
    const message = r.contrast
      ? r.contrast.reason === "contrast_image_overlay"
        ? `Cor não aplicada: o texto${where} ficaria sobre a imagem sem véu.`
        : `Cor não aplicada: ${contrastText(r.contrast.ratio, r.contrast.minimum)}${where}.`
      : `Cor não aplicada: ${r.message}`;
    setRefusal({ message, value: next, contrast: Boolean(r.contrast) });
    return r;
  };

  const applyHex = (text: string) => {
    setHexDraft(text);
    if (!HEX_INPUT.test(text)) {
      setHexError("Use uma cor no formato #RRGGBB.");
      return;
    }
    setHexError(null);
    const hex = text.toLowerCase();
    if (hex !== currentHex) apply({ hex });
  };

  const options: Array<{ key: string; label: string; hex: string | null }> = [
    ...(noneLabel ? [{ key: NONE, label: noneLabel, hex: null }] : []),
    ...COLOR_TOKENS.map((t) => ({ key: t, label: COLOR_TOKEN_LABELS[t], hex: palette[t] })),
  ];

  return (
    <fieldset className="flex flex-col gap-2 rounded-md border border-ink-300 p-3" disabled={disabled}>
      <legend className="px-1 text-sm font-medium text-ink-900">{label}</legend>
      {hint && <p className="text-sm text-ink-700">{hint}</p>}
      <div className="grid grid-cols-2 gap-1">
        {options.map((o) => (
          <label
            key={o.key}
            className="flex min-h-9 items-center gap-2 rounded px-1 text-sm text-ink-900 hover:bg-ink-100"
          >
            <input
              type="radio"
              name={group}
              value={o.key}
              checked={mode === o.key}
              onChange={() => {
                setMode(o.key);
                const r = apply(o.key === NONE ? undefined : { token: o.key as ColorToken });
                if (!r.ok) setMode(selected);
              }}
            />
            <Swatch hex={o.hex} />
            {o.label}
          </label>
        ))}
        <label className="col-span-2 flex min-h-9 items-center gap-2 rounded px-1 text-sm text-ink-900 hover:bg-ink-100">
          <input
            type="radio"
            name={group}
            value={CUSTOM}
            checked={mode === CUSTOM}
            onChange={() => {
              setMode(CUSTOM);
              if (HEX_INPUT.test(hexDraft)) applyHex(hexDraft);
            }}
          />
          <Swatch hex={HEX_INPUT.test(hexDraft) ? hexDraft.toLowerCase() : null} />
          Cor personalizada
        </label>
      </div>
      {mode === CUSTOM && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-1 flex-col gap-1">
            <label htmlFor={hexId} className="text-sm font-medium text-ink-900">
              Código da cor (#RRGGBB)
            </label>
            <input
              id={hexId}
              type="text"
              inputMode="text"
              spellCheck={false}
              maxLength={7}
              value={hexDraft}
              aria-invalid={hexError ? true : undefined}
              aria-describedby={hexError ? `${hexId}-error` : undefined}
              className={controlClass(Boolean(hexError))}
              onChange={(e) => applyHex(e.target.value.trim())}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={pickerId} className="text-sm font-medium text-ink-900">
              Escolher
            </label>
            <input
              id={pickerId}
              type="color"
              value={HEX_INPUT.test(hexDraft) ? hexDraft.toLowerCase() : "#000000"}
              className="h-10 w-14 cursor-pointer rounded-md border border-ink-500 bg-white"
              onChange={(e) => applyHex(e.target.value)}
            />
          </div>
          {hexError && (
            <p id={`${hexId}-error`} className="w-full text-sm font-medium text-red-800">
              {hexError}
            </p>
          )}
        </div>
      )}
      {contrast && (
        <p className={contrast.ok ? "text-sm text-ink-700" : "text-sm font-medium text-red-800"}>
          {contrast.reason === "contrast_image_overlay"
            ? `Texto do bloco ${contrast.nodeLabel} sobre imagem sem véu.`
            : `${contrastText(contrast.ratio, contrast.minimum)} (bloco ${contrast.nodeLabel}).`}
        </p>
      )}
      {refusal && (
        <div role="alert" className="flex flex-col gap-2 rounded-md bg-red-50 p-2">
          <p className="text-sm font-medium text-red-800">{refusal.message}</p>
          {refusal.contrast && onUseAutoText && (
            <div>
              <Button
                variant="secondary"
                onClick={() => {
                  const r = onUseAutoText(refusal.value);
                  if (r.ok) setRefusal(null);
                  else
                    setRefusal({
                      ...refusal,
                      message: r.contrast
                        ? `Mesmo com a cor automática, ${contrastText(r.contrast.ratio, r.contrast.minimum).toLowerCase()}.`
                        : r.message,
                      contrast: false,
                    });
                }}
              >
                Usar cor de texto automática
              </Button>
            </div>
          )}
        </div>
      )}
    </fieldset>
  );
}
