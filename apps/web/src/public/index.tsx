import { useEffect, useState } from "react";

/**
 * Site público provisório (FR-060). Não importa nada do painel (FR-061; regra do Biome).
 * A rota `GET /api/v1/public/site` chega na US6 (T105); até lá, ou se falhar, usa o nome padrão.
 */

const DEFAULT_NAME = "Modelo Intranet";

function useSiteName(): string {
  const [name, setName] = useState(DEFAULT_NAME);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/v1/public/site", { signal: ctrl.signal, credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: unknown) => {
        const n = (body as { name?: unknown } | null)?.name;
        if (typeof n === "string" && n.trim()) setName(n);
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
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-4 p-8">
      {path === "/" ? (
        <>
          <h1 className="text-4xl font-semibold text-slate-900">{name}</h1>
          <p className="text-lg text-slate-700">
            Em breve, as notícias e os conteúdos da intranet estarão aqui.
          </p>
        </>
      ) : (
        <>
          <h1 className="text-3xl font-semibold text-slate-900">Página não encontrada</h1>
          <p className="text-slate-700">O endereço acessado não existe.</p>
          <p>
            <a className="text-blue-800 underline" href="#/">
              Voltar ao início
            </a>
          </p>
        </>
      )}
    </main>
  );
}
