import { X } from "lucide-react";
import { AlertDialog as RadixAlertDialog, Dialog as RadixDialog } from "radix-ui";
import { type ReactNode, useEffect, useRef } from "react";
import { Button } from "./Button.tsx";
import { cn } from "./cn.ts";
import { useModalLayer } from "./modal-layer.ts";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  /** Botões de ação (ex.: Cancelar / Confirmar). */
  footer?: ReactNode;
  /**
   * `alertdialog` para confirmações destrutivas: não fecha clicando fora, só por Esc ou pelos
   * botões (Radix AlertDialog).
   */
  role?: "dialog" | "alertdialog";
  className?: string;
}

const FOCUSABLE =
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

const overlayClass = "fixed inset-0 z-40 bg-slate-900/55";
const contentClass =
  "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[min(32rem,calc(100vw-2rem))] " +
  "-translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-lg bg-white p-6 " +
  "text-slate-900 shadow-xl focus:outline-none";

/**
 * Diálogo modal sobre a Radix: prende o foco, trava a rolagem do fundo (via `<style>` com o
 * nonce da CSP, ver csp.ts), fecha com Esc e devolve o foco a quem o abriu.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  role = "dialog",
  className,
}: DialogProps) {
  useModalLayer(open);
  const alertRef = useRef<HTMLDivElement>(null);
  // quem tinha o foco ao abrir (lido no 1º render, antes de a Radix mover o foco): recebe o foco
  // de volta ao fechar. A Radix só faz isso sozinha com o `Trigger` dela; aqui abrimos por estado.
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  useEffect(() => {
    if (!open) return;
    const el = opener.current;
    return () => {
      if (el instanceof HTMLElement && el.isConnected) setTimeout(() => el.focus({ preventScroll: true }), 0);
    };
  }, [open]);
  const keepFocus = (e: Event) => e.preventDefault(); // o efeito acima devolve o foco
  const onOpenChange = (next: boolean) => {
    if (!next) onClose();
  };

  if (role === "alertdialog") {
    return (
      <RadixAlertDialog.Root open={open} onOpenChange={onOpenChange}>
        <RadixAlertDialog.Portal>
          <RadixAlertDialog.Overlay className={overlayClass} />
          <RadixAlertDialog.Content
            ref={alertRef}
            className={cn(contentClass, className)}
            // a Radix foca o `AlertDialog.Cancel`, que não usamos: sem isto o foco ficaria na página
            // atrás do diálogo. Vai para o primeiro controle (o "Cancelar", nas confirmações).
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              const first = alertRef.current?.querySelector<HTMLElement>(FOCUSABLE);
              (first ?? alertRef.current)?.focus({ preventScroll: true });
            }}
            onCloseAutoFocus={keepFocus}
            tabIndex={-1}
          >
            <RadixAlertDialog.Title className="text-lg font-semibold">{title}</RadixAlertDialog.Title>
            {description ? (
              <RadixAlertDialog.Description className="text-slate-700">
                {description}
              </RadixAlertDialog.Description>
            ) : null}
            {children}
            {footer && <div className="flex flex-wrap justify-end gap-2">{footer}</div>}
          </RadixAlertDialog.Content>
        </RadixAlertDialog.Portal>
      </RadixAlertDialog.Root>
    );
  }

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={overlayClass} />
        <RadixDialog.Content
          className={cn(contentClass, className)}
          onCloseAutoFocus={keepFocus}
          // sem descrição, avisa a Radix de que é intencional (senão ela registra um aviso)
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className="flex items-start justify-between gap-4">
            <RadixDialog.Title className="text-lg font-semibold">{title}</RadixDialog.Title>
            <RadixDialog.Close
              aria-label="Fechar"
              className="flex min-h-10 min-w-10 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100"
            >
              <X aria-hidden="true" className="size-5" />
            </RadixDialog.Close>
          </div>
          {description ? (
            <RadixDialog.Description className="text-slate-700">{description}</RadixDialog.Description>
          ) : null}
          {children}
          {footer && <div className="flex flex-wrap justify-end gap-2">{footer}</div>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel: string;
  busy?: boolean;
  /** Ação irreversível: botão vermelho (padrão). */
  danger?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}

/** Confirmação (alertdialog): "Cancelar" + botão de confirmar; o foco começa no "Cancelar". */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  busy,
  danger = true,
  confirmDisabled,
  onConfirm,
  onClose,
  children,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open
      role="alertdialog"
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy ?? false}
            disabled={confirmDisabled ?? false}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
