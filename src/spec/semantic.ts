import { LIMITS, type GameSpec } from "./schema";

/**
 * Semantic validation (pipeline stage S6): cross-field rules the structural
 * schema cannot express. Errors make a spec unusable; warnings are surfaced
 * but do not block.
 */

export type SemanticCode =
  | "CONTROLLER_COUNT_MISMATCH"
  | "LAST_ALIVE_NEEDS_TWO_PLAYERS"
  | "WARNING_TOO_LONG"
  | "EVENT_AFTER_ROUND_END"
  | "WIN_TIMER_EXCEEDS_ROUND"
  | "HAZARD_CAP_EXCEEDED"
  | "DUPLICATE_HAZARD_KIND"
  | "DUPLICATE_PICKUP_KIND"
  | "POINTS_WITHOUT_COINS"
  | "NO_HUMAN_PLAYER"
  | "MODIFY_UNKNOWN_HAZARD"
  | "MODIFY_UNKNOWN_PICKUP"
  | "SCORE_TRIGGER_UNREACHABLE"
  | "PLAYERS_LEFT_INVALID"
  | "DUPLICATE_ENEMY_TIER"
  | "ENEMY_TIER_UNDEFINED"
  | "MODIFY_UNKNOWN_ENEMY"
  | "ATTACK_MISSING"
  | "DEFEATS_UNREACHABLE"
  | "ENEMY_CAP_EXCEEDED"
  | "EXIT_MAZE_FLOOR_FIXED";

export interface SemanticIssue {
  code: SemanticCode;
  severity: "error" | "warning";
  path: string;
  message: string;
}

export function validateSemantics(spec: GameSpec): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  const err = (code: SemanticCode, path: string, message: string) =>
    issues.push({ code, severity: "error", path, message });
  const warn = (code: SemanticCode, path: string, message: string) =>
    issues.push({ code, severity: "warning", path, message });

  const { players, events, hazards, pickups, winCondition, round } = spec;

  if (players.controllers.length !== players.count) {
    err("CONTROLLER_COUNT_MISMATCH", "players.controllers", "controllers length must equal players.count");
  }
  if (!players.controllers.includes("human")) {
    warn("NO_HUMAN_PLAYER", "players.controllers", "No human player; the game can only be watched");
  }
  if (winCondition.type === "last_alive" && players.count < 2) {
    err("LAST_ALIVE_NEEDS_TWO_PLAYERS", "winCondition", "last_alive requires at least 2 players");
  }

  // Escape games: the maze is the floor. Events that change the floor or weak ice could cut off the exit.
  if (winCondition.type === "reach_exit") {
    if (spec.arena.weakIce) err("EXIT_MAZE_FLOOR_FIXED", "arena.weakIce", "reach_exit builds its own maze floor: no weak ice");
    events.forEach((e, i) => {
      if (["floor.reshuffle", "floor.collapse", "floor.restore", "arena.shrink"].includes(e.action.kind)) {
        err("EXIT_MAZE_FLOOR_FIXED", `events[${i}].action`, "reach_exit builds its own maze floor: no floor or arena events");
      }
    });
  }
  const roundEnd = winCondition.type === "last_alive" ? round.maxDurationSec : Math.min(round.maxDurationSec, winCondition.seconds);
  if (winCondition.type !== "last_alive" && winCondition.seconds > round.maxDurationSec) {
    err("WIN_TIMER_EXCEEDS_ROUND", "winCondition.seconds", "win timer must not exceed round.maxDurationSec");
  }

  const presentHazards = new Set<string>([
    ...hazards.filter((h) => h.count > 0).map((h) => h.kind),
    ...events.flatMap((e) => (e.action.kind === "hazard.spawn" ? [e.action.hazard] : [])),
  ]);
  const enemies = spec.enemies;
  const enemyTiers = new Set(enemies.map((e) => e.tier));
  const canDefeat = players.attack !== null && enemies.length > 0;
  const canScore =
    pickups.some((p) => p.kind === "coin") ||
    (winCondition.type === "most_points" && winCondition.source === "time_alive") ||
    (winCondition.type === "most_points" && winCondition.source === "defeats" && canDefeat);

  if (enemyTiers.size !== enemies.length) err("DUPLICATE_ENEMY_TIER", "enemies", "each enemy tier may appear once; use count instead");
  if (winCondition.type === "most_points" && winCondition.source === "defeats" && !canDefeat) {
    err("DEFEATS_UNREACHABLE", "winCondition.source", "scoring by defeats needs players.attack and at least one enemy tier");
  }

  events.forEach((e, i) => {
    const path = `events.${i}`;
    if ("every" in e.trigger) {
      if (e.warningSec >= e.trigger.every) {
        err("WARNING_TOO_LONG", `${path}.warningSec`, "warningSec must be shorter than the repeat interval");
      }
      if (e.trigger.every > roundEnd) {
        warn("EVENT_AFTER_ROUND_END", `${path}.trigger`, "event never fires before the round ends");
      }
    } else if ("at" in e.trigger && e.trigger.at >= roundEnd) {
      warn("EVENT_AFTER_ROUND_END", `${path}.trigger`, "event fires after the round ends");
    } else if ("playersLeft" in e.trigger && e.trigger.playersLeft >= players.count) {
      err("PLAYERS_LEFT_INVALID", `${path}.trigger.playersLeft`, "playersLeft must be lower than players.count");
    } else if (("scoreReaches" in e.trigger || "everyPoints" in e.trigger) && !canScore) {
      err("SCORE_TRIGGER_UNREACHABLE", `${path}.trigger`, "score triggers need a coin pickup or time_alive scoring");
    }
    const a = e.action;
    if (a.kind === "modify" && a.target === "hazard.speed") {
      const ok = a.subject === "all" ? presentHazards.size > 0 : presentHazards.has(a.subject!);
      if (!ok) err("MODIFY_UNKNOWN_HAZARD", `${path}.action.subject`, "modifies the speed of a hazard that never appears");
    }
    if (a.kind === "enemy.spawn" && !enemyTiers.has(a.tier)) {
      err("ENEMY_TIER_UNDEFINED", `${path}.action.tier`, `spawns a "${a.tier}" enemy but enemies has no stats for that tier`);
    }
    if (a.kind === "modify" && (a.target === "enemy.speed" || a.target === "enemy.health")) {
      const ok = a.subject === "all" ? enemies.length > 0 : enemyTiers.has(a.subject as never);
      if (!ok) err("MODIFY_UNKNOWN_ENEMY", `${path}.action.subject`, "modifies an enemy tier that is not in the game");
    }
    if (a.kind === "modify" && a.target.startsWith("attack.") && players.attack === null) {
      err("ATTACK_MISSING", `${path}.action.target`, "modifies the attack but players.attack is not set");
    }
    if (a.kind === "modify" && (a.target === "pickup.spawnEverySec" || a.target === "pickup.max")) {
      const ok = a.subject === "all" ? pickups.length > 0 : pickups.some((p) => p.kind === a.subject);
      if (!ok) err("MODIFY_UNKNOWN_PICKUP", `${path}.action.subject`, "modifies a pickup that is not in the game");
    }
  });

  const kinds = hazards.map((h) => h.kind);
  if (new Set(kinds).size !== kinds.length) {
    err("DUPLICATE_HAZARD_KIND", "hazards", "each hazard kind may appear once; use count instead");
  }
  const pickupKinds = pickups.map((p) => p.kind);
  if (new Set(pickupKinds).size !== pickupKinds.length) {
    err("DUPLICATE_PICKUP_KIND", "pickups", "each pickup kind may appear once");
  }

  const initialHazards = hazards.reduce((n, h) => n + h.count, 0);
  const spawned = events.reduce((n, e) => {
    if (e.action.kind !== "hazard.spawn") return n;
    // State triggers that repeat have no fixed count; assume they can reach the cap.
    const fires =
      "every" in e.trigger ? Math.floor(roundEnd / e.trigger.every) : "everyPoints" in e.trigger || "onLifeLost" in e.trigger ? LIMITS.totalHazardCap : 1;
    return n + e.action.count * fires;
  }, 0);
  if (initialHazards > LIMITS.totalHazardCap) {
    err("HAZARD_CAP_EXCEEDED", "hazards", `at most ${LIMITS.totalHazardCap} hazards at once`);
  } else if (initialHazards + spawned > LIMITS.totalHazardCap) {
    warn("HAZARD_CAP_EXCEEDED", "events", `hazard spawns will be capped at ${LIMITS.totalHazardCap}`);
  }

  const initialEnemies = enemies.reduce((n, e) => n + e.count, 0);
  const spawnedEnemies = events.reduce((n, e) => {
    if (e.action.kind !== "enemy.spawn") return n;
    const fires =
      "every" in e.trigger ? Math.floor(roundEnd / e.trigger.every) : "everyPoints" in e.trigger || "onLifeLost" in e.trigger ? LIMITS.totalEnemyCap : 1;
    return n + e.action.count * fires;
  }, 0);
  if (initialEnemies > LIMITS.totalEnemyCap) {
    err("ENEMY_CAP_EXCEEDED", "enemies", `at most ${LIMITS.totalEnemyCap} enemies at once`);
  } else if (initialEnemies + spawnedEnemies > LIMITS.totalEnemyCap) {
    warn("ENEMY_CAP_EXCEEDED", "events", `enemy spawns will be capped at ${LIMITS.totalEnemyCap} at once`);
  }

  if (winCondition.type === "most_points" && winCondition.source === "pickups" && !pickupKinds.includes("coin")) {
    err("POINTS_WITHOUT_COINS", "winCondition.source", "most_points from pickups requires a coin pickup");
  }

  return issues;
}

export const hasErrors = (issues: SemanticIssue[]) => issues.some((i) => i.severity === "error");
