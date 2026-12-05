import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "web",
    environment: "jsdom",
    // as telas do painel carregam chunks preguiçosos; com a suíte inteira em paralelo isso demora
    testTimeout: 20000,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "test/**/*.test.ts"],
  },
});
