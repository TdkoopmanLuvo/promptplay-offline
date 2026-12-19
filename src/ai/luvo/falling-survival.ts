import { GameSpecSchema } from "@/spec/schema";
import { COIN_DESIGN_SCHEMA } from "./coin-create";

/** Only complete, unambiguous single-player survival requests are handled here. */
const FORMS = [
  /^maak een spel waarin ik vallende blokken ontwijk gedurende (\d{1,3}) seconden[.!?]?$/iu,
  /^maak een spel waarin je (\d{1,3}) seconden vallende blokken ontwijkt[.!?]?$/iu,
  /^make a game where (?:i|you) dodge falling blocks for (\d{1,3}) seconds[.!?]?$/iu,
  /^maak een spel waarin ik vallende blokken ontwijk gedurende (\d{1,3}) seconden met schilden[.!?]?$/iu,
  /^make a game where (?:i|you) dodge falling blocks for (\d{1,3}) seconds with shields[.!?]?$/iu,
];

export function fallingSurvivalSeconds(text: string): number | null {
  const normal = text.normalize("NFKC").trim().replace(/\s+/gu, " ");
  const match = FORMS.map((form) => form.exec(normal)).find(Boolean);
  if (!match) return null;
  const seconds = Number(match[1]);
  return seconds >= 30 && seconds <= 300 ? seconds : null;
}

export function fallingSurvivalHasShields(text: string): boolean {
  return /(?:met schilden|with shields)[.!?]?$/iu.test(text.normalize("NFKC").trim());
}

export function fallingSurvivalEnvelope(seconds: number, shields = false, presentation?: unknown) {
  const design = presentation === undefined ? null : COIN_DESIGN_SCHEMA.parse(presentation);
  const duration = Math.round(seconds);
  if (!Number.isInteger(seconds) || duration < 30 || duration > 300) throw new Error("Invalid survival duration");
  const spec = GameSpecSchema.parse({
    specVersion: "0.1", seed: 77,
    meta: { title: design?.title ?? "Blokken Ontwijken", description: `Ontwijk vallende blokken en overleef ${duration} seconden.` },
    arena: { width: design?.arenaSize ?? 12, height: design?.arenaSize ?? 12, initialFloor: "solid", theme: design?.theme ?? "neon" },
    players: { count: 1, controllers: ["human"], moveSpeed: 4, lives: 3, abilities: ["jump"], attack: null },
    enemies: [], events: [],
    hazards: [{ kind: "falling_block", speed: 2, count: 2 }],
    pickups: shields ? [{ kind: "shield", spawnEverySec: 12, max: 2 }] : [],
    winCondition: { type: "survive", seconds: duration },
    round: { maxDurationSec: duration, countdownSec: 3 },
  });
  return {
    declined: false, declineReason: null,
    summary: spec.meta.description,
    assumptions: ["One human player with three lives and a jump ability.", shields ? "Shields appear every 12 seconds, up to 2 at once. No enemies." : "No enemies or pickups."],
    unsupported: [], changedPaths: [], spec,
  };
}
