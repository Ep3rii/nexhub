import { useCallback, useEffect, useRef, useState } from "react";
import { useSiteApi } from "./api.ts";
import { REVIEW_COUNT_EVENT } from "./review-count.ts";

/**
 * Contador do item de menu "Aguardando publicação" (T077, FR-020a): quantas páginas a pessoa pode
 * publicar e estão em revisão. Atualiza ao trocar de tela e quando uma tela avisa
 * (`notifyReviewCountChanged`). Zero ou falha: nada aparece (o menu não mostra erro). O número
 * entra no nome acessível do link ("Aguardando publicação, 3 páginas").
 */
export default function ReviewCountBadge() {
  const site = useSiteApi();
  const [pending, setPending] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const { pending: n } = await site.pages.reviewCount();
      if (mine === seq.current) setPending(n);
    } catch {
      // sem contador: a lista "Aguardando publicação" continua acessível pelo menu
      if (mine === seq.current) setPending(0);
    }
  }, [site]);

  useEffect(() => {
    load();
    window.addEventListener(REVIEW_COUNT_EVENT, load);
    window.addEventListener("hashchange", load);
    return () => {
      seq.current++;
      window.removeEventListener(REVIEW_COUNT_EVENT, load);
      window.removeEventListener("hashchange", load);
    };
  }, [load]);

  if (pending <= 0) return null;
  return (
    <span
      data-testid="review-count"
      className="ml-2 inline-flex min-w-6 items-center justify-center rounded-full bg-brand-800 px-1.5 text-xs font-semibold text-white"
    >
      <span className="sr-only">, </span>
      {pending}
      <span className="sr-only">{pending === 1 ? " página" : " páginas"}</span>
    </span>
  );
}
