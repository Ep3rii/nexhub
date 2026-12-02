import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import { isDiskLow, LOW_DISK_BYTES } from "./routes.ts";

const GiB = 1024 ** 3;
const plenty = () => ({ freeBytes: 50 * GiB, totalBytes: 100 * GiB });

describe("GET /api/v1/health (T043)", () => {
  it("responde 200 sem autenticação, só com status, db e disk", async () => {
    const t = await createTestApp({ moduleOptions: { system: { diskProbe: plenty } } });
    const res = await t.request("GET", "/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", db: "ok", disk: "ok" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("não expõe versões, caminhos nem números", async () => {
    const t = await createTestApp({
      config: { dataDir: "C:/segredo/dados" },
      moduleOptions: { system: { diskProbe: plenty } },
    });
    const body = await (await t.request("GET", "/health")).text();
    expect(body).not.toMatch(/segredo|dados|\d|node|version|versao/i);
  });

  it("disk: low com pouco espaço simulado (status continua ok)", async () => {
    const t = await createTestApp({
      moduleOptions: { system: { diskProbe: () => ({ freeBytes: 200 * 1024 ** 2, totalBytes: 100 * GiB }) } },
    });
    expect(await (await t.request("GET", "/health")).json()).toEqual({ status: "ok", db: "ok", disk: "low" });
  });

  it("falha ao medir o disco vira low, não 500", async () => {
    const t = await createTestApp({
      moduleOptions: {
        system: {
          diskProbe: () => {
            throw new Error("EACCES /srv/dados");
          },
        },
      },
    });
    const res = await t.request("GET", "/health");
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("srv");
  });

  it("503 sem tocar no banco durante a manutenção e com o banco fechado", async () => {
    const t = await createTestApp({ moduleOptions: { system: { diskProbe: plenty } } });
    t.ctx.maintenance.enter("restauração");
    const during = await t.request("GET", "/health");
    expect(during.status).toBe(503);
    expect(await during.json()).toEqual({ status: "unavailable" });
    t.ctx.maintenance.leave();
    t.db.close();
    expect((await t.request("GET", "/health")).status).toBe(503);
  });
});

describe("isDiskLow", () => {
  it("abaixo de 1 GiB ou de 5% do volume", () => {
    expect(isDiskLow({ freeBytes: LOW_DISK_BYTES - 1, totalBytes: 1000 * GiB })).toBe(true);
    expect(isDiskLow({ freeBytes: 4 * GiB, totalBytes: 100 * GiB })).toBe(true);
    expect(isDiskLow({ freeBytes: 6 * GiB, totalBytes: 100 * GiB })).toBe(false);
  });
});
