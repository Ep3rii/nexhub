/**
 * Resumo de alterações no formato da auditoria: `{ campo: { de, para } }` só com o que mudou
 * (FR-030). Sem `keys`, compara a união das chaves dos dois objetos; ausente vira `null`.
 */
export function auditDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys: Iterable<string> = new Set([...Object.keys(before), ...Object.keys(after)]),
): Record<string, { de: unknown; para: unknown }> {
  const out: Record<string, { de: unknown; para: unknown }> = {};
  for (const k of keys) {
    const de = before[k] ?? null;
    const para = after[k] ?? null;
    if (JSON.stringify(de) !== JSON.stringify(para)) out[k] = { de, para };
  }
  return out;
}
