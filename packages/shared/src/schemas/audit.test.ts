import { describe, expect, it } from "vitest";
import { auditFilterSchema } from "./audit.ts";

describe("auditFilterSchema", () => {
  it("compara `from` e `to` como instantes, não como texto (fusos diferentes)", () => {
    // 10:00-03:00 = 13:00Z, depois de 12:00Z, embora "…T10" < "…T12" no texto
    expect(
      auditFilterSchema.safeParse({ from: "2026-12-01T10:00:00-03:00", to: "2026-12-01T12:00:00Z" }).success,
    ).toBe(false);
    // 12:00Z vem antes de 10:00-03:00 (13:00Z), embora "…T12" > "…T10" no texto
    expect(
      auditFilterSchema.safeParse({ from: "2026-12-01T12:00:00Z", to: "2026-12-01T10:00:00-03:00" }).success,
    ).toBe(true);
  });

  it("recusa período vazio ou invertido", () => {
    const at = "2026-12-01T12:00:00Z";
    expect(auditFilterSchema.safeParse({ from: at, to: at }).success).toBe(false);
    expect(auditFilterSchema.safeParse({ from: "2026-12-02T00:00:00Z", to: at }).success).toBe(false);
  });
});
