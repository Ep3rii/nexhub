import { type CidrList, parseAddress } from "./cidr.ts";

/**
 * Resolve o IP de origem (research R8). `X-Forwarded-For` só é considerado quando a conexão
 * vem de um proxy confiável; a lista é lida da direita para a esquerda, pulando os proxies
 * confiáveis, e o primeiro endereço não confiável é o cliente.
 */
export function resolveClientIp(
  remoteAddress: string | undefined,
  forwardedFor: string | undefined,
  trusted: CidrList,
): string {
  const remote = normalize(remoteAddress) ?? "0.0.0.0";
  if (trusted.size === 0 || !forwardedFor || !trusted.contains(remote)) return remote;
  const hops = forwardedFor
    .split(",")
    .map((s) => normalize(s))
    .filter((s): s is string => s !== null);
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i]!;
    if (!trusted.contains(hop)) return hop;
  }
  return hops[0] ?? remote;
}

/** Forma canônica para logs e comparação; IPv4 mapeado vira IPv4 puro. */
export function normalize(raw: string | undefined): string | null {
  if (!raw) return null;
  const parsed = parseAddress(raw.trim());
  if (!parsed) return null;
  if (parsed.family === 4) {
    const v = parsed.value;
    return [24n, 16n, 8n, 0n].map((s) => ((v >> s) & 0xffn).toString()).join(".");
  }
  let t = raw.trim();
  if (t.startsWith("[") && t.endsWith("]")) t = t.slice(1, -1);
  const zone = t.indexOf("%");
  return (zone >= 0 ? t.slice(0, zone) : t).toLowerCase();
}
