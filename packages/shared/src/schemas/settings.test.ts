import { describe, expect, it } from "vitest";
import { ipRangesSchema, isCidr, isSettingKey, securityParamsSchema, settingDefaults } from "./settings.ts";

describe("settings schemas", () => {
  it("valida CIDR IPv4 e IPv6", () => {
    for (const ok of ["10.0.0.0/8", "127.0.0.1/32", "::1/128", "fc00::/7", "2001:db8:0:0:0:0:0:1/64"]) {
      expect(isCidr(ok), ok).toBe(true);
    }
    for (const bad of [
      "10.0.0.0",
      "10.0.0.256/8",
      "10.0.0.0/33",
      "::1/129",
      "1::2::3/64",
      "abc/8",
      "10.0.0.0/8/1",
    ]) {
      expect(isCidr(bad), bad).toBe(false);
    }
  });

  it("recusa lista de faixas vazia", () => {
    expect(ipRangesSchema.safeParse([]).success).toBe(false);
  });

  it("aplica limites de security.params", () => {
    expect(securityParamsSchema.safeParse({ idleMinutes: 5 }).success).toBe(false);
    expect(securityParamsSchema.safeParse({ minPasswordLength: 9 }).success).toBe(false);
    expect(securityParamsSchema.parse({})).toMatchObject({ maxAttempts: 5, lockWindowMinutes: 15 });
  });

  it("conhece só as chaves listadas", () => {
    expect(isSettingKey("site.name")).toBe(true);
    expect(isSettingKey("toString")).toBe(false);
    expect(isSettingKey("site.unknown")).toBe(false);
    expect(settingDefaults["access.ipRanges"]?.length).toBe(6);
  });
});
