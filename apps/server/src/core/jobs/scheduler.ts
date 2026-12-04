import type { Logger } from "../log/index.ts";
import type { JobDefinition } from "../modules/types.ts";

/** Persistência do último dia de execução de cada job (system_settings `jobs.lastRun`). */
export interface JobStateStore {
  load(): Record<string, string>;
  save(state: Record<string, string>): void;
}

export interface SchedulerOptions {
  logger: Logger;
  store: JobStateStore;
  clock?: () => Date;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/** Data local AAAA-MM-DD (fuso do servidor). */
export function localDay(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const CATCH_UP_MS = 12 * 60 * 60 * 1000;

function parseTime(hhmm: string): [number, number] | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Próximo instante, a partir de `now`, em que o job deve rodar; null = desativado. */
export function nextRun(job: JobDefinition, now: Date, lastRunDay: string | undefined): Date | null {
  const time = typeof job.dailyAt === "function" ? job.dailyAt() : job.dailyAt;
  if (time === null) return null;
  const hm = parseTime(time);
  if (!hm) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hm[0], hm[1], 0, 0);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hm[0], hm[1], 0, 0);
  if (lastRunDay === localDay(now)) return tomorrow;
  if (today.getTime() >= now.getTime()) return today;
  // horário de hoje já passou sem rodar: recupera agora se o atraso for pequeno
  return now.getTime() - today.getTime() < CATCH_UP_MS ? now : tomorrow;
}

/**
 * Agendador diário mínimo (research R9): um `setTimeout` por job, recalculado após cada
 * execução. Um job cujo horário passou com o processo parado roda ao subir, se ainda não rodou
 * hoje e o atraso for menor que 12 h; nunca roda duas vezes no mesmo dia local.
 */
export class Scheduler {
  readonly #jobs = new Map<string, JobDefinition>();
  readonly #timers = new Map<string, unknown>();
  /** Jobs em execução e a promessa de cada um (o encerramento espera por elas). */
  readonly #running = new Map<string, Promise<void>>();
  #paused = false;
  #stopped = true;
  #shutdown = new AbortController();
  readonly #o: Required<Omit<SchedulerOptions, "store" | "logger">> & SchedulerOptions;

  constructor(opts: SchedulerOptions) {
    this.#o = {
      clock: () => new Date(),
      setTimer: (fn, ms) => setTimeout(fn, ms).unref(),
      clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
      ...opts,
    };
  }

  add(job: JobDefinition): void {
    if (this.#jobs.has(job.id)) throw new Error(`Job duplicado: ${job.id}`);
    this.#jobs.set(job.id, job);
    if (!this.#stopped) this.#arm(job);
  }

  start(): void {
    this.#stopped = false;
    if (this.#shutdown.signal.aborted) this.#shutdown = new AbortController();
    for (const job of this.#jobs.values()) this.#arm(job);
  }

  /**
   * Para de agendar e espera os jobs em andamento terminarem: o encerramento só fecha o banco
   * depois disso (um backup no meio não fica com o banco fechado por baixo).
   */
  async stop(): Promise<void> {
    this.#stopped = true;
    for (const h of this.#timers.values()) this.#o.clearTimer(h);
    this.#timers.clear();
    this.#shutdown.abort();
    await Promise.allSettled(this.#running.values());
  }

  /** Pausa as execuções (restauração); os timers continuam e re-tentam ao retomar. */
  pause(): void {
    this.#paused = true;
  }

  resume(): void {
    this.#paused = false;
    this.reschedule();
  }

  /** Recalcula todos os horários (ex.: após mudar `backup.schedule`). */
  reschedule(): void {
    if (this.#stopped) return;
    for (const job of this.#jobs.values()) this.#arm(job);
  }

  #arm(job: JobDefinition): void {
    const prev = this.#timers.get(job.id);
    if (prev !== undefined) this.#o.clearTimer(prev);
    this.#timers.delete(job.id);
    const now = this.#o.clock();
    const last = this.#o.store.load()[job.id];
    const at = nextRun(job, now, last);
    if (!at) return;
    const delay = Math.max(0, at.getTime() - now.getTime());
    // setTimeout aceita no máximo ~24,8 dias; reagenda em blocos
    const capped = Math.min(delay, 2 ** 31 - 1);
    this.#timers.set(
      job.id,
      this.#o.setTimer(() => {
        if (capped < delay) this.#arm(job);
        else void this.#fire(job);
      }, capped),
    );
  }

  async #fire(job: JobDefinition): Promise<void> {
    if (this.#stopped) return;
    // o horário pode ter sido desativado depois de o timer ser armado
    if (typeof job.dailyAt === "function" && job.dailyAt() === null) {
      this.#arm(job);
      return;
    }
    if (this.#paused || this.#running.has(job.id)) {
      this.#timers.set(
        job.id,
        this.#o.setTimer(() => void this.#fire(job), 60_000),
      );
      return;
    }
    const day = localDay(this.#o.clock());
    const state = this.#o.store.load();
    if (state[job.id] === day) {
      this.#arm(job);
      return;
    }
    // marca antes de rodar: uma queda no meio não repete o job no mesmo dia
    this.#o.store.save({ ...state, [job.id]: day });
    const run = Promise.resolve().then(() => job.run(this.#shutdown.signal));
    this.#running.set(job.id, run);
    try {
      await run;
      this.#o.logger.info("job concluído", { job: job.id });
    } catch (err) {
      this.#o.logger.error("job falhou", { job: job.id, err });
    } finally {
      this.#running.delete(job.id);
      if (!this.#stopped) this.#arm(job);
    }
  }
}
