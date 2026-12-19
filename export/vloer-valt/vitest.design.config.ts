import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Runs only the level-design script (export/vloer-valt/design.ai.ts); never part of `npm test`.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../../src", import.meta.url)),
      "server-only": fileURLToPath(new URL("../../tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: { include: [`export/vloer-valt/${process.env.VV_FILE ?? "design.ai.ts"}`], environment: "node", testTimeout: 3_600_000 },
});
