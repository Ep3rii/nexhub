import { createContext, type ReactNode, use, useCallback, useMemo, useRef, useState } from "react";

/**
 * Região `role="status" aria-live="polite"` **única** do editor (research R9, FR-043). A Estrutura,
 * o menu "Ações", o canvas e o adaptador de arrastar (soltura com o mouse) anunciam pela mesma
 * região. Repetir o mesmo texto troca um espaço invisível no fim, para o leitor de tela ler de novo.
 */
export type Announce = (message: string) => void;

const AnnouncerContext = createContext<Announce | null>(null);

export function EditorAnnouncer({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  const toggle = useRef(false);
  const announce = useCallback<Announce>((text) => {
    toggle.current = !toggle.current;
    setMessage(toggle.current ? text : `${text} `);
  }, []);
  const value = useMemo(() => announce, [announce]);
  return (
    <AnnouncerContext value={value}>
      {children}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-editor-announcer="">
        {message}
      </div>
    </AnnouncerContext>
  );
}

export function useAnnounce(): Announce {
  const announce = use(AnnouncerContext);
  if (!announce) throw new Error("useAnnounce fora do EditorAnnouncer.");
  return announce;
}
