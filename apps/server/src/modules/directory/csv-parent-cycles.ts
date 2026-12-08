const MAX_REPORTED_DEPARTMENTS = 10;

/**
 * Ciclos alcançados a partir das chaves dadas (sem repetição), cada um como a lista de chaves do filho
 * para o superior. Cada departamento é visitado uma vez só.
 */
export function findParentCycles(
  startKeys: readonly string[],
  parentKeyOf: (key: string) => string | null,
): string[][] {
  const firstVisitFrom = new Map<string, string>();
  const cycles: string[][] = [];
  for (const startKey of startKeys) {
    const path: string[] = [];
    let key: string | null = startKey;
    while (key !== null && !firstVisitFrom.has(key)) {
      firstVisitFrom.set(key, startKey);
      path.push(key);
      key = parentKeyOf(key);
    }
    const closesOwnPath = key !== null && path.includes(key);
    if (key !== null && closesOwnPath) cycles.push(path.slice(path.indexOf(key)));
  }
  return cycles;
}

/** "A → B → A" a partir de um departamento do ciclo; um ciclo longo é encurtado com "…". */
export function describeParentCycle(acronyms: readonly string[], startIndex: number): string {
  const shownCount = Math.min(acronyms.length, MAX_REPORTED_DEPARTMENTS);
  const shown = Array.from(
    { length: shownCount },
    (_, offset) => acronyms[(startIndex + offset) % acronyms.length],
  );
  const omitted = acronyms.length > shownCount ? ["…"] : [];
  return [...shown, ...omitted, acronyms[startIndex]].join(" → ");
}
