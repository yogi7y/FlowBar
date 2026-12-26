import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
export default defineConfig({
  resolve: {
    alias: { "@luma/core": resolve("vendor/luma/packages/core/src/index.ts") },
  },
});
