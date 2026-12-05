import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { initCspNonce } from "./csp.ts";
import { PublicApp } from "./public/index.tsx";
import { isAdminPath, useHashPath } from "./router/index.ts";
import { ErrorBoundary } from "./ui/ErrorBoundary.tsx";
import "./styles/index.css";

// O painel é um chunk separado, baixado só quando a rota é #/admin* (FR-061); a configuração do
// Zod vem antes dele (admin/load.ts).
const AdminApp = lazy(() => import("./admin/load.ts").then((m) => m.loadAdmin()));

function Loading() {
  return (
    <p role="status" className="p-8 text-ink-700">
      Carregando…
    </p>
  );
}

export function App() {
  const path = useHashPath();
  if (isAdminPath(path)) {
    return (
      <ErrorBoundary>
        <Suspense fallback={<Loading />}>
          <AdminApp path={path} />
        </Suspense>
      </ErrorBoundary>
    );
  }
  return <PublicApp path={path} />;
}

// PWA (US6): só no build de produção; o service worker não guarda a API nem o painel
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

const container = document.getElementById("root");
if (container) {
  initCspNonce();
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
