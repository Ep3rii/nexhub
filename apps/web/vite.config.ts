import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Marcador trocado pelo servidor a cada resposta pelo nonce da CSP (core/http/static.ts).
  html: { cspNonce: "__MI_CSP_NONCE__" },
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
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("radix-ui") || id.includes("@radix-ui")) return "vendor-radix";
            if (id.includes("lucide-react")) return "vendor-icons";
            if (id.includes("react")) return "vendor-react";
          }
          return undefined;
        },
      },
    },
  },
});
