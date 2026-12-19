import type { GameSpec } from "@/spec/schema";
import { idx, initialFloor, mazeFloor, spawnPoints } from "./floor";
import { DEFAULT_HAZARD_SPEED, spawnHazard } from "./systems/hazards";
import { ENEMY_TIERS, HAZARD_KINDS, PICKUP_KINDS } from "@/mechanics/catalog";
import { spawnEnemy } from "./systems/combat";
import { deriveSeed, makeRng, shuffle } from "./rng";
import { secToTicks, type Player, type World } from "./types";

export interface CreateWorldOptions {
  /** Override the spec seed (playtests run several seeds). */
  seed?: number;
  /** Override controllers (playtests make everyone a bot). */
  controllers?: ("human" | "bot")[];
  /**
   * Playtests: drive every player with the bot AI while keeping its controller,
   * so enemies that target humans still target the human slots. "beginner"
   * makes the human slots play like a beginner (see BotState.skill).
   */
  botDriven?: { humans: "normal" | "beginner" };
}

export function createWorld(spec: GameSpec, opts: CreateWorldOptions = {}): World {
  const seed = opts.seed ?? spec.seed;
  const rng = {
    events: makeRng(deriveSeed(seed, 1)),
    spawn: makeRng(deriveSeed(seed, 2)),
    bots: makeRng(deriveSeed(seed, 3)),
    // Separate stream: games without enemies consume no extra randomness.
    enemies: makeRng(deriveSeed(seed, 4)),
    // Separate streams again, so games without weak ice or moving pickups play exactly as before.
    ice: makeRng(deriveSeed(seed, 5)),
    items: makeRng(deriveSeed(seed, 6)),
  };
  const { width, height } = spec.arena;
  const playStartTick = secToTicks(spec.round.countdownSec);
  const spawns = spawnPoints(width, height);
  // Escape games build a maze from their own stream, so other games play exactly as before.
  const maze = spec.winCondition.type === "reach_exit" ? mazeFloor(width, height, makeRng(deriveSeed(seed, 7)), spec.players.count) : null;

  const players: Player[] = Array.from({ length: spec.players.count }, (_, id) => {
    const controller = opts.controllers?.[id] ?? spec.players.controllers[id] ?? "bot";
    const s = spawns[id]!;
    return {
      id,
      controller,
      x: s.x,
      y: s.y,
      alive: true,
      lives: spec.players.lives,
      points: 0,
      aliveTicks: 0,
      airborneUntil: 0,
      jumpReadyAt: 0,
      dashUntil: 0,
      dashReadyAt: 0,
      boostUntil: 0,
      shield: false,
      invulnerableUntil: 0,
      eliminatedAt: null,
      bot:
        controller === "bot" || opts.botDriven
          ? { path: [], goal: null, replanAt: 0, ...(controller === "human" && opts.botDriven?.humans === "beginner" ? { skill: "beginner" as const } : {}) }
          : null,
      // Spawns are in the corners: face towards the arena centre horizontally.
      facing: { x: s.x < width / 2 ? 1 : -1, y: 0 },
      attackReadyAt: 0,
      defeats: 0,
      vx: 0,
      vy: 0,
      lastTile: -1,
    };
  });

  const world: World = {
    spec,
    tick: 0,
    phase: playStartTick > 0 ? "countdown" : "playing",
    playStartTick,
    width,
    height,
    floor: maze ? maze.floor : initialFloor(spec, rng.events),
    warning: new Uint8Array(width * height),
    inset: 0,
    pending: [],
    // Time triggers are scheduled up front; state triggers (-1) are scheduled when their condition is met.
    nextEffect: spec.events.map((e) =>
      "every" in e.trigger ? playStartTick + secToTicks(e.trigger.every) : "at" in e.trigger ? playStartTick + secToTicks(e.trigger.at) : -1,
    ),
    plannedFor: spec.events.map(() => -1),
    players,
    hazards: [],
    pickups: [],
    nextPickupSpawn: spec.pickups.map((p) => playStartTick + secToTicks(p.spawnEverySec)),
    speedMultiplier: 1,
    speedUntil: 0,
    runtime: {
      hazardSpeed: Object.fromEntries(
        HAZARD_KINDS.map((k) => [k, spec.hazards.find((h) => h.kind === k)?.speed ?? DEFAULT_HAZARD_SPEED]),
      ) as World["runtime"]["hazardSpeed"],
      moveSpeed: spec.players.moveSpeed,
      pickups: Object.fromEntries(
        PICKUP_KINDS.map((k) => {
          const def = spec.pickups.find((p) => p.kind === k);
          return [k, { spawnEverySec: def?.spawnEverySec ?? 10, max: def?.max ?? 1 }];
        }),
      ) as World["runtime"]["pickups"],
      enemies: Object.fromEntries(
        ENEMY_TIERS.map((t) => {
          const def = spec.enemies.find((e) => e.tier === t);
          return [t, { speed: def?.speed ?? 2, health: def?.health ?? 1 }];
        }),
      ) as World["runtime"]["enemies"],
      attack: spec.players.attack
        ? {
            damage: spec.players.attack.damage,
            cooldownSec: spec.players.attack.cooldownSec,
            projectileSpeed: spec.players.attack.projectileSpeed,
            rangeTiles: spec.players.attack.rangeTiles,
          }
        : null,
    },
    enemies: [],
    projectiles: [],
    nextEnemyId: 1,
    triggers: spec.events.map(() => ({ done: false, last: 0 })),
    lifeLosses: 0,
    rng,
    weak: new Uint8Array(width * height),
    cracks: new Uint8Array(width * height),
    result: null,
    feed: [],
    exitTile: maze ? maze.exit : -1,
  };

  if (spec.arena.weakIce) placeWeakIce(world, spec.arena.weakIce.tiles);
  for (const def of spec.hazards) {
    for (let k = 0; k < def.count; k++) spawnHazard(world, def.kind, def.speed);
  }
  for (const def of spec.enemies) {
    for (let k = 0; k < def.count; k++) spawnEnemy(world, def.tier);
  }
  return world;
}

/** Weak ice on solid tiles, never on or next to a spawn point (players always start on firm ice). */
function placeWeakIce(w: World, count: number): void {
  const spawns = spawnPoints(w.width, w.height).map((p) => ({ x: Math.floor(p.x), y: Math.floor(p.y) }));
  const candidates: number[] = [];
  for (let y = 1; y < w.height - 1; y++) {
    for (let x = 1; x < w.width - 1; x++) {
      const i = idx(w, x, y);
      if (w.floor[i] !== 1) continue;
      if (spawns.some((s) => Math.abs(s.x - x) <= 1 && Math.abs(s.y - y) <= 1)) continue;
      candidates.push(i);
    }
  }
  for (const i of shuffle(w.rng.ice, candidates).slice(0, count)) w.weak[i] = 1;
}
