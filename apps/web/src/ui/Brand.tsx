import logoUrl from "../assets/brand/nexhub-logo-horizontal.svg";
import symbolDarkUrl from "../assets/brand/nexhub-simbolo-negativo.svg";
import { cn } from "./cn.ts";

/**
 * Marca Nexhub (design/marca). Logo horizontal para fundo claro; símbolo negativo para fundo
 * escuro. Altura mínima do guia: 24 px no horizontal.
 */
export function BrandLogo({ className }: { className?: string }) {
  return <img src={logoUrl} alt="Nexhub" className={cn("h-8 w-auto", className)} />;
}

/** Só o símbolo, para fundo escuro. Decorativo quando o nome aparece ao lado (`alt=""`). */
export function BrandSymbol({ className, label = "" }: { className?: string; label?: string }) {
  return <img src={symbolDarkUrl} alt={label} className={cn("size-8", className)} />;
}
