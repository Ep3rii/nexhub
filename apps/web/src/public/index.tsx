import { useEffect, useState } from "react";
import { BrandSymbol } from "../ui/Brand.tsx";

/**
 * Site público provisório (FR-060, US6). Não importa nada do painel (FR-061; regra do Biome).
 * O nome vem de `GET /api/v1/public/site`; o último nome recebido fica guardado no navegador,
 * então o app instalado (PWA) mostra o nome certo mesmo sem rede.
 */

const DEFAULT_NAME = "Nexhub";
const STORAGE_KEY = "nexhub.site.name";

function storedName(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || DEFAULT_NAME;
  } catch {
    return DEFAULT_NAME;
  }
}

function useSiteName(): string {
  const [name, setName] = useState(storedName);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/v1/public/site", { signal: ctrl.signal, credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: unknown) => {
        const n = (body as { name?: unknown } | null)?.name;
        if (typeof n === "string" && n.trim()) {
          setName(n);
          try {
            localStorage.setItem(STORAGE_KEY, n);
          } catch {
            // navegador sem armazenamento (modo privado restrito): segue sem guardar
          }
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, []);
  return name;
}

export function PublicApp({ path }: { path: string }) {
  const name = useSiteName();
  useEffect(() => {
    document.title = path === "/" ? name : `Página não encontrada — ${name}`;
  }, [name, path]);

  return (
    <div className="flex min-h-screen flex-col bg-ink-50">
      <header className="surface-dark bg-brand-900 text-white">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-6 py-3">
          <BrandSymbol />
          <span className="text-lg font-semibold">{name}</span>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center gap-4 px-6 py-12">
        {path === "/" ? (
          <>
            <h1 className="text-4xl font-semibold text-brand-900">{name}</h1>
            <p className="text-lg text-ink-700">
              Em breve, as notícias e os conteúdos da intranet estarão aqui.
            </p>
          </>
        ) : (
          <>
            <h1 className="text-3xl font-semibold text-brand-900">Página não encontrada</h1>
            <p className="text-ink-700">O endereço acessado não existe.</p>
            <p>
              <a className="text-brand-800 underline" href="#/">
                Voltar ao início
              </a>
            </p>
          </>
        )}
      </main>
    </div>
  );
}
