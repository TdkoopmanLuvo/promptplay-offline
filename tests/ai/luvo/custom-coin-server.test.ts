import { describe, expect, it } from "vitest";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { OllamaClassifier } from "@/ai/ollama";
import { createGame } from "@/pipeline/run";
import { deps } from "../../pipeline/fakes";

const live = process.env.PROMPTPLAY_CUSTOM_COIN_PROBE === "true";
const cfg = {
  url: "http://127.0.0.1:11435",
  generationModel: "qwen2.5:1.5b",
  coinDesignModel: process.env.PROMPTPLAY_CUSTOM_COIN_MODEL || "promptplay-custom:coin-v1",
  classifierModel: "qwen3:1.7b",
  generationTimeoutMs: 90_000,
  classifierTimeoutMs: 60_000,
  numCtx: 2048,
  classifierNumCtx: 2048,
  classifierThink: false,
};
describe.skipIf(!live)("isolated custom coin model through the real server pipeline", () => {
  it.each([
    ["A one-player coin collection game, no enemies. Most coins in 30 seconds wins.", 30],
    ["Een muntenspel voor één speler, zonder vijanden. Verzamel zoveel mogelijk munten in 90 seconden.", 90],
    ["Maak een spel voor één speler waarin je in 60 seconden zoveel mogelijk munten verzamelt, zonder vijanden.", 60],
    ["Maak een spel voor één speler waarbij je in 180 seconden zoveel mogelijk munten verzamelt, zonder vijanden.", 180],
    ["Make a single-player game where you collect as many coins as possible in 45 seconds with no enemies.", 45],
    ["Een muntenspel voor 1 speler, zonder vijanden. Verzamel zoveel mogelijk munten in 300 seconden.", 300],
  ])("creates and plays the bounded game with real classifier, %s", async (prompt, seconds) => {
    const start = Date.now();
    const result = await createGame(deps(new LuvoGameInterpreter(cfg, fetch, "compact"), new OllamaClassifier(cfg)).deps, prompt);
    console.log(JSON.stringify({ case: seconds, ok: result.ok, kind: result.ok ? null : result.kind, title: result.ok ? result.spec.meta.title : null, theme: result.ok ? result.spec.arena.theme : null, elapsedMs: Date.now() - start, stats: result.stats }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.winCondition).toMatchObject({ type: "most_points", seconds, source: "pickups" });
    expect(result.spec.enemies).toEqual([]);
    expect(result.spec.players.attack).toBeNull();
    expect(result.stats.usage.some((u) => u.model === "ollama:promptplay-custom:coin-v1")).toBe(true);
  }, 180_000);

  it("external readiness: builds and plays the suggested game with bots and pickups", async () => {
    const prompt = "A coin race against 2 bots. Most coins in 1 minute wins. Add falling blocks to dodge and speed and shield pickups.";
    const result = await createGame(deps(new LuvoGameInterpreter(cfg, fetch, "compact"), new OllamaClassifier(cfg)).deps, prompt);
    console.log(JSON.stringify({ case: "suggested", ok: result.ok, kind: result.ok ? null : result.kind, stats: result.stats }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.players.controllers).toEqual(["human", "bot", "bot"]);
    expect(result.spec.hazards.some((h) => h.kind === "falling_block")).toBe(true);
    expect(result.spec.pickups.map((p) => p.kind)).toEqual(["coin", "speed", "shield"]);
  }, 180_000);

  it.each([
    ["Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden.", 60],
    ["Make a game where you dodge falling blocks for 45 seconds.", 45],
    ["Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden met schilden.", 60],
  ])("external readiness: creates the bounded falling-block survival game %s", async (prompt, seconds) => {
    const start = Date.now();
    const result = await createGame(deps(new LuvoGameInterpreter(cfg, fetch, "compact"), new OllamaClassifier(cfg), { maxRepairs: 0 }).deps, prompt);
    console.log(JSON.stringify({ case: "free-form", ok: result.ok, kind: result.ok ? null : result.kind, elapsedMs: Date.now() - start, stats: result.stats }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.hazards.some((h) => h.kind === "falling_block")).toBe(true);
    expect(result.spec.winCondition).toMatchObject({ type: "survive", seconds });
    if (prompt.includes("met schilden")) expect(result.spec.pickups.some((p) => p.kind === "shield")).toBe(true);
  }, 180_000);

  it.each([
    "Maak een platformspel met munten en ladders.",
    "Maak een muntenspel met bewegende munten.",
  ])("external readiness: rejects unsupported mechanics without generation, %s", async (prompt) => {
    const result = await createGame(deps(new LuvoGameInterpreter(cfg, fetch, "compact"), new OllamaClassifier(cfg)).deps, prompt);
    console.log(JSON.stringify({ case: "unsupported", prompt, ok: result.ok, kind: result.ok ? null : result.kind, suggestion: result.ok ? null : result.suggestion, stats: result.stats }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("unsupported_request");
    expect(result.stats.aiCalls).toBe(0);
    expect(result.suggestion).toBeTruthy();
  }, 120_000);
});
