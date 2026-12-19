import { TICK_HZ, type InputFrame, type World } from "./types";

/**
 * Arcade points for fan games (4 Dec 2026): coins, chains of quick pickups (combos), defeats, survival and a
 * bonus per level passed. Read from the world after every tick, never written into it, so the game itself plays
 * exactly as before. Deterministic: the server replays the recorded inputs and gets the same points (ranglijst).
 */
export const COMBO_WINDOW_TICKS = 90;
export const MAX_MULTIPLIER = 5;

export interface ArcadeState {
  points: number;
  /** Pickups in a row, each within COMBO_WINDOW_TICKS of the one before. */
  chain: number;
  bestChain: number;
  lastPickupTick: number;
  prevPoints: number;
  prevDefeats: number;
  aliveSeconds: number;
}

export const newArcade = (): ArcadeState => ({ points: 0, chain: 0, bestChain: 0, lastPickupTick: -1e9, prevPoints: 0, prevDefeats: 0, aliveSeconds: 0 });

/** ×1 for single pickups, ×2 from the third in a row, ×3 from the sixth, up to ×5. */
export const multiplierFor = (chain: number) => Math.min(MAX_MULTIPLIER, 1 + Math.floor(chain / 3));

/** Call once after every step. Returns the points this tick gave. */
export function trackArcade(w: World, s: ArcadeState, playerId: number): number {
  const p = w.players[playerId];
  if (!p) return 0;
  let gained = 0;
  if (w.tick - s.lastPickupTick > COMBO_WINDOW_TICKS && s.chain > 0) s.chain = 0;
  const pickups = w.feed.filter((f) => f.tick === w.tick && f.kind === "pickup" && f.playerId === playerId).length;
  const coinPoints = p.points - s.prevPoints;
  s.prevPoints = p.points;
  for (let k = 0; k < pickups; k++) {
    s.chain += 1;
    s.lastPickupTick = w.tick;
    s.bestChain = Math.max(s.bestChain, s.chain);
    // coins give their own value (red coins more); boosts and shields 2
    const base = k === 0 && coinPoints > 0 ? coinPoints : 2;
    gained += base * 10 * multiplierFor(s.chain);
  }
  const defeats = p.defeats - s.prevDefeats;
  s.prevDefeats = p.defeats;
  if (defeats > 0) gained += defeats * 25 * multiplierFor(s.chain);
  if (w.phase !== "countdown" && p.alive) {
    const sec = Math.floor(p.aliveTicks / TICK_HZ);
    if (sec > s.aliveSeconds) { gained += sec - s.aliveSeconds; s.aliveSeconds = sec; }
  }
  s.points += gained;
  return gained;
}

/** Bonus for passing a level: 100 per level number, plus 50 per life left. */
export function levelBonus(w: World, playerId: number, level: number): number {
  const p = w.players[playerId];
  if (!p || !w.result?.winners.includes(playerId)) return 0;
  return 100 * level + 50 * Math.max(0, p.lives);
}

/** Whether the human passed the level (won the round, or survived it). */
export const passed = (w: World, playerId: number) => w.phase === "ended" && Boolean(w.result?.winners.includes(playerId));

// Recorded input of one player: one code per tick, run-length encoded ("<code>.<count>,…"). About 1 kB a minute.
const encodeFrame = (f: InputFrame) => (f.dx + 1) * 3 + (f.dy + 1) + 9 * ((f.dash ? 1 : 0) + (f.jump ? 2 : 0) + (f.fire ? 4 : 0));
const decodeFrame = (c: number): InputFrame => {
  const m = Math.floor(c / 9), d = c % 9;
  return { dx: (Math.floor(d / 3) - 1) as -1 | 0 | 1, dy: ((d % 3) - 1) as -1 | 0 | 1, dash: (m & 1) > 0, jump: (m & 2) > 0, fire: (m & 4) > 0 };
};

export class InputRecorder {
  private runs: [number, number][] = [];
  push(f: InputFrame | undefined): void {
    const c = encodeFrame(f ?? { dx: 0, dy: 0, dash: false, jump: false });
    const last = this.runs[this.runs.length - 1];
    if (last && last[0] === c) last[1] += 1;
    else this.runs.push([c, 1]);
  }
  get ticks(): number { return this.runs.reduce((n, r) => n + r[1], 0); }
  encode(): string { return this.runs.map(([c, n]) => `${c.toString(36)}.${n.toString(36)}`).join(","); }
}

/** The frames of a recording, or null when it is not a valid recording (or longer than `maxTicks`). */
export function decodeInputs(s: string, maxTicks: number): InputFrame[] | null {
  if (typeof s !== "string" || s.length > 400_000) return null;
  if (s === "") return [];
  const out: InputFrame[] = [];
  for (const part of s.split(",")) {
    const m = /^([0-9a-z]{1,2})\.([0-9a-z]{1,5})$/.exec(part);
    if (!m) return null;
    const c = parseInt(m[1]!, 36), n = parseInt(m[2]!, 36);
    if (c > 71 || n < 1 || out.length + n > maxTicks) return null;
    const f = decodeFrame(c);
    for (let k = 0; k < n; k++) out.push(f);
  }
  return out;
}
