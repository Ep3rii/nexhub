/**
 * Símbolo da marca Nexhub em SVG (JSX), usado pelo `SiteLogo` quando não há imagem de logo
 * (contracts/blocks.md, "SiteLogo"; caso da semente de T035).
 *
 * Desenhado aqui, e não importado como arquivo `.svg`, para não depender de um recurso a mais no
 * casco público. Sem `style` nem `innerHTML` (T006): só atributos de apresentação do SVG. É a
 * versão para fundo claro (a superfície padrão do tema), a mesma do logo horizontal de
 * `src/assets/brand/`. Os ids do degradê e da máscara vêm do `useId`, para que duas instâncias na
 * mesma página não se referenciem uma à outra.
 *
 * Decorativo por padrão (`aria-hidden`), porque o nome do site costuma aparecer ao lado; com
 * `label`, vira `role="img"` com esse nome.
 */
import { useId } from "react";

const VERTICES: ReadonlyArray<readonly [number, number]> = [
  [0, -100],
  [86.6, -50],
  [86.6, 50],
  [0, 100],
  [-86.6, 50],
  [-86.6, -50],
];

const HEXAGON =
  "M0 -100 L86.6 -50 L86.6 50 L0 100 L-86.6 50 L-86.6 -50 Z M0 0 L0 -100 M0 0 L86.6 -50 M0 0 L86.6 50 M0 0 L0 100 M0 0 L-86.6 50 M0 0 L-86.6 -50";

const CYAN = "#22CCEE";
const INDIGO = "#3A3FB8";
const NAVY = "#1B1D5C";

export interface BrandSymbolProps {
  /** Classes fixas de quem usa (tamanho). Padrão: `h-10 w-auto`. */
  className?: string;
  /** Nome acessível; sem ele, o símbolo é decorativo. */
  label?: string;
}

export function BrandSymbol({ className = "h-10 w-auto", label }: BrandSymbolProps) {
  // `useId` pode trazer caracteres que atrapalham `url(#…)`; ficam só letras, dígitos, `-` e `_`.
  const base = `nx-bs-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const gradientId = `${base}-g`;
  const maskId = `${base}-m`;
  const named = typeof label === "string" && label.trim() !== "";

  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorativo (`aria-hidden`) ou nomeado por `role="img"` + `aria-label`
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 227.7 254.5"
      className={className}
      focusable="false"
      {...(named ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <g transform="translate(113.85 127.25)">
        <defs>
          <linearGradient id={gradientId} x1="-90" y1="-100" x2="90" y2="100" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor={CYAN} />
            <stop offset=".55" stopColor={INDIGO} />
            <stop offset="1" stopColor={NAVY} />
          </linearGradient>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="-140" y="-140" width="280" height="280">
            <rect x="-140" y="-140" width="280" height="280" fill="#fff" />
            {VERTICES.map(([cx, cy]) => (
              <circle key={`m${cx},${cy}`} cx={cx} cy={cy} r="10.75" fill="#000" />
            ))}
            <circle r="8" fill="#000" />
          </mask>
        </defs>
        <g mask={`url(#${maskId})`}>
          <path
            d={HEXAGON}
            fill="none"
            stroke={`url(#${gradientId})`}
            strokeWidth="11"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle r="14.5" fill="none" stroke={CYAN} strokeWidth="13" />
        </g>
        {VERTICES.map(([cx, cy], i) => (
          <circle
            key={`v${cx},${cy}`}
            cx={cx}
            cy={cy}
            r="15"
            fill="none"
            stroke={i % 2 === 0 ? CYAN : NAVY}
            strokeWidth="8.5"
          />
        ))}
      </g>
    </svg>
  );
}
