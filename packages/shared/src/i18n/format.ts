/**
 * Formatos pt-BR de datas, horas e números (FR-044, Constituição VII): "04/12/2026 14:32",
 * "14:32", "1.234", "2,3 MB" e "4,5:1". Só `Intl.DateTimeFormat`/`Intl.NumberFormat` com `pt-BR`.
 * Puro e sem Zod: liberado para o casco público (o pt-BR.ts da 001 importa o Zod).
 */

type DateInput = Date | string | number | null | undefined;

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const dtCache = new Map<string, Intl.DateTimeFormat>();
function dateTimeFormat(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? "";
  let f = dtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      ...(timeZone ? { timeZone } : {}),
    });
    dtCache.set(key, f);
  }
  return f;
}

function parts(d: Date, timeZone: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of dateTimeFormat(timeZone).formatToParts(d)) out[p.type] = p.value;
  return out;
}

/** "04/12/2026 14:32" (sem vírgula); `vazio` quando não há data válida. */
export function formatDateTime(value: DateInput, opts: { timeZone?: string; vazio?: string } = {}): string {
  const d = toDate(value);
  if (!d) return opts.vazio ?? "—";
  const p = parts(d, opts.timeZone);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** "04/12/2026". */
export function formatDate(value: DateInput, opts: { timeZone?: string; vazio?: string } = {}): string {
  const d = toDate(value);
  if (!d) return opts.vazio ?? "—";
  const p = parts(d, opts.timeZone);
  return `${p.day}/${p.month}/${p.year}`;
}

/** "14:32" (ex.: "Salvo às 14:32"). */
export function formatTime(value: DateInput, opts: { timeZone?: string; vazio?: string } = {}): string {
  const d = toDate(value);
  if (!d) return opts.vazio ?? "—";
  const p = parts(d, opts.timeZone);
  return `${p.hour}:${p.minute}`;
}

const integer = new Intl.NumberFormat("pt-BR", { useGrouping: "always", maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("pt-BR", { useGrouping: "always", maximumFractionDigits: 2 });

/** "1.234"; com casas decimais, até duas ("1.234,5"). */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return (Number.isInteger(n) ? integer : decimal).format(n);
}

const MB = 1024 * 1024;
const oneDecimal = new Intl.NumberFormat("pt-BR", {
  useGrouping: "always",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/**
 * Tamanho em MB (1.048.576 bytes) com uma casa **truncada** e vírgula decimal: "2,3 MB", 5 MiB →
 * "5,0 MB" (research R11: a tela e o servidor usam o mesmo limite, e um arquivo um pouco acima do
 * limite nunca aparece arredondado para baixo do limite seguinte). Abaixo de 0,1 MB (e acima de
 * zero), "menos de 0,1 MB".
 */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes === 0) return `${oneDecimal.format(0)} MB`;
  // Décimos de MB, truncados; a folga absorve o erro de ponto flutuante (2,3 × MiB → 23 décimos).
  const tenths = Math.floor((bytes * 10) / MB + 1e-9);
  if (tenths < 1) return `menos de ${oneDecimal.format(0.1)} MB`;
  return `${oneDecimal.format(tenths / 10)} MB`;
}

const ratio = new Intl.NumberFormat("pt-BR", { useGrouping: "always", maximumFractionDigits: 2 });

/**
 * Razão de contraste truncada (não arredondada) em duas casas: 4,5 → "4,5:1", 4,499 → "4,49:1",
 * 17,594 → "17,59:1" (research R24: a tela nunca mostra um valor que passa quando não passa).
 */
export function formatRatio(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const truncated = Math.floor(value * 100 + 1e-9) / 100;
  return `${ratio.format(truncated)}:1`;
}
