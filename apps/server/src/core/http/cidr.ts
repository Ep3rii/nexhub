import { isIP } from "node:net";

export interface ParsedAddress {
  family: 4 | 6;
  value: bigint;
}

export interface Cidr {
  family: 4 | 6;
  network: bigint;
  bits: number;
}

function ipv4ToBigInt(addr: string): bigint {
  return addr.split(".").reduce((acc, part) => (acc << 8n) | BigInt(Number(part)), 0n);
}

function ipv6ToBigInt(addr: string): bigint {
  let a = addr;
  // sufixo IPv4 embutido (::ffff:1.2.3.4)
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (v4?.[1]) {
    const n = ipv4ToBigInt(v4[1]);
    a = `${a.slice(0, -v4[1].length)}${((n >> 16n) & 0xffffn).toString(16)}:${(n & 0xffffn).toString(16)}`;
  }
  const [head = "", tail] = a.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined && tail !== "" ? tail.split(":") : [];
  const fill = tail === undefined ? 0 : 8 - h.length - t.length;
  const groups = [...h, ...Array(fill).fill("0"), ...t];
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(Number.parseInt(g || "0", 16)), 0n);
}

/** Normaliza o endereço; IPv4 mapeado em IPv6 (::ffff:a.b.c.d) vira IPv4. */
export function parseAddress(raw: string): ParsedAddress | null {
  let addr = raw.trim();
  if (addr.startsWith("[") && addr.endsWith("]")) addr = addr.slice(1, -1);
  const zone = addr.indexOf("%");
  if (zone >= 0) addr = addr.slice(0, zone);
  const family = isIP(addr);
  if (family === 4) return { family: 4, value: ipv4ToBigInt(addr) };
  if (family === 6) {
    const value = ipv6ToBigInt(addr);
    if (value >> 32n === 0xffffn) return { family: 4, value: value & 0xffffffffn };
    return { family: 6, value };
  }
  return null;
}

export function parseCidr(raw: string): Cidr | null {
  const [addr, prefix, extra] = raw.trim().split("/");
  if (!addr || prefix === undefined || extra !== undefined || !/^\d{1,3}$/.test(prefix)) return null;
  const family = isIP(addr);
  if (family !== 4 && family !== 6) return null;
  const bits = Number(prefix);
  const width = family === 4 ? 32 : 128;
  if (bits > width) return null;
  const value = family === 4 ? ipv4ToBigInt(addr) : ipv6ToBigInt(addr);
  const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(width - bits);
  return { family, network: value & mask, bits };
}

export function cidrContains(cidr: Cidr, addr: ParsedAddress): boolean {
  if (cidr.family !== addr.family) return false;
  const width = cidr.family === 4 ? 32 : 128;
  const mask = cidr.bits === 0 ? 0n : ((1n << BigInt(cidr.bits)) - 1n) << BigInt(width - cidr.bits);
  return (addr.value & mask) === cidr.network;
}

/** Lista de faixas pré-processada para consultas rápidas. */
export class CidrList {
  readonly #items: Cidr[];

  constructor(cidrs: string[]) {
    this.#items = cidrs.map((c) => {
      const parsed = parseCidr(c);
      if (!parsed) throw new Error(`CIDR inválido: ${c}`);
      return parsed;
    });
  }

  get size(): number {
    return this.#items.length;
  }

  contains(address: string): boolean {
    const a = parseAddress(address);
    return a !== null && this.#items.some((c) => cidrContains(c, a));
  }
}
