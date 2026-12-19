import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Standalone HTML5 build of "Vloer Valt" for itch.io / CrazyGames / our own site.
// Run from the repo root: npx vite build --config export/vloer-valt/vite.config.ts
// Output: export/vloer-valt/dist (relative paths, no server, no network calls).
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: { outDir: "dist", emptyOutDir: true, assetsInlineLimit: 0, sourcemap: false, target: "es2020" },
});
