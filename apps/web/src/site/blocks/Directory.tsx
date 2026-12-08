/**
 * Bloco `Directory` do site público (T132; contracts/blocks.md, "Directory (v1)"; FR-028, FR-030,
 * FR-045).
 *
 * Aqui fica só a casca: o título e o "Carregando…". A lista (`DirectoryList.tsx`) e os dados são
 * baixados quando o bloco chega perto da área visível.
 *
 * A lista é recriada quando a sessão do site muda, com a mesma chave do `PageView`: os campos
 * "só com login" saem da tela e da memória antes de qualquer resposta (FR-037c). Nada é guardado
 * fora do estado da lista.
 */
import { siteMessages } from "@nexhub/shared/i18n/site-messages";
import type { DirectoryKind } from "@nexhub/shared/site/directory-public";
import { useEffect, useId, useRef, useState } from "react";
import { useSession } from "../../public/session.ts";
import type { BlockComponentProps } from "../render/registry.ts";
import { textOf } from "./Image.tsx";
import { LoadFailure } from "./LoadFailure.tsx";

type ListComponent = typeof import("./DirectoryList.tsx").DirectoryList;

/** Limite do formato (contracts/blocks.md); acima dele o excedente é ignorado. */
const MAX_CATEGORIES = 100;
const KINDS: readonly DirectoryKind[] = ["department", "system"];
/** Distância da área visível em que a carga começa. */
const LOAD_MARGIN = "200px";

const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

export function Directory({ className, props, ctx }: BlockComponentProps) {
  const titleId = `nx-dir-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const session = useSession();
  const root = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [List, setList] = useState<ListComponent | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = root.current;
    if (el === null || near) return;
    if (typeof IntersectionObserver !== "function") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: LOAD_MARGIN },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near || List !== null || failed) return;
    let active = true;
    import("./DirectoryList.tsx").then(
      (m) => {
        if (active) setList(() => m.DirectoryList);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [near, List, failed]);

  const retry = () => {
    // há navegadores que guardam a falha de um `import()`: no site, só recarregar resolve. No
    // painel não se recarrega, para não perder uma edição em andamento.
    if (ctx.panel === undefined) window.location.reload();
    else setFailed(false);
  };

  const title = textOf(props.title, 80);
  const rawKinds: unknown[] = Array.isArray(props.kinds) ? props.kinds : [];
  const kinds = KINDS.filter((k) => rawKinds.includes(k));
  const categories = (Array.isArray(props.categoryIds) ? props.categoryIds : [])
    .filter(isId)
    .slice(0, MAX_CATEGORIES);
  // só letras e números: nada a codificar, e as vírgulas ficam como no contrato da rota
  const path = `/public/directory?kinds=${(kinds.length > 0 ? kinds : KINDS).join(",")}${
    categories.length > 0 ? `&categories=${categories.join(",")}` : ""
  }`;
  const anonymous = ctx.panel?.anonymous === true;

  return (
    <section
      ref={root}
      className={`${className} nx-directory min-w-0`}
      {...(title !== null ? { "aria-labelledby": titleId } : {})}
    >
      {title !== null && (
        <h2 id={titleId} className="mb-3 text-2xl font-semibold">
          {title}
        </h2>
      )}
      {/* no canvas, o clique seleciona o bloco e o teclado não entra na busca nem nos links */}
      <div className="@container/dir w-full" inert={ctx.panel?.editing === true}>
        {List !== null ? (
          <List
            key={`${session.epoch}:${session.status === "authenticated"}:${anonymous}:${path}`}
            path={path}
            anonymous={anonymous}
            panel={ctx.panel !== undefined}
            placeholder={textOf(props.searchPlaceholder, 80)}
            headingLevel={title !== null ? 3 : 2}
          />
        ) : failed ? (
          <LoadFailure offline={navigator.onLine === false} onRetry={retry} />
        ) : (
          <p role="status">{siteMessages.loading}</p>
        )}
      </div>
    </section>
  );
}
