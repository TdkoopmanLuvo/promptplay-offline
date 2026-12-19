import type { HazardKind } from "@/mechanics/catalog";
import { LIMITS } from "@/spec/schema";
import { insetTiles, isSolid, tileAt, tileCenter } from "../floor";
import { int, next } from "../rng";
import { DT, PLAYER_RADIUS, secToTicks, type Hazard, type Player, type World } from "../types";
import { damage } from "./damage";

export const SWEEPER_HALF_WIDTH = 0.15;
export const ROAMER_RADIUS = 0.4;
export const DEFAULT_HAZARD_SPEED = 2;
export const BLOCK_START_GRACE_SEC = 2;

export const isAirborne = (w: World, p: Player) => w.tick < p.airborneUntil;

export function blockWarningTicks(speed: number): number {
  return secToTicks(Math.max(0.6, 1.6 - speed * 0.15));
}
function blockCooldownTicks(speed: number): number {
  return secToTicks(Math.max(0.3, 2 - speed * 0.25));
}

export function spawnHazard(w: World, kind: HazardKind, speed: number): boolean {
  if (w.hazards.length >= LIMITS.totalHazardCap) return false;
  const r = w.rng.spawn;
  let h: Hazard;
  if (kind === "sweeper") {
    h = { kind, angle: next(r) * Math.PI, angularSpeed: speed * 0.35 * (next(r) < 0.5 ? 1 : -1) };
  } else if (kind === "falling_block") {
    // Grace period: no block targets anyone in the first moments of play.
    const earliest = Math.max(w.tick, w.playStartTick + secToTicks(BLOCK_START_GRACE_SEC));
    h = { kind, speed, target: -1, impactAt: -1, nextAt: earliest + int(r, secToTicks(1)) };
  } else {
    const tiles = insetTiles(w);
    const c = tileCenter(w, tiles[int(r, tiles.length)]!);
    const a = next(r) * Math.PI * 2;
    h = { kind, x: c.x, y: c.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed };
  }
  w.hazards.push(h);
  return true;
}

/** Endpoints of a sweeper beam: a full line through the arena centre. */
export function sweeperSegment(w: World, h: Extract<Hazard, { kind: "sweeper" }>) {
  const cx = w.width / 2;
  const cy = w.height / 2;
  const len = Math.max(w.width, w.height) / 2;
  const dx = Math.cos(h.angle) * len;
  const dy = Math.sin(h.angle) * len;
  return { x1: cx - dx, y1: cy - dy, x2: cx + dx, y2: cy + dy };
}

export function distToSegment(px: number, py: number, s: { x1: number; y1: number; x2: number; y2: number }) {
  const vx = s.x2 - s.x1;
  const vy = s.y2 - s.y1;
  const t = Math.max(0, Math.min(1, ((px - s.x1) * vx + (py - s.y1) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - (s.x1 + t * vx), py - (s.y1 + t * vy));
}

function pickBlockTarget(w: World): number {
  const r = w.rng.spawn;
  const alive = w.players.filter((p) => p.alive);
  if (alive.length > 0 && next(r) < 0.5) {
    const p = alive[int(r, alive.length)]!;
    const t = tileAt(w, p.x, p.y);
    if (t >= 0) return t;
  }
  const tiles = insetTiles(w).filter((i) => isSolid(w, i));
  const pool = tiles.length > 0 ? tiles : insetTiles(w);
  return pool[int(r, pool.length)]!;
}

export function updateHazards(w: World): void {
  const lo = w.inset + ROAMER_RADIUS;
  const hiX = w.width - w.inset - ROAMER_RADIUS;
  const hiY = w.height - w.inset - ROAMER_RADIUS;

  for (const h of w.hazards) {
    if (h.kind === "sweeper") {
      h.angle += h.angularSpeed * DT;
      const seg = sweeperSegment(w, h);
      for (const p of w.players) {
        if (p.alive && !isAirborne(w, p) && distToSegment(p.x, p.y, seg) < PLAYER_RADIUS + SWEEPER_HALF_WIDTH) {
          damage(w, p, "sweeper");
        }
      }
    } else if (h.kind === "falling_block") {
      if (h.target < 0 && w.tick >= h.nextAt) {
        h.target = pickBlockTarget(w);
        h.impactAt = w.tick + blockWarningTicks(h.speed);
      } else if (h.target >= 0 && w.tick >= h.impactAt) {
        for (const p of w.players) {
          if (p.alive && !isAirborne(w, p) && tileAt(w, p.x, p.y) === h.target) damage(w, p, "falling_block");
        }
        h.target = -1;
        h.nextAt = w.tick + blockCooldownTicks(h.speed);
      }
    } else {
      h.x += h.vx * DT;
      h.y += h.vy * DT;
      if (h.x < lo || h.x > hiX) {
        h.vx = -h.vx;
        h.x = Math.min(hiX, Math.max(lo, h.x));
      }
      if (h.y < lo || h.y > hiY) {
        h.vy = -h.vy;
        h.y = Math.min(hiY, Math.max(lo, h.y));
      }
      for (const p of w.players) {
        if (p.alive && !isAirborne(w, p) && Math.hypot(p.x - h.x, p.y - h.y) < PLAYER_RADIUS + ROAMER_RADIUS) {
          damage(w, p, "roamer");
        }
      }
    }
  }
}
