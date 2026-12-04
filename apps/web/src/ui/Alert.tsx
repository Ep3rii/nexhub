import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn.ts";

const STYLES = {
  info: { box: "border-brand-300 bg-brand-50 text-brand-950", Icon: Info },
  success: { box: "border-green-300 bg-green-50 text-green-950", Icon: CircleCheck },
  warning: { box: "border-amber-400 bg-amber-50 text-amber-950", Icon: TriangleAlert },
  error: { box: "border-red-300 bg-red-50 text-red-950", Icon: CircleAlert },
} as const;

export interface AlertProps {
  variant?: keyof typeof STYLES;
  title?: string;
  children?: ReactNode;
  /** Código de referência da requisição (FR-052). */
  reference?: string | undefined;
  className?: string;
}

/** Mensagem em destaque. Erros e avisos são anunciados (`role="alert"`), os demais com `status`. */
export function Alert({ variant = "info", title, children, reference, className }: AlertProps) {
  const { box, Icon } = STYLES[variant];
  return (
    <div
      role={variant === "error" || variant === "warning" ? "alert" : "status"}
      className={cn("flex gap-3 rounded-md border p-4", box, className)}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div className="flex flex-col gap-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div>{children}</div>}
        {reference && (
          <p className="text-sm">
            Código de referência: <code className="font-mono">{reference}</code>
          </p>
        )}
      </div>
    </div>
  );
}
