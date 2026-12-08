import { type RefObject, useEffect, useRef } from "react";

/** Leva o foco ao elemento quando ele aparece: o leitor de tela o lê, e o foco não se perde. */
export function useFocusOnMount<T extends HTMLElement>(): RefObject<T | null> {
  const element = useRef<T>(null);
  useEffect(() => element.current?.focus(), []);
  return element;
}
