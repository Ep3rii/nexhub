import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createLogger, redact } from "./index.ts";

describe("logger", () => {
  it("redige chaves sensíveis em qualquer nível", () => {
    const out = redact({
      user: "ana",
      password: "x",
      nested: { csrfToken: "t", Cookie: "c", list: [{ backupPassword: "p" }] },
      sessionSecret: "s",
    });
    expect(out).toEqual({
      user: "ana",
      password: "[redigido]",
      nested: { csrfToken: "[redigido]", Cookie: "[redigido]", list: [{ backupPassword: "[redigido]" }] },
      sessionSecret: "[redigido]",
    });
  });

  it("escreve JSON por linha respeitando o nível e os vínculos", () => {
    const lines: string[] = [];
    const log = createLogger({ level: "info", sink: (l) => lines.push(l), stdout: false });
    log.debug("ignorado");
    log.child({ ref: "abc" }).warn("aviso", { password: "segredo", n: 1 });
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]!);
    expect(entry).toMatchObject({ level: "warn", msg: "aviso", ref: "abc", password: "[redigido]", n: 1 });
  });

  it("grava arquivo diário e apaga os mais antigos que a retenção", () => {
    const dir = mkdtempSync(join(tmpdir(), "nexhub-log-"));
    writeFileSync(join(dir, "app-2026-01-01.log"), "x\n");
    writeFileSync(join(dir, "app-2026-11-30.log"), "x\n");
    const log = createLogger({
      level: "info",
      dir,
      stdout: false,
      sink: () => {},
      now: () => new Date("2026-12-02T10:00:00Z"),
    });
    log.info("oi");
    const files = readdirSync(dir).sort();
    expect(files).toEqual(["app-2026-11-30.log", "app-2026-12-02.log"]);
    expect(existsSync(join(dir, "app-2026-01-01.log"))).toBe(false);
  });
});
