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
          return undefined;
        },
      },
    },
  },
});
