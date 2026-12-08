import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

interface ScrollableTableAreaProps {
  /** Nome da área para o leitor de tela quando ela rola. */
  label: string;
  children: ReactNode;
}

/**
 * Moldura que rola para o lado quando a tabela não cabe. Só entra na ordem do Tab nesse caso: sem
 * isso, quem usa teclado não rolaria uma tabela sem links nem botões (WCAG 2.1.1).
 */
export function ScrollableTableArea({ label, children }: ScrollableTableAreaProps): ReactNode {
  const areaRef = useRef<HTMLDivElement>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);

  const measureOverflow = useCallback((): void => {
    const area = areaRef.current;
    if (area) setIsOverflowing(area.scrollWidth > area.clientWidth);
  }, []);

  // sem lista de dependências: a largura do conteúdo muda com as linhas, a cada renderização
  useLayoutEffect(measureOverflow);

  useEffect(() => {
    window.addEventListener("resize", measureOverflow);
    return () => window.removeEventListener("resize", measureOverflow);
  }, [measureOverflow]);

  return (
    <div
      ref={areaRef}
      className="overflow-x-auto rounded-md border border-ink-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      {...(isOverflowing ? { role: "region", "aria-label": label, tabIndex: 0 } : {})}
    >
      {children}
    </div>
  );
}
