import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { silentLogger } from "../log/index.ts";
import { FAILED_MARKER, journalPath, recoverRestore, writeJournal } from "./restore-journal.ts";

/** Monta um data/ no meio de uma troca: `db` já trocado, `uploads` ainda não. */
function midSwap() {
  const data = mkdtempSync(join(tmpdir(), "nexhub-journal-"));
  const id = "r1";
  mkdirSync(join(data, `.previous-${id}`, "db"), { recursive: true });
  writeFileSync(join(data, `.previous-${id}`, "db", "app.sqlite"), "ATUAL");
  mkdirSync(join(data, "db"), { recursive: true });
  writeFileSync(join(data, "db", "app.sqlite"), "RESTAURADO");
  mkdirSync(join(data, "uploads"), { recursive: true });
  writeFileSync(join(data, "uploads", "a.txt"), "upload atual");
  mkdirSync(join(data, "tmp", `restore-${id}`, "uploads"), { recursive: true });
  return { data, id };
}

const journal = (id: string, stage: "prepared" | "swapped") => ({
  id,
  stage,
  paths: ["db", "uploads"],
  staging: `tmp/restore-${id}`,
  previous: `.previous-${id}`,
});

describe("recuperação do journal no boot", () => {
  it("sem journal não faz nada", () => {
    const data = mkdtempSync(join(tmpdir(), "nexhub-journal-"));
    expect(recoverRestore(data, silentLogger)).toBe("none");
  });

  it("prepared → devolve os caminhos anteriores e marca falha", () => {
    const { data, id } = midSwap();
    writeJournal(data, journal(id, "prepared"));
    expect(recoverRestore(data, silentLogger)).toBe("rolled-back");
    expect(readFileSync(join(data, "db", "app.sqlite"), "utf8")).toBe("ATUAL");
    expect(readFileSync(join(data, "uploads", "a.txt"), "utf8")).toBe("upload atual");
    expect(existsSync(join(data, `.previous-${id}`))).toBe(false);
    expect(existsSync(join(data, "tmp", `restore-${id}`))).toBe(false);
    expect(existsSync(journalPath(data))).toBe(false);
    expect(JSON.parse(readFileSync(join(data, FAILED_MARKER), "utf8"))).toEqual({ id });
  });

  it("journal ilegível é tratado como prepared", () => {
    const { data } = midSwap();
    writeFileSync(journalPath(data), "{ corrompido");
    expect(recoverRestore(data, silentLogger)).toBe("rolled-back");
    expect(readFileSync(join(data, "db", "app.sqlite"), "utf8")).toBe("ATUAL");
  });

  it("swapped → mantém o restaurado e só limpa", () => {
    const { data, id } = midSwap();
    writeJournal(data, journal(id, "swapped"));
    expect(recoverRestore(data, silentLogger)).toBe("completed");
    expect(readFileSync(join(data, "db", "app.sqlite"), "utf8")).toBe("RESTAURADO");
    expect(existsSync(join(data, `.previous-${id}`))).toBe(false);
    expect(existsSync(journalPath(data))).toBe(false);
    expect(existsSync(join(data, FAILED_MARKER))).toBe(false);
  });

  it("apaga sobra de restore.journal.tmp", () => {
    const data = mkdtempSync(join(tmpdir(), "nexhub-journal-"));
    writeFileSync(`${journalPath(data)}.tmp`, "{}");
    expect(recoverRestore(data, silentLogger)).toBe("none");
    expect(existsSync(`${journalPath(data)}.tmp`)).toBe(false);
  });
});
