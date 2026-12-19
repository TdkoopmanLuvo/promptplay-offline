/**
 * Vloer Valt: the soundtrack plan per level comes from the same local AI (bounded plan: style, energy, mood,
 * tempo); the browser's own music engine plays it. Run after design.ai.ts, with the same env, from the repo root:
 *   VV_FILE=music.ai.ts npx vitest run --config export/vloer-valt/vitest.design.config.ts
 * Writes levels/NN.music.json and music-log.json (which choices the AI made, per level).
 */
import { writeFileSync } from "node:fs";
import { test } from "vitest";
import { LuvoClient } from "@/ai/luvo/core";
import { OLLAMA_SCHEMA_OPTIONS } from "@/ai/ollama";
import { toStructuredSchema } from "@/ai/structured-schema";
import { explainMerge, MUSIC_PLAN_PROMPT, MUSIC_PLAN_SCHEMA, songForRequest } from "@/music/plan";
import { serverConfig } from "@/server/config";

export const MUSIC_BRIEFS = [
  "Vrolijke synthwave voor een rustig eerste game-level, opbouwend",
  "Koele chiptune voor een ijs-level, licht spannend",
  "Neon dance-beat, energiek, voor een arcade-level",
  "Stoere rock voor een lava-level met zagen",
  "Snelle vrolijke funk voor een snoep-level",
  "Spannende techno, snel, voor een klein arena-level",
  "Donkere synthwave voor een ijs-level met vijanden",
  "Drum and bass, wild en snel, voor golven die instorten",
  "Mysterieuze techno voor een doolhof-level",
  "Episch en heel wild voor de finale van een arcade-game",
];

test("vloer valt: soundtrack per level met de eigen AI", async () => {
  const o = serverConfig().ollama;
  const client = new LuvoClient({ url: o.url, model: o.classifierModel, timeoutMs: 120_000, maxOutputTokens: 80, numCtx: o.classifierNumCtx ?? o.numCtx, think: o.classifierThink ?? o.think });
  const log: unknown[] = [];
  for (const [i, description] of MUSIC_BRIEFS.entries()) {
    const n = String(i + 1).padStart(2, "0");
    const result = await client.execute({ system: MUSIC_PLAN_PROMPT, user: JSON.stringify({ description }), schema: MUSIC_PLAN_SCHEMA, format: toStructuredSchema(MUSIC_PLAN_SCHEMA, OLLAMA_SCHEMA_OPTIONS), temperature: 0.5 });
    const x = explainMerge(result.data, description);
    const { song } = songForRequest(x, description, i);
    writeFileSync(new URL(`./levels/${n}.music.json`, import.meta.url), JSON.stringify(song.music, null, 2) + "\n");
    log.push({ level: i + 1, description, model: o.classifierModel, plan: x.plan, origins: x.origins, music: song.music });
    console.log(`muziek ${n}: ${song.music.style} ${song.music.bpm} bpm`);
  }
  writeFileSync(new URL("./levels/music-log.json", import.meta.url), JSON.stringify(log, null, 2) + "\n");
}, 3_600_000);
