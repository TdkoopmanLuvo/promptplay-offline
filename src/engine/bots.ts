import { idx, inInset, isSolid, tileAt, tileCenter, tileX, tileY } from "./floor";
import { int } from "./rng";
import { JUMP_TICKS, SKATE_ACCEL_SEC } from "./systems/movement";
import { isAirborne, ROAMER_RADIUS, SWEEPER_HALF_WIDTH } from "./systems/hazards";
import { NO_INPUT, PLAYER_RADIUS, secToTicks, TICK_HZ, type Hazard, type InputFrame, type Player, type World } from "./types";

/**
 * Bot controller. Deterministic: uses only world state and the bots RNG
 * stream. Bots replan with a reaction delay so humans can beat them.
 */

const REPLAN_TICKS = 12;
/** Beginner (playtest only): about 0.7 s between decisions… */
const BEGINNER_REPLAN_TICKS = 40;
/** …and the first 1.5 s after the countdown spent finding the controls (standing still). */
export const BEGINNER_ORIENTATION_TICKS = 1.5 * TICK_HZ;
const WANDER_RADIUS = 5;
const ARRIVE_EPS = 0.12;
/** Near the centre a sweeper moves too slowly to jump over; bots keep out. */
const SWEEPER_CORE_RADIUS = 2;

/**
 * Should the bot jump now to clear a sweeper? Predicts when the beam enters
 * and leaves the player's hit zone; jumps only if the whole pass fits inside
 * one jump.
 */
function shouldJumpSweeper(w: World, p: Player, h: Extract<Hazard, { kind: "sweeper" }>): boolean {
  const cx = w.width / 2;
  const cy = w.height / 2;
  const r = Math.hypot(p.x - cx, p.y - cy);
  if (r < 0.5) return false;
  const reach = PLAYER_RADIUS + SWEEPER_HALF_WIDTH;
  const halfAngle = reach >= r ? Math.PI / 2 : Math.asin(reach / r);
  const phi = Math.atan2(p.y - cy, p.x - cx);
  const omega = Math.abs(h.angularSpeed);
  const raw = h.angularSpeed > 0 ? phi - h.angle : h.angle - phi;
  const delta = ((raw % Math.PI) + Math.PI) % Math.PI; // angle the beam still has to travel
  const enterSec = (delta - halfAngle) / omega;
  const leaveSec = (delta + halfAngle) / omega;
  const jumpSec = JUMP_TICKS / TICK_HZ;
  return enterSec <= 3 / TICK_HZ && enterSec > -halfAngle / omega && leaveSec <= jumpSec * 0.95;
}

/**
 * Weak ice that breaks on the next crossing: never walk onto it (not even to escape). A weak tile with
 * another skater on it counts one crossing more: whoever steps on after them could break it under both.
 */
function breaking(w: World, t: number): boolean {
  const ice = w.spec.arena.weakIce;
  if (!ice || t < 0 || w.weak[t] !== 1) return false;
  const occupied = w.players.some((o) => o.alive && o.lastTile === t);
  return w.cracks[t]! + (occupied ? 1 : 0) >= ice.crossings - 1;
}

/** Tiles a bot should not stand on right now. */
function dangerMask(w: World): Uint8Array {
  const danger = new Uint8Array(w.width * w.height);
  for (let i = 0; i < danger.length; i++) if (w.warning[i]) danger[i] = 1;
  // Weak ice one crossing from breaking: bots do not step on it again.
  if (w.spec.arena.weakIce) for (let i = 0; i < danger.length; i++) if (w.weak[i] && breaking(w, i)) danger[i] = 1;
  if (w.hazards.some((h) => h.kind === "sweeper")) {
    for (let i = 0; i < danger.length; i++) {
      const dx = (i % w.width) + 0.5 - w.width / 2;
      const dy = Math.floor(i / w.width) + 0.5 - w.height / 2;
      if (Math.hypot(dx, dy) < SWEEPER_CORE_RADIUS) danger[i] = 1;
    }
  }
  // Enemies are dangerous like roamers (chasers are harder to escape: wider margin).
  for (const e of w.enemies) {
    const reach = e.behavior === "chase" ? 2 : 1.5;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const t = tileAt(w, e.x + dx, e.y + dy);
        if (t >= 0 && Math.hypot(dx, dy) <= reach + ROAMER_RADIUS) danger[t] = 1;
      }
    }
  }
  for (const h of w.hazards) {
    if (h.kind === "falling_block" && h.target >= 0) danger[h.target] = 1;
    if (h.kind === "roamer") {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const t = tileAt(w, h.x + dx, h.y + dy);
          if (t >= 0 && Math.hypot(dx, dy) <= 1.5 + ROAMER_RADIUS) danger[t] = 1;
        }
      }
    }
  }
  return danger;
}

const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** BFS over passable solid tiles from `start`; returns parent links and distance. */
function bfs(w: World, start: number, maxDepth: number, passable: (t: number) => boolean = () => true) {
  const parent = new Int32Array(w.width * w.height).fill(-2);
  const depth = new Int32Array(w.width * w.height).fill(-1);
  const order: number[] = [start];
  parent[start] = -1;
  depth[start] = 0;
  for (let q = 0; q < order.length; q++) {
    const cur = order[q]!;
    if (depth[cur]! >= maxDepth) continue;
    const cx = tileX(w, cur);
    const cy = tileY(w, cur);
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inInset(w, nx, ny)) continue;
      const n = idx(w, nx, ny);
      if (parent[n] !== -2 || !isSolid(w, n) || !passable(n)) continue;
      parent[n] = cur;
      depth[n] = depth[cur]! + 1;
      order.push(n);
    }
  }
  return { parent, depth, order };
}

function pathTo(parent: Int32Array, goal: number): number[] {
  const path: number[] = [];
  for (let t = goal; parent[t] !== -1 && parent[t] !== -2; t = parent[t]!) path.push(t);
  return path.reverse();
}

function replan(w: World, p: Player, danger: Uint8Array): void {
  const bot = p.bot!;
  const here = tileAt(w, p.x, p.y);
  bot.replanAt = w.tick + (bot.skill === "beginner" ? BEGINNER_REPLAN_TICKS : REPLAN_TICKS) + (p.id % 3) * 2;
  if (here < 0 || !isSolid(w, here)) {
    bot.path = [];
    bot.goal = null;
    return;
  }
  const safe = (t: number) => !danger[t];

  // 1. Escape danger: nearest safe tile, walking through danger if necessary.
  if (!safe(here)) {
    const escape = bfs(w, here, 24, (t) => !breaking(w, t));
    const goal = escape.order.find(safe);
    bot.goal = goal ?? null;
    bot.path = goal === undefined ? [] : pathTo(escape.parent, goal);
    return;
  }
  // 2. Safe while the floor is about to change: hold position.
  if (w.pending.some((pe) => pe.removes.length > 0)) {
    bot.goal = here;
    bot.path = [];
    return;
  }
  // Escape games: head for the exit over safe tiles, however far it is.
  if (w.exitTile >= 0) {
    const route = bfs(w, here, w.width * w.height, safe);
    if (route.parent[w.exitTile] !== -2) {
      bot.goal = w.exitTile;
      bot.path = pathTo(route.parent, w.exitTile);
      return;
    }
  }
  // From here on, only walk over safe tiles.
  const { parent, depth, order } = bfs(w, here, 24, safe);
  // 3. Nearby pickup on a safe tile.
  const pickupTiles = new Set(w.pickups.map((pk) => pk.tile));
  const pickupGoal = order.find((t) => pickupTiles.has(t) && safe(t) && depth[t]! <= 10);
  if (pickupGoal !== undefined) {
    bot.goal = pickupGoal;
    bot.path = pathTo(parent, pickupGoal);
    return;
  }
  // 4. Keep the current goal while it is still safe and reachable.
  if (bot.goal !== null && safe(bot.goal) && parent[bot.goal] !== -2 && bot.goal !== here) {
    bot.path = pathTo(parent, bot.goal);
    return;
  }
  // 5. Wander to a random safe tile with solid surroundings.
  const solidNeighbours = (t: number) =>
    NEIGHBOURS.filter(([dx, dy]) => isSolid(w, tileAt(w, tileX(w, t) + dx + 0.5, tileY(w, t) + dy + 0.5))).length;
  const candidates = order.filter((t) => safe(t) && depth[t]! <= WANDER_RADIUS && solidNeighbours(t) >= 3);
  if (candidates.length === 0) {
    bot.goal = here;
    bot.path = [];
    return;
  }
  bot.goal = candidates[int(w.rng.bots, candidates.length)]!;
  bot.path = pathTo(parent, bot.goal);
}

function axis(d: number): -1 | 0 | 1 {
  return d > ARRIVE_EPS ? 1 : d < -ARRIVE_EPS ? -1 : 0;
}

/** Accelerate towards a velocity proportional to the distance left; push against the glide to brake. */
function steer(distance: number, velocity: number, maxSpeed: number): -1 | 0 | 1 {
  // A low gain: a skater arriving slowly can stop on the next tile when the path turns.
  const want = Math.max(-maxSpeed, Math.min(maxSpeed, distance * 2));
  const diff = want - velocity;
  return diff > 0.35 ? 1 : diff < -0.35 ? -1 : 0;
}

export function botInput(w: World, p: Player, danger: Uint8Array): InputFrame {
  const bot = p.bot!;
  if (bot.skill === "beginner" && w.tick < w.playStartTick + BEGINNER_ORIENTATION_TICKS) return NO_INPUT;
  const here = tileAt(w, p.x, p.y);
  // A beginner does not react instantly to danger: only at its (slower) replan time.
  const reacts = bot.skill !== "beginner" && here >= 0 && danger[here] && bot.path.length === 0;
  if (w.tick >= bot.replanAt || reacts) replan(w, p, danger);
  while (bot.path.length > 0 && bot.path[0] === here) bot.path.shift();
  // Another player cracked a tile on the way: plan again rather than step onto ice that breaks.
  if (bot.path.some((t) => breaking(w, t))) {
    replan(w, p, danger);
    while (bot.path.length > 0 && bot.path[0] === here) bot.path.shift();
  }

  const target = bot.path.length > 0 ? tileCenter(w, bot.path[0]!) : here >= 0 ? tileCenter(w, here) : { x: p.x, y: p.y };
  let dx = axis(target.x - p.x);
  let dy = axis(target.y - p.y);
  if (w.spec.players.movement === "skate") {
    // Skating bots steer their velocity: they brake before the next tile instead of sliding past it.
    // Bots skate a little below top speed, so they can stop in time.
    const cruise = w.runtime.moveSpeed * 0.75;
    dx = steer(target.x - p.x, p.vx, cruise);
    dy = steer(target.y - p.y, p.vy, cruise);
    // Sliding towards ice that breaks (or a hole) within stopping distance: brake against the glide.
    const v = Math.hypot(p.vx, p.vy);
    if (v > 0.2) {
      const stop = (v * v) / (2 * (w.runtime.moveSpeed / SKATE_ACCEL_SEC)) + 0.45;
      for (const f of [0.35, 0.7, 1]) {
        const t = tileAt(w, p.x + (p.vx / v) * stop * f, p.y + (p.vy / v) * stop * f);
        if (t !== here && (breaking(w, t) || !isSolid(w, t))) {
          dx = p.vx > 0.15 ? -1 : p.vx < -0.15 ? 1 : 0;
          dy = p.vy > 0.15 ? -1 : p.vy < -0.15 ? 1 : 0;
          break;
        }
      }
    }
  } else if (dx !== 0 && dy !== 0) {
    // Move one axis at a time when off-centre, so bots don't cut corners over holes.
    if (Math.abs(target.x - p.x) > Math.abs(target.y - p.y)) dy = 0;
    else dx = 0;
  }

  const { abilities } = w.spec.players;
  let jump = false;
  if (abilities.includes("jump") && !isAirborne(w, p) && w.tick >= p.jumpReadyAt) {
    for (const h of w.hazards) {
      if (h.kind === "sweeper" && shouldJumpSweeper(w, p, h)) jump = true;
      if (h.kind === "falling_block" && h.target === here && h.impactAt - w.tick <= secToTicks(0.4)) jump = true;
      if (h.kind === "roamer" && Math.hypot(h.x - p.x, h.y - p.y) < 1.1) jump = true;
    }
    const pendingVoid = w.pending.some((pe) => pe.effectTick - w.tick <= 4 && pe.removes.includes(here));
    if (pendingVoid) jump = true;
  }
  const fleeing = here >= 0 && danger[here] === 1 && bot.path.length > 1;
  const dash = abilities.includes("dash") && fleeing && w.tick >= p.dashReadyAt;
  return { dx, dy, dash, jump, ...botAim(w, p) };
}

/** Aim at the nearest enemy in range, quantised to 8 directions (like a human's facing). */
function botAim(w: World, p: Player): Pick<InputFrame, "fire" | "aim"> {
  const atk = w.runtime.attack;
  if (!atk || w.enemies.length === 0 || w.tick < p.attackReadyAt) return {};
  let best: { dx: number; dy: number; d: number } | null = null;
  for (const e of w.enemies) {
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d <= atk.rangeTiles && (!best || d < best.d)) best = { dx, dy, d };
  }
  if (!best) return {};
  const angle = Math.round(Math.atan2(best.dy, best.dx) / (Math.PI / 4)) * (Math.PI / 4);
  const q = (v: number): -1 | 0 | 1 => (v > 0.5 ? 1 : v < -0.5 ? -1 : 0);
  return { fire: true, aim: { x: q(Math.cos(angle)), y: q(Math.sin(angle)) } };
}

export function botInputs(w: World, inputs: InputFrame[]): void {
  if (!w.players.some((p) => p.bot && p.alive)) return;
  const danger = dangerMask(w);
  for (const p of w.players) {
    if (p.bot && p.alive) inputs[p.id] = botInput(w, p, danger);
  }
}

