import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 30000,
    hookTimeout: 30000,
    poolOptions: {
      forks: {
        singleFork: true, // Run tests sequentially for DB consistency
      },
    },
  },
  resolve: {
    alias: {
      "@": "./src",
    },
  },
});
