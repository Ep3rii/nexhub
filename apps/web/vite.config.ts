import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { pwaPlugin } from "./pwa/plugin.ts";

export default defineConfig({
  plugins: [react(), tailwindcss(), pwaPlugin({ iconsDir: join(import.meta.dirname, "public", "icons") })],
  // Marcador trocado pelo servidor a cada resposta pelo nonce da CSP (core/http/static.ts).
  html: { cspNonce: "__NEXHUB_CSP_NONCE__" },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:8020" },
  },
  build: {
    outDir: "../../dist/public",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        // só o React fica num chunk próprio (compartilhado pelo site e pelo painel); Radix e
        // ícones são usados só pelo painel e ficam nos chunks dele, fora do site público
        manualChunks(id) {
          const p = id.replaceAll("\\", "/");
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(p)) return "vendor-react";
          // o Zod e o `zod-config` (JIT desligado) no mesmo chunk, nessa ordem: qualquer chunk
          // que crie esquemas importa este e só roda depois do `z.config({ jitless: true })`.
          // Com o `zod-config` no chunk do painel, os chunks importados por ele (cliente da API
          // com esquemas no topo do módulo) rodavam antes e o teste de JIT do Zod violava a CSP
          // (`script-src` `eval`, e2e editor-csp; research R3). Só o painel carrega este chunk.
          if (/\/node_modules\/zod\//.test(p) || p.endsWith("/shared/src/schemas/zod-config.ts"))
            return "vendor-zod";
          return undefined;
        },
      },
    },
  },
});
