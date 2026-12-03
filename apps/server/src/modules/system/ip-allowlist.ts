import { CidrList } from "../../core/http/cidr.ts";
import type { CoreContext, IpAllowlist } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";

/**
 * Provider `ipAllowlist` (FR-010a): faixas de `access.ipRanges`, recompiladas só quando a
 * versão da configuração muda.
 */
export function createIpAllowlist(ctx: Pick<CoreContext, "service" | "db">): IpAllowlist {
  // a geração do banco entra na chave: depois de uma restauração a versão pode coincidir
  let cached: { version: number; generation: number; list: CidrList } | null = null;
  return {
    allows(ip) {
      const { value, version } = ctx.service<SettingsService>("system").get("access.ipRanges");
      const generation = ctx.db.generation;
      if (!cached || cached.version !== version || cached.generation !== generation) {
        cached = { version, generation, list: new CidrList(value.map((r) => r.cidr)) };
      }
      return cached.list.contains(ip);
    },
  };
}
