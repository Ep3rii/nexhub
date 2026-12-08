/** Falha ao carregar uma parte da página (sem rede ou erro), com "Tentar de novo" (FR-041). */
import { siteMessages } from "@nexhub/shared/i18n/site-messages";

export function LoadFailure({ offline, onRetry }: { offline: boolean; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p role="alert">{offline ? siteMessages.offline : siteMessages.loadError}</p>
      <button
        type="button"
        className="inline-flex min-h-6 items-center rounded-[var(--nx-radius-sm)] border border-current px-4 py-2"
        onClick={onRetry}
      >
        {siteMessages.tryAgain}
      </button>
    </div>
  );
}
