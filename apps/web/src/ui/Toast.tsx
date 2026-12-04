import { X } from "lucide-react";
import { Toast as RadixToast } from "radix-ui";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { cn } from "./cn.ts";
import { useAnyModalOpen } from "./modal-layer.ts";

export interface ToastMessage {
  title: string;
  description?: string;
  variant?: "success" | "error" | "info";
}

interface Item extends ToastMessage {
  id: number;
}

const ToastContext = createContext<((t: ToastMessage) => void) | null>(null);

const VARIANT = {
  success: "border-green-300 bg-green-50 text-green-950",
  error: "border-red-300 bg-red-50 text-red-950",
  info: "border-slate-300 bg-white text-slate-900",
} as const;

/** Notificações curtas, anunciadas pelo leitor de tela (Radix Toast). */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const push = useCallback((t: ToastMessage) => {
    setItems((list) => [...list.slice(-4), { ...t, id: Date.now() + Math.random() }]);
  }, []);
  const remove = (id: number) => setItems((list) => list.filter((i) => i.id !== id));
  const modalOpen = useAnyModalOpen();

  return (
    <ToastContext.Provider value={push}>
      <RadixToast.Provider label="Notificação" swipeDirection="right" duration={6000}>
        {children}
        {items.map((t) => (
          <RadixToast.Root
            key={t.id}
            type={t.variant === "error" ? "foreground" : "background"}
            duration={t.variant === "error" ? 10_000 : 6000}
            onOpenChange={(open) => {
              if (!open) remove(t.id);
            }}
            className={cn(
              "flex items-start gap-3 rounded-md border p-4 shadow-lg",
              VARIANT[t.variant ?? "info"],
            )}
          >
            <div className="flex flex-1 flex-col gap-1">
              <RadixToast.Title className="font-semibold">{t.title}</RadixToast.Title>
              {t.description && <RadixToast.Description>{t.description}</RadixToast.Description>}
            </div>
            <RadixToast.Close
              aria-label="Fechar notificação"
              className="flex min-h-8 min-w-8 items-center justify-center rounded-md hover:bg-black/5"
            >
              <X aria-hidden="true" className="size-4" />
            </RadixToast.Close>
          </RadixToast.Root>
        ))}
        {/* com um diálogo aberto, a região inteira (inclusive os elementos auxiliares de foco da Radix)
            sai da ordem do Tab: ver modal-layer.ts */}
        <div inert={modalOpen}>
          <RadixToast.Viewport
            label="Notificações ({hotkey})"
            className="fixed right-0 bottom-0 z-50 flex w-full max-w-sm flex-col gap-2 p-4 outline-none"
          />
        </div>
      </RadixToast.Provider>
    </ToastContext.Provider>
  );
}

export function useToast(): (t: ToastMessage) => void {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast fora do ToastProvider");
  return useMemo(() => ctx, [ctx]);
}
