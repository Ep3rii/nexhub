import { resolveRoute } from "../router/index.ts";
import { ToastProvider } from "../ui/Toast.tsx";

/**
 * Painel (`#/admin*`), carregado como chunk separado. A casca com login, menu por permissão e
 * troca de senha obrigatória entra na US2/US3; aqui fica só o ponto de montagem.
 */

type Screen = "home";
const routes = [{ path: "/admin", value: "home" as Screen }];

export default function AdminApp({ path }: { path: string }) {
  const match = resolveRoute(routes, path);
  return (
    <ToastProvider>
      <main className="mx-auto max-w-5xl p-8">
        {match ? (
          <h1 className="text-2xl font-semibold text-slate-900">Painel administrativo</h1>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-slate-900">Página não encontrada</h1>
            <p className="mt-2">
              <a className="text-blue-800 underline" href="#/admin">
                Ir para o painel
              </a>
            </p>
          </>
        )}
      </main>
    </ToastProvider>
  );
}
