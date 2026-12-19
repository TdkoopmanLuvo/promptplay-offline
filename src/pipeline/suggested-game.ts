import { GameSpecSchema, type GameSpec } from "@/spec/schema";

/**
 * The simpler games PromptPlay itself suggests (src/pipeline/scope.ts, createSuggestion) are built
 * exactly, without generation: the live 1.5B model could not build them reliably (reproduction
 * 14 Nov: invalid controllers until the time budget ran out, or bots and items silently dropped).
 * Recognises only that fixed sentence shape; all outer checks (safety, schema, playtest) still run.
 */
const FORM =
  /^A coin race(?: against ([1-3]) bots?)?\. Most coins in (\d{1,3}) (minutes?|seconds) wins\.(?: Add ((?:falling blocks to dodge|speed and shield pickups|a few enemies)(?: and (?:falling blocks to dodge|speed and shield pickups|a few enemies))*)\.)?$/u;

/** The same suggestion in Dutch (the studio is Dutch since 30 Nov 2026). */
const NL_EXTRA = "(?:vallende blokken om te ontwijken|snelheids- en schildbonussen|een paar vijanden)";
const FORM_NL = new RegExp(String.raw`^Een muntenrace(?: tegen ([1-3]) bots?)?\. Wie in (\d{1,3}) (minuut|minuten|seconden) de meeste munten heeft, wint\.(?: Voeg (${NL_EXTRA}(?: en ${NL_EXTRA})*) toe\.)?$`, "u");

export interface SuggestedGame {
  bots: number;
  seconds: number;
  falling: boolean;
  pickups: boolean;
  enemies: boolean;
}

export function suggestedGame(prompt: string): SuggestedGame | null {
  const text = prompt.normalize("NFKC").trim().replace(/\s+/gu, " ");
  const m = FORM.exec(text) ?? FORM_NL.exec(text);
  if (!m) return null;
  const seconds = Number(m[2]) * (m[3]!.startsWith("minu") ? 60 : 1);
  if (seconds < 30 || seconds > 300) return null;
  const extras = m[4] ?? "";
  return {
    bots: m[1] ? Number(m[1]) : 0,
    seconds,
    falling: extras.includes("falling blocks") || extras.includes("vallende blokken"),
    pickups: extras.includes("speed and shield") || extras.includes("schildbonussen"),
    enemies: extras.includes("enemies") || extras.includes("vijanden"),
  };
}

export function suggestedGameEnvelope(g: SuggestedGame, presentation?: { title: string; theme: GameSpec["arena"]["theme"]; arenaSize: number }) {
  const players = 1 + g.bots;
  const spec: GameSpec = GameSpecSchema.parse({
    specVersion: "0.1",
    seed: 77,
    meta: { title: presentation?.title ?? "Muntenrace", description: `Verzamel de meeste munten in ${g.seconds} seconden.` },
    arena: { width: presentation?.arenaSize ?? 12, height: presentation?.arenaSize ?? 12, initialFloor: "solid", theme: presentation?.theme ?? "candy" },
    players: {
      count: players,
      controllers: ["human", ...Array.from({ length: g.bots }, () => "bot")],
      moveSpeed: 4,
      lives: 3,
      // Jumping avoids falling blocks (the playability guidelines of the compact prompt).
      abilities: g.falling ? ["jump"] : [],
      attack: null,
    },
    enemies: g.enemies ? [{ tier: "normal", behavior: "roam", target: "nearest_player", speed: 1.5, health: 1, count: 2 }] : [],
    events: [],
    hazards: g.falling ? [{ kind: "falling_block", speed: 2, count: 2 }] : [],
    pickups: [
      { kind: "coin", spawnEverySec: 2, max: 5 },
      ...(g.pickups ? [{ kind: "speed", spawnEverySec: 8, max: 1 }, { kind: "shield", spawnEverySec: 12, max: 1 }] : []),
    ],
    winCondition: { type: "most_points", seconds: g.seconds, source: "pickups" },
    round: { maxDurationSec: g.seconds, countdownSec: 3 },
  });
  return {
    declined: false,
    declineReason: null,
    summary: spec.meta.description,
    assumptions: [],
    unsupported: [],
    changedPaths: [],
    spec,
  };
}
