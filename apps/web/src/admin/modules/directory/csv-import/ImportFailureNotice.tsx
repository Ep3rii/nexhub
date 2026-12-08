import type { ReactElement } from "react";
import { Alert } from "../../../../ui/index.ts";
import { SingleActionButton } from "../SingleActionButton.tsx";
import type { ImportFailure } from "./import-failure.ts";
import { useFocusOnMount } from "./useFocusOnMount.ts";

interface ImportFailureNoticeProps {
  failure: ImportFailure;
  onRecheck: () => void;
}

/** Falha da conferência ou da gravação; recebe o foco porque o botão usado pode ter saído da tela. */
export function ImportFailureNotice({ failure, onRecheck }: ImportFailureNoticeProps): ReactElement {
  const notice = useFocusOnMount<HTMLDivElement>();
  return (
    <div ref={notice} tabIndex={-1} className="wrap-anywhere">
      <Alert
        variant={failure.canRecheck ? "warning" : "error"}
        title={failure.title}
        reference={failure.reference}
      >
        <p>{failure.message}</p>
        {failure.details.length > 0 ? (
          <ul className="mt-2 list-disc pl-5">
            {failure.details.map((detail) => (
              <li key={detail}>{detail}</li>
            ))}
          </ul>
        ) : null}
        {failure.canRecheck ? (
          <SingleActionButton variant="secondary" className="mt-3" busy={false} onAction={onRecheck}>
            Conferir de novo
          </SingleActionButton>
        ) : null}
      </Alert>
    </div>
  );
}
