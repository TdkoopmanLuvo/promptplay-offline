import { LIMITS } from "@/spec/schema";
import type { EnemyTier } from "@/mechanics/catalog";
import { announce } from "../feed";
import { insetTiles, tileCenter } from "../floor";
import { int, next } from "../rng";
import { DT, PLAYER_RADIUS, secToTicks, type Enemy, type InputFrame, type Player, type World } from "../types";
import { damage } from "./damage";
import { isAirborne } from "./hazards";
import { t } from "@/i18n/lang";

/**
 * Combat: enemies (roam / chase), the players' projectile attack, and defeat.
 * Deterministic. Projectiles only ever damage enemies — never players.
 * Systems are no-ops (and consume no randomness) in games without enemies or an attack.
 */

export const ENEMY_RADIUS = 0.4;
export const PROJECTILE_RADIUS = 0.15;
const SPAWN_MIN_DISTANCE = 3;
const HIT_FLASH_TICKS = secToTicks(0.15);

const TIER_TEXT: Record<EnemyTier, string> = {
  get normal() { return t("Een vijand", "An enemy"); },
  get strong() { return t("Een sterke vijand", "A strong enemy"); },
  get elite() { return t("Een elitevijand", "An elite enemy"); },
};
const DEFEAT_TEXT: Record<EnemyTier, string> = {
  get normal() { return t("een vijand", "an enemy"); },
  get strong() { return t("een sterke vijand", "a strong enemy"); },
  get elite() { return t("een elitevijand", "an elite enemy"); },
};

export function spawnEnemy(w: World, tier: EnemyTier): boolean {
  if (w.enemies.length >= LIMITS.totalEnemyCap) return false;
  const def = w.spec.enemies.find((e) => e.tier === tier);
  if (!def) return false;
  const r = w.rng.enemies;
  const tiles = insetTiles(w);
  const alive = w.players.filter((p) => p.alive);
  const far = tiles.filter((t) => {
    const c = tileCenter(w, t);
    return alive.every((p) => Math.hypot(p.x - c.x, p.y - c.y) >= SPAWN_MIN_DISTANCE);
  });
  const pool = far.length > 0 ? far : tiles;
  const c = tileCenter(w, pool[int(r, pool.length)]!);
  const rt = w.runtime.enemies[tier];
  const a = next(r) * Math.PI * 2;
  w.enemies.push({
    id: w.nextEnemyId++,
    tier,
    behavior: def.behavior,
    x: c.x,
    y: c.y,
    vx: Math.cos(a) * rt.speed,
    vy: Math.sin(a) * rt.speed,
    health: rt.health,
    maxHealth: rt.health,
    hitUntil: 0,
  });
  return true;
}

export function announceEnemy(w: World, tier: EnemyTier, count: number): string {
  return count > 1
    ? t(`${count} ${tier === "normal" ? "" : tier === "strong" ? "sterke " : "elite"}vijanden verschijnen!`, `${count} ${tier === "normal" ? "" : tier === "strong" ? "strong " : "elite "}enemies appear!`)
    : t(`${TIER_TEXT[tier]} verschijnt!`, `${TIER_TEXT[tier]} appears!`);
}

/** The player a chasing enemy pursues. */
function chaseTarget(w: World, e: Enemy): Player | null {
  const def = w.spec.enemies.find((d) => d.tier === e.tier);
  const alive = w.players.filter((p) => p.alive);
  const humans = alive.filter((p) => p.controller === "human");
  const pool = def?.target === "human" && humans.length > 0 ? humans : alive;
  let best: Player | null = null;
  let bestD = Infinity;
  for (const p of pool) {
    const d = Math.hypot(p.x - e.x, p.y - e.y);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/** Fire for every player who asked to and whose cooldown is ready. */
export function updateAttacks(w: World, inputs: readonly InputFrame[]): void {
  const atk = w.runtime.attack;
  if (!atk) return;
  for (const p of w.players) {
    const input = inputs[p.id];
    if (!p.alive || !input?.fire || w.tick < p.attackReadyAt) continue;
    const dir = input.aim ?? p.facing;
    if (dir.x === 0 && dir.y === 0) continue;
    const norm = dir.x !== 0 && dir.y !== 0 ? Math.SQRT1_2 : 1;
    w.projectiles.push({
      x: p.x,
      y: p.y,
      vx: dir.x * norm * atk.projectileSpeed,
      vy: dir.y * norm * atk.projectileSpeed,
      owner: p.id,
      damage: atk.damage,
      expiresAt: w.tick + secToTicks(atk.rangeTiles / atk.projectileSpeed),
    });
    p.attackReadyAt = w.tick + secToTicks(atk.cooldownSec);
  }
}

/** Move projectiles; a projectile hitting an enemy damages it and disappears. */
export function updateProjectiles(w: World): void {
  if (w.projectiles.length === 0) return;
  const kept = [];
  for (const pr of w.projectiles) {
    pr.x += pr.vx * DT;
    pr.y += pr.vy * DT;
    if (w.tick >= pr.expiresAt || pr.x < 0 || pr.y < 0 || pr.x > w.width || pr.y > w.height) continue;
    const hit = w.enemies.find((e) => e.health > 0 && Math.hypot(e.x - pr.x, e.y - pr.y) < ENEMY_RADIUS + PROJECTILE_RADIUS);
    if (!hit) {
      kept.push(pr);
      continue;
    }
    hit.health -= pr.damage;
    hit.hitUntil = w.tick + HIT_FLASH_TICKS;
    if (hit.health <= 0) {
      const owner = w.players[pr.owner];
      if (owner) owner.defeats += 1;
      announce(w, { kind: "defeat", message: t(`Speler ${pr.owner + 1} versloeg ${DEFEAT_TEXT[hit.tier]}`, `Player ${pr.owner + 1} defeated ${DEFEAT_TEXT[hit.tier]}`), playerId: pr.owner });
    }
  }
  w.projectiles = kept;
  w.enemies = w.enemies.filter((e) => e.health > 0);
}

/** Move enemies (roam: bounce; chase: steer towards the target) and apply contact damage. */
export function updateEnemies(w: World): void {
  if (w.enemies.length === 0) return;
  const lo = w.inset + ENEMY_RADIUS;
  const hiX = w.width - w.inset - ENEMY_RADIUS;
  const hiY = w.height - w.inset - ENEMY_RADIUS;
  for (const e of w.enemies) {
    const speed = w.runtime.enemies[e.tier].speed;
    if (e.behavior === "chase") {
      const t = chaseTarget(w, e);
      if (t) {
        const dx = t.x - e.x;
        const dy = t.y - e.y;
        const d = Math.hypot(dx, dy);
        if (d > 1e-6) {
          e.vx = (dx / d) * speed;
          e.vy = (dy / d) * speed;
        }
      }
      e.x = Math.min(hiX, Math.max(lo, e.x + e.vx * DT));
      e.y = Math.min(hiY, Math.max(lo, e.y + e.vy * DT));
    } else {
      e.x += e.vx * DT;
      e.y += e.vy * DT;
      if (e.x < lo || e.x > hiX) {
        e.vx = -e.vx;
        e.x = Math.min(hiX, Math.max(lo, e.x));
      }
      if (e.y < lo || e.y > hiY) {
        e.vy = -e.vy;
        e.y = Math.min(hiY, Math.max(lo, e.y));
      }
    }
    for (const p of w.players) {
      if (p.alive && !isAirborne(w, p) && Math.hypot(p.x - e.x, p.y - e.y) < PLAYER_RADIUS + ENEMY_RADIUS) damage(w, p, "enemy");
    }
  }
}

/** Rescale existing enemies after a runtime speed change (keeps direction). */
export function rescaleEnemySpeed(w: World, tier: EnemyTier, from: number, to: number): void {
  if (from === to || from <= 0) return;
  for (const e of w.enemies) {
    if (e.tier !== tier) continue;
    e.vx *= to / from;
    e.vy *= to / from;
  }
}

/** Apply a runtime health change to existing enemies: max health changes; current health keeps its ratio. */
export function rescaleEnemyHealth(w: World, tier: EnemyTier, to: number): void {
  for (const e of w.enemies) {
    if (e.tier !== tier) continue;
    const ratio = e.health / e.maxHealth;
    e.maxHealth = to;
    e.health = Math.max(1, Math.round(to * ratio));
  }
}
