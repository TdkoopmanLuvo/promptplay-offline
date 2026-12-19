import { announce } from "../feed";
import { isSolid, tileAt } from "../floor";
import { DT, PLAYER_RADIUS, VOID, secToTicks, type InputFrame, type Player, type World } from "../types";
import { damage } from "./damage";
import { isAirborne } from "./hazards";
import { t as tr } from "@/i18n/lang";

export const JUMP_TICKS = secToTicks(0.5);
export const JUMP_COOLDOWN = secToTicks(1.5);
export const DASH_TICKS = secToTicks(0.2);
export const DASH_COOLDOWN = secToTicks(1.5);
export const DASH_MULTIPLIER = 2.5;
export const BOOST_MULTIPLIER = 1.5;
/** Skating: seconds from standing still to full speed, and how quickly a glide fades (per second). */
export const SKATE_ACCEL_SEC = 0.6;
export const SKATE_GLIDE = 1.6;

export function updateMovement(w: World, inputs: readonly InputFrame[]): void {
  const { abilities } = w.spec.players;
  const moveSpeed = w.runtime.moveSpeed;
  const canJump = abilities.includes("jump");
  const canDash = abilities.includes("dash");

  for (const p of w.players) {
    if (!p.alive) continue;
    const input = inputs[p.id];
    if (input) {
      if (canJump && input.jump && w.tick >= p.jumpReadyAt && !isAirborne(w, p)) {
        p.airborneUntil = w.tick + JUMP_TICKS;
        p.jumpReadyAt = w.tick + JUMP_COOLDOWN;
      }
      if (canDash && input.dash && w.tick >= p.dashReadyAt) {
        p.dashUntil = w.tick + DASH_TICKS;
        p.dashReadyAt = w.tick + DASH_COOLDOWN;
      }
      const skating = w.spec.players.movement === "skate";
      if (input.dx !== 0 || input.dy !== 0) p.facing = { x: input.dx, y: input.dy };
      if (skating) skate(w, p, input, moveSpeed);
      else if (input.dx !== 0 || input.dy !== 0) {
        const norm = input.dx !== 0 && input.dy !== 0 ? Math.SQRT1_2 : 1;
        const step = topSpeed(w, p, moveSpeed) * DT * norm;
        p.x = Math.min(w.width - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, p.x + input.dx * step));
        p.y = Math.min(w.height - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, p.y + input.dy * step));
      }
    }
    if (!isAirborne(w, p)) crossWeakIce(w, p);
    // Falling: only the tile under the player's centre matters; airborne players never fall.
    if (!isAirborne(w, p) && !isSolid(w, tileAt(w, p.x, p.y))) damage(w, p, "fall");
    if (p.alive) p.aliveTicks += 1;
  }
}

function topSpeed(w: World, p: Player, moveSpeed: number): number {
  let speed = moveSpeed * w.speedMultiplier;
  if (w.tick < p.boostUntil) speed *= BOOST_MULTIPLIER;
  if (w.tick < p.dashUntil) speed *= DASH_MULTIPLIER;
  return speed;
}

/** Ice skating: input accelerates the skater; without input the glide slowly fades. Walls stop the skater. */
function skate(w: World, p: Player, input: InputFrame, moveSpeed: number): void {
  const max = topSpeed(w, p, moveSpeed);
  if (input.dx !== 0 || input.dy !== 0) {
    const norm = input.dx !== 0 && input.dy !== 0 ? Math.SQRT1_2 : 1;
    const accel = (moveSpeed / SKATE_ACCEL_SEC) * DT;
    p.vx += input.dx * norm * accel;
    p.vy += input.dy * norm * accel;
  } else {
    const keep = Math.exp(-SKATE_GLIDE * DT);
    p.vx *= keep;
    p.vy *= keep;
  }
  const v = Math.hypot(p.vx, p.vy);
  if (v > max) {
    p.vx *= max / v;
    p.vy *= max / v;
  }
  if (v < 0.01 && input.dx === 0 && input.dy === 0) {
    p.vx = 0;
    p.vy = 0;
  }
  const nx = p.x + p.vx * DT;
  const ny = p.y + p.vy * DT;
  const cx = Math.min(w.width - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, nx));
  const cy = Math.min(w.height - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, ny));
  if (cx !== nx) p.vx = 0;
  if (cy !== ny) p.vy = 0;
  p.x = cx;
  p.y = cy;
}

/** Each time a skater moves onto a weak tile it cracks further; after the last crossing it breaks. */
function crossWeakIce(w: World, p: Player): void {
  const t = tileAt(w, p.x, p.y);
  if (t === p.lastTile) return;
  p.lastTile = t;
  const ice = w.spec.arena.weakIce;
  if (!ice || t < 0 || !w.weak[t] || !isSolid(w, t)) return;
  w.cracks[t] = Math.min(255, w.cracks[t]! + 1);
  if (w.cracks[t]! >= ice.crossings) {
    w.floor[t] = VOID;
    announce(w, { kind: "ice", message: tr(`Het ijs brak onder speler ${p.id + 1}`, `The ice broke under player ${p.id + 1}`), playerId: p.id });
  }
}
