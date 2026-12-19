import type { GameSpec } from "./schema";

/**
 * Levels for fan games (4 Dec 2026). Level 1 is the game exactly as the maker made it; every level after it is the
 * same game a bit harder, always inside the schema's limits. A level also gets its own seed, so the floor and the
 * pickups land differently. Deterministic: the server builds the same level to check a ranking score.
 */
export const MAX_LEVEL = 10;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

export function levelSpec(spec: GameSpec, level: number): GameSpec {
  const n = clamp(Math.floor(level), 1, MAX_LEVEL);
  if (n === 1) return spec;
  const k = n - 1; // steps above the maker's game
  const out: GameSpec = structuredClone(spec);
  out.seed = (spec.seed + k * 7919) % 2_147_483_647;
  out.hazards = out.hazards.map((h) => ({ ...h, speed: round2(clamp(h.speed * (1 + 0.12 * k), 1, 6)), count: clamp(h.count + Math.floor(k / 3), 0, 5) }));
  // a game without hazards or enemies gets a slow roaming saw from level 2, so it can get harder at all
  if (out.hazards.length === 0 && out.enemies.length === 0) out.hazards.push({ kind: "roamer", speed: round2(clamp(1.5 + 0.25 * k, 1, 6)), count: clamp(Math.ceil(k / 3), 1, 5) });
  out.enemies = out.enemies.map((e) => ({ ...e, speed: round2(clamp(e.speed * (1 + 0.1 * k), 0.5, 6)), count: clamp(e.count + Math.floor(k / 2), 0, 6) }));
  // coins come a little faster, so a good player can keep a combo going
  out.pickups = out.pickups.map((p) => ({ ...p, spawnEverySec: round2(clamp(p.spawnEverySec * (1 - 0.05 * k), 2, 30)) }));
  if (out.arena.weakIce) out.arena.weakIce = { ...out.arena.weakIce, tiles: clamp(out.arena.weakIce.tiles + 2 * k, 2, 40) };
  out.round = { ...out.round, countdownSec: Math.min(out.round.countdownSec, 2) };
  return out;
}
