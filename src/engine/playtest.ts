import type { GameSpec } from "@/spec/schema";
import { runToEnd } from "./step";
import { secToTicks, TICK_HZ, type RoundResult, type World } from "./types";
import { createWorld } from "./world";

/**
 * Headless automated playtest (pipeline stage S7). Every player is driven by
 * the bot AI, but human slots stay "human" so enemies that target humans
 * behave as in a real game; several seeds are simulated at full speed. Produces machine-readable issues
 * that can be fed back to the AI interpreter as repair hints.
 */

export type PlaytestCode = "ROUND_TOO_SHORT" | "EARLY_ELIMINATIONS" | "MASS_ELIMINATION" | "SIMULATION_ERROR" | "TOO_HARD_FOR_BEGINNERS" | "EXIT_NOT_REACHED";

export interface PlaytestIssue {
  code: PlaytestCode;
  message: string;
  value: number;
  threshold: number;
}

export interface RoundStats {
  seed: number;
  durationSec: number;
  reason: RoundResult["reason"] | "error";
  winners: number[];
  earlyEliminations: number;
  /** Round ended with the final two or more players eliminated on the same tick. */
  massElimination: boolean;
}

export interface PlaytestReport {
  ok: boolean;
  rounds: RoundStats[];
  medianDurationSec: number;
  earlyEliminationRate: number;
  massEliminationRate: number;
  /** Beginner check (games with at least one human slot); see BotState.skill. */
  beginner?: BeginnerReport;
  issues: PlaytestIssue[];
}

export interface BeginnerReport {
  rounds: number;
  /** Seconds after the countdown when the first human slot was out; null = never. */
  firstHumanOutSec: (number | null)[];
  /** Share of rounds with a human out within 5 s / 10 s. */
  outWithin5Rate: number;
  outWithin10Rate: number;
}

export interface PlaytestOptions {
  rounds?: number;
  /** Players eliminated within this many seconds of the start count as "early". */
  earlyWindowSec?: number;
  maxEarlyEliminationRate?: number;
  maxMassEliminationRate?: number;
  /** Minimum median round length, as a fraction of the intended round length. */
  minDurationFraction?: number;
  /** Also play the human slots as a beginner and flag games they lose almost at once (default true). */
  beginnerCheck?: boolean;
  /** Seeds for the beginner check; fixed so the verdict does not depend on `rounds`. */
  beginnerRounds?: number;
  /** Fail when more than this share of beginner rounds has a human out within 5 s… */
  maxBeginnerOutWithin5Rate?: number;
  /** …or more than this share within 10 s. */
  maxBeginnerOutWithin10Rate?: number;
}

const DEFAULTS: Required<PlaytestOptions> = {
  rounds: 12,
  earlyWindowSec: 5,
  maxEarlyEliminationRate: 0.2,
  maxMassEliminationRate: 0.3,
  minDurationFraction: 0.2,
  beginnerCheck: true,
  beginnerRounds: 12,
  maxBeginnerOutWithin5Rate: 0.15,
  maxBeginnerOutWithin10Rate: 0.34,
};

const roundSeed = (spec: GameSpec, r: number) => (spec.seed + r * 7919) % 2_147_483_647;
const roundTicks = (spec: GameSpec) => secToTicks(spec.round.countdownSec + spec.round.maxDurationSec) + 2;

/**
 * Human slots played by the beginner bot, everyone else by the normal bot.
 * Measures how soon the first human is out — what a child new to the game would feel.
 */
function beginnerRun(spec: GameSpec, rounds: number): BeginnerReport | null {
  if (!spec.players.controllers.includes("human")) return null;
  const firstHumanOutSec: (number | null)[] = [];
  for (let r = 0; r < rounds; r++) {
    try {
      const w = createWorld(spec, { seed: roundSeed(spec, r), botDriven: { humans: "beginner" } });
      runToEnd(w, roundTicks(spec));
      const outs = w.players.filter((p) => p.controller === "human" && p.eliminatedAt !== null).map((p) => (p.eliminatedAt! - w.playStartTick) / TICK_HZ);
      firstHumanOutSec.push(outs.length ? Math.min(...outs) : null);
    } catch {
      firstHumanOutSec.push(0); // a crash counts as the worst case; SIMULATION_ERROR is reported by the main run
    }
  }
  const rate = (sec: number) => firstHumanOutSec.filter((t) => t !== null && t <= sec).length / rounds;
  return { rounds, firstHumanOutSec, outWithin5Rate: rate(5), outWithin10Rate: rate(10) };
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function isMassElimination(w: World): boolean {
  if (w.players.some((p) => p.alive)) return false;
  const last = Math.max(...w.players.map((p) => p.eliminatedAt ?? -1));
  return w.players.filter((p) => p.eliminatedAt === last).length >= 2;
}

export function playtest(spec: GameSpec, options: PlaytestOptions = {}): PlaytestReport {
  const o = { ...DEFAULTS, ...options };
  const rounds: RoundStats[] = [];
  let simError = false;

  for (let r = 0; r < o.rounds; r++) {
    const seed = roundSeed(spec, r);
    try {
      const w = createWorld(spec, { seed, botDriven: { humans: "normal" } });
      runToEnd(w, roundTicks(spec));
      const early = w.players.filter(
        (p) => p.eliminatedAt !== null && p.eliminatedAt - w.playStartTick < secToTicks(o.earlyWindowSec),
      ).length;
      rounds.push({
        seed,
        durationSec: (w.tick - w.playStartTick) / TICK_HZ,
        reason: w.result?.reason ?? "time_up",
        winners: w.result?.winners ?? [],
        earlyEliminations: early,
        massElimination: isMassElimination(w),
      });
    } catch {
      simError = true;
      rounds.push({ seed, durationSec: 0, reason: "error", winners: [], earlyEliminations: 0, massElimination: false });
    }
  }

  const intended =
    spec.winCondition.type === "last_alive" ? spec.round.maxDurationSec : Math.min(spec.winCondition.seconds, spec.round.maxDurationSec);
  const medianDurationSec = median(rounds.map((r) => r.durationSec));
  const earlyEliminationRate = rounds.reduce((n, r) => n + r.earlyEliminations, 0) / (rounds.length * spec.players.count);
  const massEliminationRate =
    spec.players.count < 2 ? 0 : rounds.filter((r) => r.massElimination).length / rounds.length;

  const issues: PlaytestIssue[] = [];
  // Escape games: the timer is a limit, not the intended length, and bots know the way while people must find it.
  // So only a maze that bots finish within 5 s counts as too short.
  const minDuration = spec.winCondition.type === "reach_exit" ? 5 : Math.min(20, intended * o.minDurationFraction);
  if (simError) issues.push({ code: "SIMULATION_ERROR", message: "The simulation crashed", value: 1, threshold: 0 });
  if (medianDurationSec < minDuration) {
    issues.push({
      code: "ROUND_TOO_SHORT",
      message: `Rounds end too quickly (median ${medianDurationSec.toFixed(1)}s)`,
      value: medianDurationSec,
      threshold: minDuration,
    });
  }
  if (earlyEliminationRate > o.maxEarlyEliminationRate) {
    issues.push({
      code: "EARLY_ELIMINATIONS",
      message: `Too many players are knocked out in the first ${o.earlyWindowSec}s`,
      value: earlyEliminationRate,
      threshold: o.maxEarlyEliminationRate,
    });
  }
  if (massEliminationRate > o.maxMassEliminationRate) {
    issues.push({
      code: "MASS_ELIMINATION",
      message: "Rounds often end with everyone eliminated at once",
      value: massEliminationRate,
      threshold: o.maxMassEliminationRate,
    });
  }
  // Escape games: bots must reach the exit in most rounds, or the maze is not finishable.
  if (spec.winCondition.type === "reach_exit") {
    const reached = rounds.filter((r) => r.reason === "reached_exit").length / rounds.length;
    if (reached < 0.75) issues.push({ code: "EXIT_NOT_REACHED", message: "Players rarely reach the exit in time", value: reached, threshold: 0.75 });
  }
  const beginner = o.beginnerCheck ? beginnerRun(spec, o.beginnerRounds) : null;
  if (beginner && (beginner.outWithin5Rate > o.maxBeginnerOutWithin5Rate || beginner.outWithin10Rate > o.maxBeginnerOutWithin10Rate)) {
    const within5 = beginner.outWithin5Rate > o.maxBeginnerOutWithin5Rate;
    issues.push({
      code: "TOO_HARD_FOR_BEGINNERS",
      message: `A beginner playing the human player is often out within the first ${within5 ? 5 : 10}s`,
      value: within5 ? beginner.outWithin5Rate : beginner.outWithin10Rate,
      threshold: within5 ? o.maxBeginnerOutWithin5Rate : o.maxBeginnerOutWithin10Rate,
    });
  }
  return { ok: issues.length === 0, rounds, medianDurationSec, earlyEliminationRate, massEliminationRate, ...(beginner ? { beginner } : {}), issues };
}
