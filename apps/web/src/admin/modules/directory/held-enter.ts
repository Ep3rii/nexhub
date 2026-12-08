import type { KeyboardEvent } from "react";

/** Enter preso num botão dispara um clique a cada repetição do teclado; só o primeiro deve valer. */
export function ignoreHeldEnter(event: KeyboardEvent): void {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}
