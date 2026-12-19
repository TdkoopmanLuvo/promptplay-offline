import { botInputs } from "./bots";
import { updateAttacks, updateEnemies, updateProjectiles } from "./systems/combat";
import { updateEvents } from "./systems/events";
import { updateHazards } from "./systems/hazards";
import { updateMovement } from "./systems/movement";
import { updatePickups } from "./systems/pickups";
import { updateWin } from "./systems/win";
import { NO_INPUT, type InputFrame, type World } from "./types";

/**
 * Advance the world by exactly one fixed tick (1/60 s). Mutates and returns
 * `world`. `humanInputs[i]` is the input for player i; bots ignore it.
 */
export function step(world: World, humanInputs: readonly InputFrame[] = []): World {
  if (world.phase === "ended") return world;
  world.tick += 1;
  if (world.phase === "countdown") {
    if (world.tick < world.playStartTick) return world;
    world.phase = "playing";
  }
  const inputs = world.players.map((p) => (p.controller === "human" ? (humanInputs[p.id] ?? NO_INPUT) : NO_INPUT));
  botInputs(world, inputs);
  updateEvents(world);
  updateMovement(world, inputs);
  // Combat systems are no-ops in games without an attack or enemies.
  updateAttacks(world, inputs);
  updateProjectiles(world);
  updateEnemies(world);
  updateHazards(world);
  updatePickups(world);
  updateWin(world);
  return world;
}

/** Run until the round ends (or `maxTicks`), feeding the same human input every tick. */
export function runToEnd(world: World, maxTicks = 60 * 60 * 6, input: readonly InputFrame[] = []): World {
  for (let t = 0; t < maxTicks && world.phase !== "ended"; t++) step(world, input);
  return world;
}
