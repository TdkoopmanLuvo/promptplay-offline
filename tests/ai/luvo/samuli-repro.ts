/**
 * Explicit standalone probe for the tester feedback of 14 Nov 2026. Never loaded by the
 * website or the normal test suite. Bundle it (see docs/tester-feedback-2026-11-14.md) and run
 * it with LUVO_SERVER_PROBE=true next to the real Ollama. It sends only the synthetic
 * reconstructions below, writes no files and prints one JSON line per case.
 *
 * The same source builds against main (baseline) and against the fix branch, so it only
 * reads result fields defensively.
 */
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { OllamaClassifier } from "@/ai/ollama";
import { PermissiveLocalAbuseControls } from "@/boundaries/abuse";
import { createWorld, step } from "@/engine";
import { checkPromptSafety, createGame, modifyGame, type PipelineDeps, type PipelineResult } from "@/pipeline/run";
import { createSafetyPolicy, InMemoryAuditSink, resolveProfile } from "@/safety";
import { parseGameSpec, type GameSpec } from "@/spec/schema";

if (process.env.LUVO_SERVER_PROBE !== "true") throw Error("Explicit LUVO_SERVER_PROBE=true required");
const env = (k: string, d: string) => process.env[k] || d;
const cfg = {
  url: env("OLLAMA_URL", "http://127.0.0.1:11435"),
  generationModel: env("PROMPTPLAY_OLLAMA_GENERATION_MODEL", "qwen2.5:1.5b"),
  classifierModel: env("PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL", "qwen3:1.7b"),
  generationTimeoutMs: Number(env("PROMPTPLAY_OLLAMA_GENERATION_TIMEOUT_MS", "420000")),
  classifierTimeoutMs: Number(env("PROMPTPLAY_OLLAMA_CLASSIFIER_TIMEOUT_MS", "60000")),
  numCtx: Number(env("PROMPTPLAY_OLLAMA_NUM_CTX", "8192")),
  classifierNumCtx: Number(env("PROMPTPLAY_OLLAMA_CLASSIFIER_NUM_CTX", "2048")),
  classifierThink: env("PROMPTPLAY_OLLAMA_CLASSIFIER_THINK", "false") === "true",
};
const label = env("PROBE_LABEL", "unknown");
const deps: PipelineDeps & Record<string, unknown> = {
  interpreter: new LuvoGameInterpreter(cfg, fetch, "compact"),
  classifier: new OllamaClassifier(cfg),
  policy: createSafetyPolicy(),
  profile: resolveProfile(),
  abuse: new PermissiveLocalAbuseControls(),
  audit: new InMemoryAuditSink(),
  actorRef: "synthetic-feedback-probe",
  maxRepairs: Number(env("PROMPTPLAY_MAX_REPAIRS", "2")),
  // Same budget as the server on the fix branch; ignored by main.
  budgetMs: 12 * 60_000,
  attemptTimeoutMs: cfg.generationTimeoutMs + cfg.classifierTimeoutMs,
};

const TRADE_NL = "Maak een handelsspel met vijf grondstoffen, wisselende prijzen en acht concurrenten. Een ronde duurt vijf minuten.";
const FOOD_NL = "Een spel met vallend eten, platforms, concurrenten en voorwerpen die de speler beïnvloeden. Spelers kunnen andere spelers aanvallen.";
const FOOD_NO_ATTACK_NL = "Een spel met vallend eten, platforms, concurrenten en voorwerpen die de speler beïnvloeden.";
const CANDY_NL = "Verander de munten in verschillende snoepjes met verschillende effecten.";
const MOVING_NL = "Laat de munten een willekeurige richting op bewegen.";
const BASE = "A coin race in candy land. Most coins in 60 seconds wins.";
const ONE_RULE = "Make coins appear twice as often";

const shape = (s: GameSpec) => ({
  title: s.meta.title,
  floor: s.arena.initialFloor,
  controllers: s.players.controllers,
  abilities: s.players.abilities,
  attack: s.players.attack !== null,
  pickups: s.pickups.map((p) => `${p.kind}/${p.spawnEverySec}s/max${p.max}`),
  hazards: s.hazards.map((h) => `${h.kind}x${h.count}`),
  enemies: s.enemies.map((e) => `${e.tier}x${e.count}`),
  events: s.events.map((e) => e.action.kind),
  win: s.winCondition,
});

function report(name: string, r: PipelineResult, extra: Record<string, unknown> = {}) {
  const any = r as unknown as Record<string, unknown>;
  console.log(
    JSON.stringify({
      label,
      case: name,
      ok: r.ok,
      kind: r.ok ? null : r.kind,
      message: r.ok ? null : r.message,
      suggestion: any.suggestion ?? null,
      changes: r.ok ? r.changes : null,
      missing: any.missing ?? null,
      unsupported: (any.unsupported as unknown[] | undefined) ?? null,
      spec: r.ok ? shape(r.spec) : null,
      latencyMs: r.stats.latencyMs,
      aiCalls: r.stats.aiCalls,
      repairs: r.stats.repairs,
      repairReasons: r.stats.repairReasons,
      decisions: r.stats.decisions,
      ...extra,
    }),
  );
}

/** Coins that appear during the first 30 s of play with nobody moving. */
function coinsIn30s(spec: GameSpec): number {
  const w = createWorld(spec);
  let seen = 0;
  let prev = 0;
  for (let t = 0; t < 60 * (30 + spec.round.countdownSec); t++) {
    step(w, []);
    const n = w.pickups.length;
    if (n > prev) seen += n - prev;
    prev = n;
    if (w.phase === "ended") break;
  }
  return seen;
}

for (const text of [TRADE_NL, FOOD_NL, FOOD_NO_ATTACK_NL, CANDY_NL, MOVING_NL]) {
  const t0 = Date.now();
  const p = await checkPromptSafety(deps, text);
  console.log(
    JSON.stringify({ label, case: `prompt-safety: ${text.slice(0, 40)}`, decision: p.decision.decision, reasons: p.decision.reasons.map((r) => `${r.ruleId}:${r.code}:${r.detail ?? ""}`), latencyMs: Date.now() - t0 }),
  );
}

for (const [name, text] of [["create trade", TRADE_NL], ["create food+attack", FOOD_NL], ["create food", FOOD_NO_ATTACK_NL]] as const) {
  report(name, await createGame(deps, text));
}

const base = await createGame(deps, BASE);
report("create base (supported)", base);
const fallback = parseGameSpec({
  specVersion: "0.1", seed: 77,
  meta: { title: "Candy Collector", description: "Collect candy coins." },
  arena: { width: 12, height: 12, initialFloor: "solid", theme: "candy" },
  players: { count: 1, controllers: ["human"], moveSpeed: 4, lives: 3, abilities: [], attack: null },
  enemies: [], events: [], hazards: [], pickups: [{ kind: "coin", spawnEverySec: 4, max: 5 }],
  winCondition: { type: "most_points", seconds: 60, source: "pickups" }, round: { maxDurationSec: 60, countdownSec: 3 },
});
const v1: GameSpec = base.ok ? base.spec : fallback.ok ? fallback.spec : (() => { throw Error("fallback invalid"); })();

/** Whether the browser would add a new version (it only does so for ok results). */
const verdict = (r: PipelineResult) => ({
  newVersionShown: r.ok,
  playsDifferently: r.ok ? JSON.stringify({ ...r.spec, meta: null, seed: null }) !== JSON.stringify({ ...v1, meta: null, seed: null }) : null,
  coinsIn30s: { v1: coinsIn30s(v1), v2: r.ok ? coinsIn30s(r.spec) : null },
});

// Unsupported or unclear changes: the existing version must stay, without a success message.
for (const [name, text] of [
  ["modify candy effects", CANDY_NL],
  ["modify moving coins", MOVING_NL],
  ["modify not in the vocabulary (bigger coins)", "Make the coins bigger"],
] as const) {
  const r = await modifyGame(deps, v1, text);
  report(name, r, verdict(r));
}

// Supported changes: version 2 must play differently.
for (const [name, text] of [
  ["modify one rule (supported, model)", ONE_RULE],
  ["modify one rule (supported): coins less often", "Make coins appear less often"],
  ["modify suggestion: player faster", "Make the player move faster"],
  ["modify suggestion: speed and shield pickups", "Add speed and shield pickups"],
  ["modify one rule (supported, model): lives", "Give the player 1 life"],
  ["modify one rule (supported, deterministic): time", "Make the game last 90 seconds"],
] as const) {
  const r = await modifyGame(deps, v1, text);
  report(name, r, { v1: shape(v1), ...verdict(r) });
}
// The simpler games PromptPlay suggests instead of the refused ones must themselves be buildable.
for (const [name, text] of [
  ["create suggestion for trade", "A coin race against 3 bots. Most coins in 5 minutes wins."],
  ["create suggestion for food", "A coin race against 3 bots. Most coins in 1 minute wins. Add falling blocks to dodge and speed and shield pickups."],
] as const) {
  report(name, await createGame(deps, text));
}
console.log(JSON.stringify({ label, done: true }));
