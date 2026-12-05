import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { testConfig } from "../test/helpers/app.ts";
import { FAILED_MARKER, writeJournal } from "./core/db/restore-journal.ts";
import { silentLogger } from "./core/log/index.ts";
import { DB_RELATIVE_PATH, type RunningApp, startApp } from "./main.ts";

const dirs: string[] = [];
const apps: RunningApp[] = [];

afterEach(async () => {
  for (const a of apps.splice(0)) await a.stop();
  for (const d of dirs.splice(0))
    rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function tempData() {
  const d = mkdtempSync(join(tmpdir(), "nexhub-main-"));
  dirs.push(d);
  return d;
}

async function start(dataDir: string) {
  const app = await startApp({ config: testConfig({ dataDir, port: 0 }), logger: silentLogger });
  apps.push(app);
  return app;
}

describe("main: sequência de boot", () => {
  it("cria o banco, aplica migrações e responde na porta com erros padronizados", async () => {
    const dataDir = tempData();
    const app = await start(dataDir);
    expect(existsSync(join(dataDir, DB_RELATIVE_PATH))).toBe(true);
    const versions = app.core.ctx.db
      .get()
      .prepare("SELECT DISTINCT module FROM system_migrations ORDER BY module")
      .all();
    expect(versions.map((v) => (v as { module: string }).module)).toEqual([
      "access",
      "audit",
      "auth",
      "backup",
      "directory",
      "site",
      "system",
    ]);
    expect(app.core.jobs.map((j) => j.id)).toContain("auth.cleanup");

    const res = await fetch(`http://127.0.0.1:${app.server.port}/api/v1/nao-existe`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string; ref: string } };
    expect(body.error.code).toBe("not_found");
    expect(res.headers.get("x-request-id")).toBe(body.error.ref);
  });

  it("o boot seguinte reaproveita o banco sem reaplicar migrações", async () => {
    const dataDir = tempData();
    const first = await start(dataDir);
    await first.stop();
    const second = await start(dataDir);
    const n = second.core.ctx.db.get().prepare("SELECT count(*) AS n FROM access_roles").get();
    expect(n).toEqual({ n: 3 });
  });

  it("stop fecha o servidor e o banco, e é idempotente", async () => {
    const app = await start(tempData());
    const port = app.server.port;
    await Promise.all([app.stop(), app.stop()]);
    await expect(fetch(`http://127.0.0.1:${port}/api/v1/x`)).rejects.toThrow();
    expect(() => app.core.ctx.db.get()).toThrow();
  });

  it("recupera um journal `prepared` antes de abrir o banco", async () => {
    const dataDir = tempData();
    const id = "abc123";
    // estado de uma restauração interrompida antes da troca: o banco atual foi movido para .previous
    mkdirSync(join(dataDir, `.previous-${id}`, "db"), { recursive: true });
    writeFileSync(join(dataDir, `.previous-${id}`, "db", "marker"), "anterior");
    writeJournal(dataDir, {
      id,
      stage: "prepared",
      paths: ["db"],
      staging: join(dataDir, "tmp", `restore-${id}`),
      previous: join(dataDir, `.previous-${id}`),
    });
    const app = await start(dataDir);
    // o módulo backup registra a falha na auditoria e consome o marcador
    expect(existsSync(join(dataDir, FAILED_MARKER))).toBe(false);
    const event = app.core.ctx.db
      .get()
      .prepare("SELECT outcome, summary FROM audit_events WHERE action = 'backup.restore'")
      .get() as { outcome: string; summary: string };
    expect(event.outcome).toBe("error");
    expect(JSON.parse(event.summary)).toMatchObject({ restauracao: id });
    expect(existsSync(join(dataDir, "db", "marker"))).toBe(true);
    expect(existsSync(join(dataDir, "restore.journal"))).toBe(false);
  });
});
