import { describe, expect, it } from "vitest";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { OllamaClassifier } from "@/ai/ollama";
import { createGame } from "@/pipeline/run";
import { deps } from "../../pipeline/fakes";

const live = process.env.PROMPTPLAY_CUSTOM_ARENA_PROBE === "true";
const cfg = {
  url: "http://127.0.0.1:11435", generationModel: "qwen2.5:1.5b",
  coinDesignModel: "promptplay-custom:coin-v1", arenaDesignModel: "promptplay-custom:arena-v1",
  classifierModel: "qwen3:1.7b", generationTimeoutMs: 90_000, classifierTimeoutMs: 60_000,
  numCtx: 2048, classifierNumCtx: 2048, classifierThink: false,
};

describe.skipIf(!live)("two-archetype candidate with actual server safety and playtest", () => {
  const prompts = [
    ["A one-player coin collection game, no enemies. Most coins in 30 seconds wins.", "coin", 30],
    ["Maak een spel voor één speler waarin je in 90 seconden zoveel mogelijk munten verzamelt, zonder vijanden.", "coin", 90],
    ["Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden met schilden.", "survive", 60],
    ["Make a game where you dodge falling blocks for 300 seconds.", "survive", 300],
    ["A coin race against 2 bots. Most coins in 1 minute wins. Add falling blocks to dodge and speed and shield pickups.", "coin", 60],
  ] as const;
  const titles: string[] = [];
  it.each(prompts)("builds a real playable %s", async (prompt, kind, seconds) => {
    const started = Date.now();
    const result = await createGame(deps(new LuvoGameInterpreter(cfg, fetch, "compact"), new OllamaClassifier(cfg), {maxRepairs: 0}).deps, prompt);
    console.log(JSON.stringify({kind,seconds,ok:result.ok,error:result.ok?null:result.kind,latencyMs:Date.now()-started,model:result.stats.usage.map(u=>u.model)}));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    titles.push(result.spec.meta.title);
    expect(result.stats.usage.some(u => u.model === "ollama:promptplay-custom:arena-v1")).toBe(true);
    expect(result.spec.winCondition.type).toBe(kind === "coin" ? "most_points" : "survive");
    expect(result.spec.round.maxDurationSec).toBe(seconds);
    if (prompt.includes("met schilden")) expect(result.spec.pickups.some(p=>p.kind==="shield")).toBe(true);
    if (prompt.includes("2 bots")) { expect(result.spec.players.controllers).toEqual(["human","bot","bot"]); expect(result.spec.hazards.some(h=>h.kind==="falling_block")).toBe(true); }
  }, 180_000);
  it("produces varied presentations in this short live sample", () => {
    expect(new Set(titles).size).toBeGreaterThanOrEqual(2);
  });
});
