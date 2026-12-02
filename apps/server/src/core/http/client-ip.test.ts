import { describe, expect, it } from "vitest";
import { CidrList, parseAddress, parseCidr } from "./cidr.ts";
import { normalize, resolveClientIp } from "./client-ip.ts";

describe("cidr", () => {
  it("avalia IPv4, IPv6 e IPv4 mapeado", () => {
    const list = new CidrList(["10.0.0.0/8", "192.168.1.0/24", "fc00::/7", "::1/128"]);
    expect(list.contains("10.20.30.40")).toBe(true);
    expect(list.contains("::ffff:10.1.2.3")).toBe(true);
    expect(list.contains("192.168.2.1")).toBe(false);
    expect(list.contains("fd12:3456::1")).toBe(true);
    expect(list.contains("::1")).toBe(true);
    expect(list.contains("2001:db8::1")).toBe(false);
    expect(list.contains("lixo")).toBe(false);
    expect(new CidrList(["0.0.0.0/0"]).contains("8.8.8.8")).toBe(true);
  });

  it("recusa CIDR inválido", () => {
    expect(parseCidr("10.0.0.0/33")).toBeNull();
    expect(parseCidr("10.0.0.0")).toBeNull();
    expect(parseCidr("::/129")).toBeNull();
    expect(() => new CidrList(["x"])).toThrow();
    expect(parseAddress("[::1]")?.family).toBe(6);
  });
});

describe("resolveClientIp", () => {
  const trusted = new CidrList(["10.0.0.5/32", "10.0.0.6/32"]);

  it("sem proxy confiável usa o endereço da conexão e ignora o cabeçalho", () => {
    expect(resolveClientIp("203.0.113.9", "1.2.3.4", trusted)).toBe("203.0.113.9");
    expect(resolveClientIp("::ffff:192.168.0.7", undefined, new CidrList([]))).toBe("192.168.0.7");
  });

  it("de proxy confiável, usa o primeiro salto não confiável da direita", () => {
    expect(resolveClientIp("10.0.0.5", "198.51.100.1, 192.168.0.50", trusted)).toBe("192.168.0.50");
    expect(resolveClientIp("10.0.0.5", "192.168.0.50, 10.0.0.6", trusted)).toBe("192.168.0.50");
    // cliente forjando o cabeçalho: o valor mais à esquerda não é usado
    expect(resolveClientIp("10.0.0.5", "127.0.0.1, 203.0.113.7", trusted)).toBe("203.0.113.7");
  });

  it("normaliza endereços", () => {
    expect(normalize("::FFFF:10.0.0.1")).toBe("10.0.0.1");
    expect(normalize("FE80::1%eth0")).toBe("fe80::1");
    expect(normalize("nada")).toBeNull();
  });
});
