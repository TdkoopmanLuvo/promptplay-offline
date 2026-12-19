/**
 * Vloer Valt: the level design comes from PromptPlay's own local AI (Ollama, model set by env, luvo-core on Tom's Mac).
 * Each level is one brief; the normal pipeline (local AI + safety check + playtest) turns it into a GameSpec.
 * Nothing leaves this machine. Run from the repo root:
 *   PROMPTPLAY_AI_PROVIDER=ollama PROMPTPLAY_OLLAMA_GENERATION_MODEL=luvo-core:0.1 PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL=luvo-core:0.1 \
 *   npx vitest run --config export/vloer-valt/vitest.design.config.ts
 * Writes export/vloer-valt/levels/NN.json plus design-log.json (brief, seconds, model, outcome).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { test } from "vitest";
import { createGame } from "@/pipeline/run";
import { pipelineDeps, modelInfo } from "@/server/deps";
import { BRIEFS } from "./briefs";
export { BRIEFS };


test("vloer valt: levels ontwerpen met de eigen AI", async () => {
  const dir = new URL("./levels/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  const only = process.env.VV_ONLY ? process.env.VV_ONLY.split(",").map(Number) : null;
  const log: unknown[] = [];
  for (const [i, brief] of BRIEFS.entries()) {
    const n = i + 1;
    if (only && !only.includes(n)) continue;
    const t0 = Date.now();
    let r = await createGame(pipelineDeps(undefined, "vloer-valt-design"), brief);
    for (let attempt = 2; attempt <= 3 && !(r as { spec?: unknown }).spec; attempt++) r = await createGame(pipelineDeps(undefined, "vloer-valt-design"), brief);
    const secs = Math.round((Date.now() - t0) / 100) / 10;
    const spec = (r as { spec?: unknown }).spec;
    log.push({ level: n, brief, seconds: secs, model: modelInfo(), ok: Boolean(spec), outcome: spec ? undefined : r });
    console.log(`level ${n}: ${spec ? "ok" : "niet gelukt"} in ${secs}s`);
    if (spec) writeFileSync(new URL(`${String(n).padStart(2, "0")}.json`, dir), JSON.stringify(spec, null, 2) + "\n");
  }
  writeFileSync(new URL(`design-log${only ? "-" + only.join("_") : ""}.json`, dir), JSON.stringify(log, null, 2) + "\n");
}, 3_600_000);
