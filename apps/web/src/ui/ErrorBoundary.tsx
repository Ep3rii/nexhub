import { Component, type ErrorInfo, type ReactNode } from "react";

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Ação do botão "Recarregar" (padrão: recarrega a página, o que baixa de novo os trechos). */
  onReload?: () => void;
}

interface State {
  failed: boolean;
}

/**
 * Captura a falha de um trecho carregado sob demanda (ex.: o chunk não baixou depois de uma
 * atualização ou queda de rede) e mostra uma mensagem amigável com "Recarregar", em vez de a tela
 * ficar em branco. Sem ícones nem Radix: também envolve o painel inteiro no bundle do site
 * público (FR-061).
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("Falha ao exibir a tela", error, info.componentStack);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const reload = this.props.onReload ?? (() => window.location.reload());
    return (
      <div className="flex flex-col items-start gap-3 p-4">
        <div
          role="alert"
          className="flex flex-col gap-1 rounded-md border border-red-300 bg-red-50 p-4 text-red-950"
        >
          <p className="font-semibold">Não foi possível abrir esta tela</p>
          <p>
            Talvez a conexão tenha caído ou o sistema tenha sido atualizado. Recarregue a página para tentar
            de novo.
          </p>
        </div>
        <button
          type="button"
          onClick={reload}
          className="inline-flex min-h-10 items-center justify-center rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800"
        >
          Recarregar
        </button>
      </div>
    );
  }
}
