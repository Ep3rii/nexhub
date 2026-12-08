import { formatNumber } from "@nexhub/shared/i18n/format";
import type { ReactElement } from "react";

interface CountListProps {
  id: string;
  counts: readonly (readonly [label: string, count: number])[];
}

export function CountList({ id, counts }: CountListProps): ReactElement {
  return (
    <ul id={id} className="flex flex-wrap gap-2">
      {counts.map(([label, count]) => (
        <li key={label} className="rounded-md border border-ink-300 bg-white px-3 py-2 text-ink-900">
          {label}: <strong>{formatNumber(count)}</strong>
        </li>
      ))}
    </ul>
  );
}
