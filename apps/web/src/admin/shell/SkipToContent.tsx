import type { ReactElement, RefObject } from "react";

/** O ponto em que o menu passa para cima do conteúdo (`max-md` do Tailwind). */
const MENU_ABOVE_CONTENT = "(width < 48rem)";

function focusContent(content: HTMLElement | null): void {
  if (!content || !window.matchMedia(MENU_ABOVE_CONTENT).matches) {
    content?.focus();
    return;
  }
  // o conteúdo começa abaixo do menu: ao focar um conteúdo longo, o Firefox rolaria até o meio dele
  content.focus({ preventScroll: true });
  content.scrollIntoView({ block: "start" });
}

/** "Pular para o conteúdo" do painel: o primeiro Tab da tela. */
export function SkipToContent({ contentRef }: { contentRef: RefObject<HTMLElement | null> }): ReactElement {
  return (
    // botão, não link: o roteamento usa o hash da URL e "#conteudo" trocaria a rota
    <button
      type="button"
      onClick={() => focusContent(contentRef.current)}
      className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-2"
    >
      Pular para o conteúdo
    </button>
  );
}
