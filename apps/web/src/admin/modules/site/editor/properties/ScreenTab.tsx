import { formatNumber } from "@nexhub/shared/i18n/format";
import type { DocNode } from "@nexhub/shared/site/doc";
import { isPermutation } from "@nexhub/shared/site/nodes/section";
import type { Responsive } from "@nexhub/shared/site/style/style";
import {
  isSectionLayout,
  layoutColumns,
  SCREEN_SIZES,
  type ScreenSize,
} from "@nexhub/shared/site/style/tokens";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../../../ui/Button.tsx";
import { SelectInput } from "../fields/Select.tsx";
import { ToggleInput } from "../fields/Toggle.tsx";
import { useEditor } from "../model/EditorModel.tsx";
import { toFieldResult } from "./helpers.ts";

/**
 * Aba "Tamanho de tela" (T087; FR-010b; contracts/blocks.md, "Estilo" e "Section"):
 * - ocultar no celular, no tablet ou no computador (`responsive.hide`); ocultar nos três é
 *   recusado pelo esquema ("o bloco ficaria oculto em todas as telas");
 * - na `Section`: abaixo de qual largura as colunas empilham (`stackOn`; "nunca" só com até 2
 *   colunas) e a ordem das colunas empilhadas (`mobileOrder`).
 */

export const SCREEN_LABELS: Record<ScreenSize, string> = {
  mobile: "Ocultar no celular",
  tablet: "Ocultar no tablet",
  desktop: "Ocultar no computador",
};

export function ScreenTab({ node }: { node: DocNode }) {
  const { run } = useEditor();
  const hide = node.responsive?.hide ?? {};

  const setHide = (size: ScreenSize, on: boolean) => {
    const next: NonNullable<Responsive["hide"]> = { ...hide };
    if (on) next[size] = true;
    else delete next[size];
    const responsive: Responsive | undefined = Object.keys(next).length === 0 ? undefined : { hide: next };
    return toFieldResult(run({ type: "updateResponsive", id: node.id, responsive, field: `hide.${size}` }));
  };

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="pb-1 text-sm font-semibold text-ink-900">Ocultar o bloco</legend>
        <p className="text-sm text-ink-700">
          Celular: até 639 px de largura; tablet: de 640 a 1.023 px; computador: a partir de 1.024 px. O bloco
          precisa aparecer em pelo menos um tamanho.
        </p>
        {SCREEN_SIZES.map((size) => (
          <ToggleInput
            key={size}
            label={SCREEN_LABELS[size]}
            value={hide[size] === true}
            onChange={(on) => setHide(size, on)}
          />
        ))}
      </fieldset>
      {node.type === "Section" && <SectionStacking node={node} />}
    </div>
  );
}

function SectionStacking({ node }: { node: DocNode }) {
  const { run } = useEditor();
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const layout = node.props.layout;
  const columns = isSectionLayout(layout) ? layoutColumns(layout) : (node.children?.length ?? 1);
  const stackOn = typeof node.props.stackOn === "string" ? node.props.stackOn : "mobile";
  const raw = node.props.mobileOrder;
  const natural = Array.from({ length: columns }, (_, i) => i);
  const order = Array.isArray(raw) && isPermutation(raw, columns) ? (raw as number[]) : natural;
  const update = (props: Record<string, unknown>, field: string) =>
    toFieldResult(run({ type: "updateProps", id: node.id, props, field }));

  const move = (pos: number, to: number) => {
    const next = order.slice();
    [next[pos], next[to]] = [next[to] as number, next[pos] as number];
    const isNatural = next.every((v, i) => v === i);
    const r = update({ mobileOrder: isNatural ? undefined : next }, "mobileOrder");
    setError(r.ok ? null : r.message);
    if (r.ok)
      setStatus(
        `Coluna ${formatNumber((next[to] as number) + 1)} agora é a ${formatNumber(to + 1)}ª de ${formatNumber(columns)} quando empilhada.`,
      );
  };

  return (
    <fieldset className="flex flex-col gap-3 border-t border-ink-200 pt-3">
      <legend className="pr-2 text-sm font-semibold text-ink-900">Colunas em telas estreitas</legend>
      <SelectInput
        label="Empilhar as colunas"
        hint={
          columns > 2
            ? "Com 3 ou 4 colunas, as colunas precisam empilhar em telas estreitas."
            : "Empilhadas, as colunas ficam uma abaixo da outra."
        }
        options={[
          { value: "mobile", label: "No celular (padrão)" },
          { value: "tablet", label: "No celular e no tablet" },
          { value: "never", label: "Nunca (lado a lado em todas as telas)", disabled: columns > 2 },
        ]}
        value={stackOn}
        onChange={(v) => update({ stackOn: v }, "stackOn")}
      />
      {columns > 1 && stackOn !== "never" && (
        <div className="flex flex-col gap-2">
          <p id={`${node.id}-order`} className="text-sm font-medium text-ink-900">
            Ordem das colunas empilhadas
          </p>
          <ol aria-labelledby={`${node.id}-order`} className="flex flex-col gap-1">
            {order.map((col, pos) => (
              <li
                key={col}
                className="flex items-center justify-between gap-2 rounded-md bg-ink-50 px-2 py-1"
              >
                <span className="text-sm text-ink-900">
                  {formatNumber(pos + 1)}º: coluna {formatNumber(col + 1)}
                </span>
                <span className="flex gap-1">
                  <Button
                    variant="ghost"
                    aria-label={`Subir a coluna ${formatNumber(col + 1)} na ordem empilhada`}
                    disabled={pos === 0}
                    onClick={() => move(pos, pos - 1)}
                  >
                    <ArrowUp aria-hidden="true" className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={`Descer a coluna ${formatNumber(col + 1)} na ordem empilhada`}
                    disabled={pos === order.length - 1}
                    onClick={() => move(pos, pos + 1)}
                  >
                    <ArrowDown aria-hidden="true" className="size-4" />
                  </Button>
                </span>
              </li>
            ))}
          </ol>
          {order !== natural && (
            <div>
              <Button
                variant="secondary"
                onClick={() => {
                  const r = update({ mobileOrder: undefined }, "mobileOrder");
                  setError(r.ok ? null : r.message);
                  if (r.ok) setStatus("Colunas de volta à ordem natural.");
                }}
              >
                Voltar à ordem natural
              </Button>
            </div>
          )}
        </div>
      )}
      {error && <p className="text-sm font-medium text-red-800">{error}</p>}
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
    </fieldset>
  );
}
