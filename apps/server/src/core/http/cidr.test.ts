import { describe, expect, it } from "vitest";
import { CidrList, parseAddress, parseCidr } from "./cidr.ts";

describe("CIDR", () => {
  it.each([
    ["192.168.0.0/16", "192.168.255.1", true],
    ["192.168.0.0/16", "192.169.0.1", false],
    ["10.0.0.0/8", "10.200.3.4", true],
    ["127.0.0.1/32", "127.0.0.1", true],
    ["127.0.0.1/32", "127.0.0.2", false],
    ["0.0.0.0/0", "8.8.8.8", true],
    ["::1/128", "::1", true],
    ["fc00::/7", "fd12:3456::1", true],
    ["fc00::/7", "fe80::1", false],
    ["2001:db8::/32", "2001:db8:ffff::1", true],
    // IPv4 mapeado em IPv6 casa com a faixa IPv4
    ["192.168.0.0/16", "::ffff:192.168.1.1", true],
    // famílias diferentes não se misturam
    ["0.0.0.0/0", "::2", false],
  ])("%s contém %s → %s", (cidr, addr, expected) => {
    expect(new CidrList([cidr]).contains(addr)).toBe(expected);
  });

  it("rejeita entradas inválidas", () => {
    for (const bad of ["300.1.1.1/8", "10.0.0.0/33", "::1/129", "abc/8", "10.0.0.0"]) {
      expect(parseCidr(bad), bad).toBeNull();
    }
    expect(parseAddress("não é ip")).toBeNull();
    expect(new CidrList(["10.0.0.0/8"]).contains("lixo")).toBe(false);
    expect(() => new CidrList(["10.0.0.0/99"])).toThrow();
  });
});
