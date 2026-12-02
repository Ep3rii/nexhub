import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: ["apps/server", "apps/web", "packages/shared"],
  },
});
