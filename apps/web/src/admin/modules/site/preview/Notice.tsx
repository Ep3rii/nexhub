import type { ReactNode } from "react";

/**
 * Aviso da pré-visualização (erro ou atenção), com o mesmo visual e os mesmos papéis do `Alert`
 * do painel (`role="alert"`, código de referência, FR-052).
 *
 * Não importa `ui/Alert.tsx` de propósito: compartilhar só uma parte de `ui/` com o chunk desta
 * tela faz o empacotador reagrupar os módulos de `ui/` e o chunk do editor passa a importar o do
 * painel, que traz a Radix (fora das exceções do teste de estilo inline, T006).
 */
const BOX = {
  error: "border-red-300 bg-red-50 text-red-950",
  warning: "border-amber-400 bg-amber-50 text-amber-950",
} as const;

export function Notice({
  variant,
  title,
  reference,
  children,
}: {
  variant: keyof typeof BOX;
  title?: string;
  reference?: string | undefined;
  children?: ReactNode;
}): ReactNode {
  return (
    <div role="alert" className={`flex flex-col gap-1 rounded-md border p-4 ${BOX[variant]}`}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {children ? <div>{children}</div> : null}
      {reference ? (
        <p className="text-sm">
          Código de referência: <code className="font-mono">{reference}</code>
        </p>
      ) : null}
    </div>
  );
}
