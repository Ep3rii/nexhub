import type { MouseEvent, ReactElement } from "react";
import { Button, type ButtonProps, cn } from "../../../ui/index.ts";
import { ignoreHeldEnter } from "./held-enter.ts";

interface SingleActionButtonProps
  extends Omit<ButtonProps, "onClick" | "onKeyDown" | "disabled" | "loading"> {
  /** Há um pedido em andamento: o clique é ignorado. */
  busy: boolean;
  onAction: () => void;
}

/**
 * Botão de pedido ao servidor: clique duplo e Enter preso contam como um clique só. Ocupado, usa
 * `aria-disabled` em vez de `disabled`, que tiraria o foco dele.
 */
export function SingleActionButton({
  busy,
  onAction,
  className,
  ...buttonProps
}: SingleActionButtonProps): ReactElement {
  function runOnce(event: MouseEvent): void {
    // num clique duplo, o primeiro pedido pode terminar antes do segundo clique
    if (busy || event.detail > 1) return;
    onAction();
  }

  return (
    <Button
      {...buttonProps}
      className={cn("aria-disabled:cursor-wait aria-disabled:opacity-70", className)}
      aria-disabled={busy || undefined}
      onClick={runOnce}
      onKeyDown={ignoreHeldEnter}
    />
  );
}
