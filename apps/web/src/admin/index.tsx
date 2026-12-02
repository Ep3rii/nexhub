import { ToastProvider } from "../ui/Toast.tsx";
import { SessionProvider } from "./session.tsx";
import { AdminShell } from "./shell/AdminApp.tsx";

/** Painel (`#/admin*`), carregado como chunk separado do site público (FR-061). */
export default function AdminApp({ path }: { path: string }) {
  return (
    <ToastProvider>
      <SessionProvider>
        <AdminShell path={path} />
      </SessionProvider>
    </ToastProvider>
  );
}
