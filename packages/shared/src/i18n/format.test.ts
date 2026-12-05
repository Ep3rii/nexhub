import { describe, expect, it } from "vitest";
import { formatBytes, formatDate, formatDateTime, formatNumber, formatRatio, formatTime } from "./format.ts";

// T031: formatos pt-BR (FR-044, Constituição VII).

describe("format pt-BR", () => {
  const instante = "2026-12-04T17:32:00Z";

  it("data e hora no formato brasileiro, sem vírgula e em 24 h", () => {
    expect(formatDateTime(instante, { timeZone: "America/Sao_Paulo" })).toBe("04/12/2026 14:32");
    expect(formatDateTime(new Date("2026-01-02T03:04:00Z"), { timeZone: "UTC" })).toBe("02/01/2026 03:04");
    expect(formatDateTime(Date.UTC(2026, 11, 4, 23, 5), { timeZone: "UTC" })).toBe("04/12/2026 23:05");
    expect(formatDate(instante, { timeZone: "America/Sao_Paulo" })).toBe("04/12/2026");
    expect(formatTime(instante, { timeZone: "America/Sao_Paulo" })).toBe("14:32");
    expect(formatTime("2026-12-04T00:00:00Z", { timeZone: "UTC" })).toBe("00:00");
  });

  it("valores ausentes ou inválidos", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime("x", { vazio: "Nunca" })).toBe("Nunca");
    expect(formatTime(undefined)).toBe("—");
  });

  it("números com ponto de milhar e vírgula decimal", () => {
    expect(formatNumber(1234)).toBe("1.234");
    expect(formatNumber(2000)).toBe("2.000");
    expect(formatNumber(12)).toBe("12");
    expect(formatNumber(1048576)).toBe("1.048.576");
    expect(formatNumber(1234.5)).toBe("1.234,5");
    expect(formatNumber(Number.NaN)).toBe("—");
  });

  it("tamanhos em MB com uma casa", () => {
    expect(formatBytes(2.3 * 1024 * 1024)).toBe("2,3 MB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5,0 MB");
    expect(formatBytes(1024 * 1024 * 1024)).toBe("1.024,0 MB");
    expect(formatBytes(0)).toBe("0,0 MB");
    expect(formatBytes(1000)).toBe("menos de 0,1 MB");
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(-1)).toBe("—");
  });

  it("tamanhos truncados, nunca arredondados (research R11)", () => {
    expect(formatBytes(2.39 * 1024 * 1024)).toBe("2,3 MB");
    expect(formatBytes(5 * 1024 * 1024 + 1)).toBe("5,0 MB");
    expect(formatBytes(5 * 1024 * 1024 - 1)).toBe("4,9 MB");
    expect(formatBytes(0.099 * 1024 * 1024)).toBe("menos de 0,1 MB");
    expect(formatBytes(0.1 * 1024 * 1024)).toBe("0,1 MB");
    expect(formatBytes(20 * 1024 * 1024)).toBe("20,0 MB");
  });

  it("razão de contraste truncada", () => {
    expect(formatRatio(4.5)).toBe("4,5:1");
    expect(formatRatio(4.499)).toBe("4,49:1");
    expect(formatRatio(4.4999999)).toBe("4,49:1");
    expect(formatRatio(17.594)).toBe("17,59:1");
    expect(formatRatio(21)).toBe("21:1");
    expect(formatRatio(3.12)).toBe("3,12:1");
    expect(formatRatio(0.29 + 1)).toBe("1,29:1");
  });

  it("nada em inglês nem ISO", () => {
    const all = [formatDateTime(instante, { timeZone: "UTC" }), formatNumber(1234.5), formatBytes(2_500_000)];
    for (const s of all) {
      expect(s).not.toMatch(/\d{4}-\d{2}-\d{2}|AM|PM|\d,\d{3}\b/);
    }
  });
});
