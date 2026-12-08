import type { PublicCache, ServerModule, SessionInfo } from "../../src/core/modules/types.ts";

/**
 * Módulo de teste que registra um `publicFiles` de cada variante (T008). O núcleo não conhece
 * nenhum módulo de produto: os testes de `core/http/public-files.ts` usam só este.
 *
 * Regra de acesso (decidida aqui, como faria um módulo real):
 * - nome começando com `pub` → público (`immutable`);
 * - `priv` → exige sessão de qualquer canal sem troca de senha pendente (`no-store`);
 * - `async-pub` → público, decidido de forma assíncrona (`lookup` devolve uma Promise);
 * - qualquer outro → `null` (404; `async-…` também assíncrono).
 */

export const TEST_FILES_DIR = "uploads/test-files";
export const TEST_FILES_MOUNT = "/test-files";
export const TEST_GEN_MOUNT = "/test-gen";

export interface PublicFilesCall {
  kind: "dir" | "generated";
  name: string;
  session: SessionInfo | null;
}

function decide(name: string, session: SessionInfo | null): PublicCache | null {
  if (name.startsWith("pub")) return "immutable";
  if (name.startsWith("priv")) return session && !session.user.mustChangePassword ? "no-store" : null;
  return null;
}

export function publicFilesTestModule(calls: PublicFilesCall[] = []): ServerModule {
  return {
    name: "testfiles",
    migrations: [],
    publicFiles: [
      {
        mount: TEST_FILES_MOUNT,
        namePattern: /^[a-z0-9-]{1,40}\.(png|txt)$/,
        kind: "dir",
        dir: TEST_FILES_DIR,
        lookup(name, session) {
          calls.push({ kind: "dir", name, session });
          if (name.startsWith("async")) {
            return new Promise((res) =>
              setTimeout(
                () =>
                  res(name.startsWith("async-pub") ? { contentType: "image/png", cache: "immutable" } : null),
                1,
              ),
            );
          }
          const cache = decide(name, session);
          if (!cache) return null;
          return { contentType: name.endsWith(".png") ? "image/png" : "text/plain; charset=utf-8", cache };
        },
      },
      {
        mount: TEST_GEN_MOUNT,
        namePattern: /^[a-z0-9-]{1,40}\.css$/,
        kind: "generated",
        produce(name, session) {
          calls.push({ kind: "generated", name, session });
          const cache = decide(name, session);
          if (!cache) return null;
          return { body: `.x{color:red}/*${name}*/`, contentType: "text/css; charset=utf-8", cache };
        },
      },
    ],
  };
}
