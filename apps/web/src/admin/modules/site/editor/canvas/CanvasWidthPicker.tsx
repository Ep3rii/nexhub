import { Monitor, Smartphone, Tablet } from "lucide-react";
import { useId } from "react";
import { cn } from "../../../../../ui/cn.ts";
import { CANVAS_WIDTH_LABEL, CANVAS_WIDTH_PX, CANVAS_WIDTHS, type CanvasWidth } from "./widths.ts";

/**
 * Grupo de opções da largura da prévia do canvas (research R22): "Celular (390 px)", "Tablet
 * (768 px)" e "Computador (1280 px)". Rádios nativos num `fieldset` (setas trocam a opção).
 */
const ICONS = { mobile: Smartphone, tablet: Tablet, desktop: Monitor } as const;

export function CanvasWidthPicker({
  value,
  onChange,
  className,
}: {
  value: CanvasWidth;
  onChange: (width: CanvasWidth) => void;
  className?: string;
}) {
  const name = useId();
  return (
    <fieldset className={cn("flex items-center gap-1", className)}>
      <legend className="sr-only">Largura da prévia</legend>
      {CANVAS_WIDTHS.map((w) => {
        const Icon = ICONS[w];
        return (
          <label
            key={w}
            className={cn(
              "inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-700",
              value === w
                ? "border-brand-700 bg-brand-50 text-brand-900"
                : "border-ink-300 bg-white text-ink-800 hover:bg-ink-50",
            )}
          >
            <input
              type="radio"
              name={name}
              value={w}
              checked={value === w}
              onChange={() => onChange(w)}
              className="sr-only"
            />
            <Icon aria-hidden="true" className="size-4" />
            {CANVAS_WIDTH_LABEL[w]} ({CANVAS_WIDTH_PX[w]} px)
          </label>
        );
      })}
    </fieldset>
  );
}
