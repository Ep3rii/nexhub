import { describe, expect, it } from "vitest";
import { silentLogger } from "../log/index.ts";
import type { JobDefinition } from "../modules/types.ts";
import { localDay, nextRun, Scheduler } from "./scheduler.ts";

/** Relógio e timers falsos controlados pelo teste. */
function fakeEnv(start: Date) {
  let now = start.getTime();
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let seq = 0;
  return {
    clock: () => new Date(now),
    setTimer: (fn: () => void, ms: number) => {
      const id = ++seq;
      timers.push({ at: now + ms, fn, id });
      return id;
    },
    clearTimer: (h: unknown) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    async advance(ms: number) {
      const target = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > target) break;
        timers.shift();
        now = t.at;
        t.fn();
        await new Promise((r) => setTimeout(r, 0));
      }
      now = target;
    },
  };
}

function memoryStore(initial: Record<string, string> = {}) {
  let state = { ...initial };
  return {
    load: () => ({ ...state }),
    save: (s: Record<string, string>) => (state = { ...s }),
    peek: () => state,
  };
}

describe("nextRun", () => {
  const job = (dailyAt: JobDefinition["dailyAt"]): JobDefinition => ({ id: "j", dailyAt, run() {} });
  const now = new Date(2026, 11, 2, 10, 0, 0);

  it("agenda para hoje se o horário ainda não chegou", () => {
    expect(nextRun(job("14:30"), now, undefined)).toEqual(new Date(2026, 11, 2, 14, 30));
  });

  it("recupera atraso pequeno e pula para amanhã se já rodou hoje", () => {
    expect(nextRun(job("02:00"), now, undefined)).toEqual(now);
    expect(nextRun(job("02:00"), now, localDay(now))).toEqual(new Date(2026, 11, 3, 2, 0));
    expect(nextRun(job("02:00"), new Date(2026, 11, 2, 23, 0), undefined)).toEqual(
      new Date(2026, 11, 3, 2, 0),
    );
  });

  it("horário dinâmico nulo desativa", () => {
    expect(
      nextRun(
        job(() => null),
        now,
        undefined,
      ),
    ).toBeNull();
  });
});

describe("Scheduler", () => {
  it("roda uma vez por dia e não repete após reinício no mesmo dia", async () => {
    const env = fakeEnv(new Date(2026, 11, 2, 1, 0, 0));
    const store = memoryStore();
    let runs = 0;
    const job: JobDefinition = { id: "backup.daily", dailyAt: "02:00", run: () => void runs++ };
    const s1 = new Scheduler({ logger: silentLogger, store, ...env });
    s1.add(job);
    s1.start();
    await env.advance(60 * 60 * 1000 + 1000);
    expect(runs).toBe(1);
    expect(store.peek()["backup.daily"]).toBe("2026-12-02");
    s1.stop();

    // "reinício" no mesmo dia: novo agendador com o mesmo estado persistido
    const s2 = new Scheduler({ logger: silentLogger, store, ...env });
    s2.add(job);
    s2.start();
    await env.advance(60 * 60 * 1000);
    expect(runs).toBe(1);
    await env.advance(24 * 60 * 60 * 1000);
    expect(runs).toBe(2);
    s2.stop();
  });

  it("pausado, adia a execução até retomar; falha do job não derruba o agendador", async () => {
    const env = fakeEnv(new Date(2026, 11, 2, 1, 59, 0));
    const store = memoryStore();
    const calls: string[] = [];
    const s = new Scheduler({ logger: silentLogger, store, ...env });
    s.add({
      id: "x",
      dailyAt: "02:00",
      run: () => {
        calls.push("x");
        throw new Error("falhou");
      },
    });
    s.start();
    s.pause();
    await env.advance(5 * 60 * 1000);
    expect(calls).toEqual([]);
    s.resume();
    await env.advance(1000);
    expect(calls).toEqual(["x"]);
    s.stop();
  });

  it("encerrar espera o job em andamento e avisa pelo sinal (o banco só fecha depois)", async () => {
    const env = fakeEnv(new Date(2026, 11, 2, 2, 30, 0)); // atraso pequeno: roda ao subir
    const s = new Scheduler({ logger: silentLogger, store: memoryStore(), ...env });
    let finish = () => {};
    let seen: AbortSignal | undefined;
    let finished = false;
    s.add({
      id: "lento",
      dailyAt: "02:00",
      run: async (signal) => {
        seen = signal;
        await new Promise<void>((r) => {
          finish = r;
        });
        finished = true;
      },
    });
    s.start();
    await env.advance(0);
    expect(seen?.aborted).toBe(false);

    let stopped = false;
    const stopping = s.stop().then(() => {
      stopped = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(seen?.aborted).toBe(true);
    expect(stopped).toBe(false);
    finish();
    await stopping;
    expect(finished).toBe(true);
  });
});

describe("mudança de horário (revisão T114)", () => {
  it("desativar depois de armar impede a execução; reagendar arma o horário novo", async () => {
    const env = fakeEnv(new Date(2026, 11, 2, 10, 0, 0));
    let config: string | null = "14:00";
    let runs = 0;
    const s = new Scheduler({ logger: silentLogger, store: memoryStore(), ...env });
    s.add({ id: "b", dailyAt: () => config, run: () => void runs++ });
    s.start();

    config = null; // desativado no painel, sem reagendar
    await env.advance(5 * 3_600_000);
    expect(runs).toBe(0);

    config = "16:00"; // reativado em outro horário: o painel chama reschedule()
    s.reschedule();
    await env.advance(30 * 60_000); // 15:30
    expect(runs).toBe(0);
    await env.advance(31 * 60_000); // 16:01
    expect(runs).toBe(1);
    s.stop();
  });
});
