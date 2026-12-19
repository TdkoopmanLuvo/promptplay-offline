import "server-only";
import { createWorld, decodeInputs, levelBonus, newArcade, passed, secToTicks, step, trackArcade, type InputFrame } from "@/engine";
import { levelSpec, MAX_LEVEL } from "@/spec/levels";
import type { BoardEntry } from "@/spec/board-names";
import type { GameSpec } from "@/spec/schema";

/**
 * Ranglijst per fan-game (4 Dec 2026). Fans never type a name: they get a made-up one ("Snelle Vos 42") and can
 * pick another. Nothing about the fan is stored: only that name, the points, the level and the day. The score is
 * not taken from the browser: the server replays the recorded keys on the same levels and counts the points itself.
 */
export { isBoardName, randomBoardName, NAME_ADJECTIVES, NAME_ANIMALS, type BoardEntry } from "@/spec/board-names";
export const BOARD_KEEP = 25;
export const BOARD_SHOW = 10;

/** Whether a game can have a ranking: exactly one human player (the others are bots). */
export const rankable = (spec: GameSpec) => spec.players.controllers.slice(0, spec.players.count).filter((c) => c === "human").length === 1;

/**
 * Replays a run: one recording per level, in order. Every level must have ended; every level but the last must be
 * passed. Returns the points the server counts, or null when the recording does not add up.
 */
export function verifyRun(spec: GameSpec, levels: unknown): { points: number; level: number; bestChain: number } | null {
  if (!rankable(spec) || !Array.isArray(levels) || levels.length < 1 || levels.length > MAX_LEVEL) return null;
  let points = 0, bestChain = 0;
  for (let i = 0; i < levels.length; i++) {
    const ls = levelSpec(spec, i + 1);
    const world = createWorld(ls);
    const me = world.players.find((p) => p.controller === "human")!.id;
    const frames = decodeInputs(levels[i] as string, secToTicks(ls.round.countdownSec + ls.round.maxDurationSec) + 120);
    if (!frames) return null;
    const arcade = newArcade();
    const inputs: InputFrame[] = [];
    for (const f of frames) {
      if (world.phase === "ended") return null; // keys after the end: not a recording of this level
      inputs[me] = f;
      step(world, inputs);
      trackArcade(world, arcade, me);
    }
    if (world.phase !== "ended") return null;
    const last = i === levels.length - 1;
    if (!last && !passed(world, me)) return null;
    points += arcade.points + levelBonus(world, me, i + 1);
    bestChain = Math.max(bestChain, arcade.bestChain);
  }
  return { points, level: levels.length, bestChain };
}

/** Adds an entry; one line per name (its best), highest first, at most BOARD_KEEP. Returns the new list and the place. */
export function addToBoard(board: BoardEntry[], entry: BoardEntry): { board: BoardEntry[]; place: number } {
  const others = board.filter((e) => e.name !== entry.name);
  const mine = board.find((e) => e.name === entry.name);
  const keep = mine && mine.points >= entry.points ? mine : entry;
  const next = [...others, keep].sort((a, b) => b.points - a.points || b.level - a.level).slice(0, BOARD_KEEP);
  const place = next.findIndex((e) => e.name === entry.name && e.points === keep.points);
  return { board: next, place: keep === entry && place >= 0 ? place + 1 : 0 };
}
