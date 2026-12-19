import type { Action, GameSpec } from "@/spec/schema";
import { int, next, shuffle, type Rng } from "./rng";
import { SOLID, VOID, type World } from "./types";

export const idx = (w: World | { width: number }, x: number, y: number) => y * w.width + x;
export const tileX = (w: World, i: number) => i % w.width;
export const tileY = (w: World, i: number) => Math.floor(i / w.width);
export const tileCenter = (w: World, i: number) => ({ x: tileX(w, i) + 0.5, y: tileY(w, i) + 0.5 });

export function inInset(w: World, x: number, y: number, inset = w.inset): boolean {
  return x >= inset && y >= inset && x < w.width - inset && y < w.height - inset;
}

/** Tile index under a world position, or -1 when outside the arena. */
export function tileAt(w: World, x: number, y: number): number {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= w.width || ty >= w.height) return -1;
  return idx(w, tx, ty);
}

export function isSolid(w: World, i: number): boolean {
  return i >= 0 && w.floor[i] === SOLID && inInset(w, tileX(w, i), tileY(w, i));
}

export function insetTiles(w: World, inset = w.inset): number[] {
  const out: number[] = [];
  for (let y = inset; y < w.height - inset; y++) {
    for (let x = inset; x < w.width - inset; x++) out.push(idx(w, x, y));
  }
  return out;
}

export function maxInset(w: World): number {
  return Math.floor((Math.min(w.width, w.height) - 4) / 2);
}

export function spawnPoints(width: number, height: number): { x: number; y: number }[] {
  return [
    { x: 2.5, y: 2.5 },
    { x: width - 2.5, y: height - 2.5 },
    { x: width - 2.5, y: 2.5 },
    { x: 2.5, y: height - 2.5 },
  ];
}

export function initialFloor(spec: GameSpec, rng: Rng): Uint8Array {
  const { width, height, initialFloor: kind } = spec.arena;
  const floor = new Uint8Array(width * height).fill(SOLID);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (kind === "checker") {
        // Scattered single holes on a lattice; every solid tile stays connected.
        if (x % 3 === 1 && y % 3 === 1) floor[i] = VOID;
      } else if (kind === "rings") {
        // Concentric void rings with bridges in the middle of each side.
        const d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
        const ring = Math.floor(d) % 4 === 2;
        const bridge = Math.abs(x - cx) < 1 || Math.abs(y - cy) < 1;
        if (ring && !bridge) floor[i] = VOID;
      } else if (kind === "random") {
        if (next(rng) < 0.15) floor[i] = VOID;
      }
    }
  }
  for (const p of spawnPoints(width, height)) floor[Math.floor(p.y) * width + Math.floor(p.x)] = SOLID;
  return floor;
}

/** Target set of solid tiles for a reshuffle. */
function reshuffleTarget(w: World, rng: Rng, pattern: string, safeFraction: number): Set<number> {
  const tiles = insetTiles(w);
  const k = Math.max(1, Math.round(safeFraction * tiles.length));
  const target = new Set<number>();
  if (pattern === "stripes") {
    const vertical = next(rng) < 0.5;
    const offset = int(rng, 4);
    const solidPerPeriod = Math.min(3, Math.max(1, Math.round(4 * safeFraction)));
    for (const i of tiles) {
      const line = vertical ? tileX(w, i) : tileY(w, i);
      if ((line + offset) % 4 < solidPerPeriod) target.add(i);
    }
    return target;
  }
  if (pattern === "checker") {
    // 2×2 checker blocks; roughly half the floor regardless of safeFraction.
    const parity = int(rng, 2);
    for (const i of tiles) {
      if ((Math.floor(tileX(w, i) / 2) + Math.floor(tileY(w, i) / 2) + parity) % 2 === 0) target.add(i);
    }
    return target;
  }
  if (pattern === "islands") {
    let guard = 0;
    while (target.size < k && guard++ < 200) {
      const c = tiles[int(rng, tiles.length)]!;
      const r = 1.5 + next(rng);
      const cx = tileX(w, c);
      const cy = tileY(w, c);
      for (const i of tiles) {
        const dx = tileX(w, i) - cx;
        const dy = tileY(w, i) - cy;
        if (dx * dx + dy * dy <= r * r) target.add(i);
      }
    }
    return target;
  }
  for (const i of shuffle(rng, tiles.slice()).slice(0, k)) target.add(i);
  return target;
}

/** Decide (at warning time) which tiles an action removes / adds. Deterministic via rng. */
export function planFloorAction(
  w: World,
  rng: Rng,
  action: Action,
): { removes: number[]; adds: number[]; newInset: number | null } {
  const none = { removes: [], adds: [], newInset: null };
  switch (action.kind) {
    case "floor.reshuffle": {
      const target = reshuffleTarget(w, rng, action.pattern, action.safeFraction);
      const removes: number[] = [];
      const adds: number[] = [];
      for (const i of insetTiles(w)) {
        const solid = w.floor[i] === SOLID;
        if (solid && !target.has(i)) removes.push(i);
        if (!solid && target.has(i)) adds.push(i);
      }
      return { removes, adds, newInset: null };
    }
    case "floor.collapse": {
      const solid = insetTiles(w).filter((i) => w.floor[i] === SOLID);
      const n = Math.round(action.fraction * solid.length);
      shuffle(rng, solid);
      if (action.pattern === "outside_in") {
        const cx = w.width / 2;
        const cy = w.height / 2;
        const dist = (i: number) => Math.max(Math.abs(tileX(w, i) + 0.5 - cx), Math.abs(tileY(w, i) + 0.5 - cy));
        solid.sort((a, b) => dist(b) - dist(a));
      } else if (action.pattern === "stripes") {
        const vertical = next(rng) < 0.5;
        const lines = shuffle(rng, Array.from({ length: vertical ? w.width : w.height }, (_, k) => k));
        const rank = new Map(lines.map((line, r) => [line, r]));
        solid.sort((a, b) => rank.get(vertical ? tileX(w, a) : tileY(w, a))! - rank.get(vertical ? tileX(w, b) : tileY(w, b))!);
      }
      return { removes: solid.slice(0, n), adds: [], newInset: null };
    }
    case "floor.restore": {
      const holes = insetTiles(w).filter((i) => w.floor[i] === VOID);
      const n = Math.round(action.fraction * holes.length);
      return { removes: [], adds: shuffle(rng, holes).slice(0, n), newInset: null };
    }
    case "arena.shrink": {
      const newInset = Math.min(maxInset(w), w.inset + action.tiles);
      if (newInset === w.inset) return none;
      const keep = new Set(insetTiles(w, newInset));
      const removes = insetTiles(w).filter((i) => !keep.has(i) && w.floor[i] === SOLID);
      return { removes, adds: [], newInset };
    }
    default:
      return none;
  }
}

export function recomputeWarnings(w: World): void {
  w.warning.fill(0);
  for (const p of w.pending) for (const i of p.removes) w.warning[i] = 1;
}

/** Nearest solid, non-warned tile to a position (ties broken by index — deterministic). */
export function nearestSafeTile(w: World, x: number, y: number): number {
  let best = -1;
  let bestD = Infinity;
  for (const i of insetTiles(w)) {
    if (w.floor[i] !== SOLID || w.warning[i]) continue;
    const c = tileCenter(w, i);
    const d = (c.x - x) ** 2 + (c.y - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  if (best >= 0) return best;
  // No safe tile: fall back to any solid tile, then to restoring the centre tile.
  for (const i of insetTiles(w)) if (w.floor[i] === SOLID) return i;
  const centre = idx(w, Math.floor(w.width / 2), Math.floor(w.height / 2));
  w.floor[centre] = SOLID;
  return centre;
}

/**
 * Escape games (reach_exit, 11 Dec 2026): a maze of two-tile-wide paths over the drop, with the exit in the room that is
 * furthest along the paths from the nearest start corner in use (a fair race: no player starts close). Rooms are 2×2 blocks at x, y = 1 + 3k; walls between them are opened by a seeded
 * depth-first search (every room reachable), then about one in sixteen remaining walls is opened as well, so there
 * is sometimes more than one way round. Each spawn point gets a straight two-tile path to its nearest room.
 * Uses only the rng it is given, so other games consume no extra randomness.
 */
export function mazeFloor(width: number, height: number, rng: Rng, players = 4): { floor: Uint8Array; exit: number } {
  // Some random mazes put every room close to a start corner. Build up to six from the same stream and keep the
  // one whose exit is furthest from the nearest start (stop early once it is at least the arena's room width).
  const rooms = Math.floor((Math.min(width, height) - 4) / 3) + 1;
  let best = buildMaze(width, height, rng, players);
  for (let k = 1; k < 6 && best.steps < rooms; k++) {
    const next = buildMaze(width, height, rng, players);
    if (next.steps > best.steps) best = next;
  }
  return { floor: best.floor, exit: best.exit };
}

function buildMaze(width: number, height: number, rng: Rng, players: number): { floor: Uint8Array; exit: number; steps: number } {
  const floor = new Uint8Array(width * height).fill(VOID);
  const set = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < width && y < height) floor[y * width + x] = SOLID;
  };
  const nx = Math.floor((width - 4) / 3) + 1;
  const ny = Math.floor((height - 4) / 3) + 1;
  const room = (k: number, l: number) => {
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) set(1 + 3 * k + dx, 1 + 3 * l + dy);
  };
  // Open the wall between room (k, l) and its neighbour to the right (dir 0) or below (dir 1).
  const open = (k: number, l: number, dir: 0 | 1) => {
    for (let d = 0; d < 2; d++) dir === 0 ? set(3 + 3 * k, 1 + 3 * l + d) : set(1 + 3 * k + d, 3 + 3 * l);
  };
  const key = (k: number, l: number, dir: 0 | 1) => `${k},${l},${dir}`;
  const opened = new Set<string>();
  for (let l = 0; l < ny; l++) for (let k = 0; k < nx; k++) room(k, l);

  const cx = Math.round((nx - 1) / 2);
  const cy = Math.round((ny - 1) / 2);
  const seen = new Uint8Array(nx * ny);
  const stack: [number, number][] = [[cx, cy]];
  seen[cy * nx + cx] = 1;
  while (stack.length > 0) {
    const [k, l] = stack[stack.length - 1]!;
    const options = shuffle(rng, [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]).filter(
      ([dk, dl]) => k + dk >= 0 && l + dl >= 0 && k + dk < nx && l + dl < ny && !seen[(l + dl) * nx + k + dk],
    );
    if (options.length === 0) { stack.pop(); continue; }
    const [dk, dl] = options[0]!;
    const k2 = k + dk;
    const l2 = l + dl;
    const dir: 0 | 1 = dk !== 0 ? 0 : 1;
    const ok = Math.min(k, k2);
    const ol = Math.min(l, l2);
    open(ok, ol, dir);
    opened.add(key(ok, ol, dir));
    seen[l2 * nx + k2] = 1;
    stack.push([k2, l2]);
  }
  // A few extra openings: loops instead of one single route.
  for (let l = 0; l < ny; l++) {
    for (let k = 0; k < nx; k++) {
      for (const dir of [0, 1] as const) {
        if ((dir === 0 && k + 1 >= nx) || (dir === 1 && l + 1 >= ny) || opened.has(key(k, l, dir))) continue;
        if (next(rng) < 0.0625) { open(k, l, dir); opened.add(key(k, l, dir)); }
      }
    }
  }
  // Spawn points: the block of tiles between the spawn and the nearest tile of its nearest room is made solid
  // (spawns sit at most two tiles from a room, so this is a short, wide connection).
  for (const p of spawnPoints(width, height)) {
    const sx = Math.floor(p.x);
    const sy = Math.floor(p.y);
    const tk = Math.min(nx - 1, Math.max(0, Math.round((sx - 1.5) / 3)));
    const tl = Math.min(ny - 1, Math.max(0, Math.round((sy - 1.5) / 3)));
    const tx = Math.min(Math.max(sx, 1 + 3 * tk), 2 + 3 * tk);
    const ty = Math.min(Math.max(sy, 1 + 3 * tl), 2 + 3 * tl);
    for (let y = Math.min(sy, ty); y <= Math.max(sy, ty); y++) for (let x = Math.min(sx, tx); x <= Math.max(sx, tx); x++) set(x, y);
    // Never a one-tile stub: widen the spawn tile's own row and column by one towards the room.
    set(sx + (tx >= sx ? 1 : -1), sy);
    set(sx, sy + (ty >= sy ? 1 : -1));
  }
  // Exit: the room whose shortest maze distance to the nearest start room is largest (ties: nearest the centre).
  const roomOf = (x: number, y: number) => [Math.min(nx - 1, Math.max(0, Math.round((x - 1.5) / 3))), Math.min(ny - 1, Math.max(0, Math.round((y - 1.5) / 3)))] as const;
  const linked = (k: number, l: number, dk: number, dl: number) =>
    dk !== 0 ? opened.has(key(Math.min(k, k + dk), l, 0)) : opened.has(key(k, Math.min(l, l + dl), 1));
  const dist = new Int32Array(nx * ny).fill(-1);
  const queue: number[] = [];
  // Only the corners where a player starts count (a solo game puts the exit far from its one start).
  for (const p of spawnPoints(width, height).slice(0, Math.max(1, players))) {
    const [k, l] = roomOf(Math.floor(p.x), Math.floor(p.y));
    if (dist[l * nx + k] !== 0) { dist[l * nx + k] = 0; queue.push(l * nx + k); }
  }
  for (let q = 0; q < queue.length; q++) {
    const cur = queue[q]!;
    const k = cur % nx;
    const l = Math.floor(cur / nx);
    for (const [dk, dl] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const k2 = k + dk;
      const l2 = l + dl;
      if (k2 < 0 || l2 < 0 || k2 >= nx || l2 >= ny || dist[l2 * nx + k2] !== -1 || !linked(k, l, dk, dl)) continue;
      dist[l2 * nx + k2] = dist[cur]! + 1;
      queue.push(l2 * nx + k2);
    }
  }
  let best = cy * nx + cx;
  const centreGap = (r: number) => Math.abs((r % nx) - (nx - 1) / 2) + Math.abs(Math.floor(r / nx) - (ny - 1) / 2);
  for (let r = 0; r < nx * ny; r++) {
    if (dist[r]! > dist[best]! || (dist[r] === dist[best] && centreGap(r) < centreGap(best))) best = r;
  }
  const ex = 1 + 3 * (best % nx) + (1 + 3 * (best % nx) + 1 <= (width - 1) / 2 ? 1 : 0);
  const ey = 1 + 3 * Math.floor(best / nx) + (1 + 3 * Math.floor(best / nx) + 1 <= (height - 1) / 2 ? 1 : 0);
  return { floor, exit: ey * width + ex, steps: dist[best]! };
}
