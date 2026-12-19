import { ENEMY_TIERS, HAZARD_KINDS, PICKUP_KINDS, type EnemyTier, type HazardKind, type PickupKind } from "@/mechanics/catalog";
import { rescaleEnemyHealth, rescaleEnemySpeed } from "./combat";
import { RUNTIME_LIMITS, type Action } from "@/spec/schema";
import type { World } from "../types";
import { t } from "@/i18n/lang";

/**
 * Runtime modifiers: bounded, declarative changes to engine parameters.
 * Deterministic (no randomness) and clamped to RUNTIME_LIMITS, so repeated
 * escalation can never leave the playable envelope.
 */

type ModifyAction = Extract<Action, { kind: "modify" }>;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function applyOp(current: number, a: ModifyAction): number {
  const { min, max } = RUNTIME_LIMITS[a.target];
  const next = a.op === "add" ? current + a.value : a.op === "multiply" ? current * a.value : a.value;
  // Round to avoid float drift across many repeats (keeps the simulation reproducible and readable).
  return clamp(Math.round(next * 1000) / 1000, min, max);
}

/** Rescale existing hazard instances of a kind so a speed change takes effect immediately. */
function rescaleHazards(w: World, kind: HazardKind, from: number, to: number): void {
  if (from === to) return;
  const ratio = to / from;
  for (const h of w.hazards) {
    if (h.kind !== kind) continue;
    if (h.kind === "roamer") {
      h.vx *= ratio;
      h.vy *= ratio;
    } else if (h.kind === "sweeper") {
      h.angularSpeed *= ratio;
    } else {
      h.speed = to;
    }
  }
}

const PLURAL: Record<string, string> = {
  get sweeper() { return t("Vegers", "Sweepers"); },
  get falling_block() { return t("Vallende blokken", "Falling blocks"); },
  get roamer() { return t("Zwervers", "Roamers"); },
  get coin() { return t("Munten", "Coins"); },
  get speed() { return t("Snelheidsboosts", "Speed boosts"); },
  get shield() { return t("Schilden", "Shields"); },
};

/** Apply a modify action. Returns a fixed announcement string (never user text), or null if nothing changed. */
export function applyModify(w: World, a: ModifyAction): string | null {
  const rt = w.runtime;
  if (a.target === "hazard.speed") {
    const kinds: readonly HazardKind[] = a.subject === "all" ? HAZARD_KINDS : [a.subject as HazardKind];
    let up = 0;
    for (const k of kinds) {
      const before = rt.hazardSpeed[k];
      const after = applyOp(before, a);
      rt.hazardSpeed[k] = after;
      rescaleHazards(w, k, before, after);
      up += Math.sign(after - before);
    }
    if (up === 0) return null;
    const who = a.subject === "all" ? "Gevaren" : PLURAL[a.subject!]!;
    return `${who} gaan ${up > 0 ? "sneller" : "langzamer"}`;
  }
  if (a.target === "enemy.speed" || a.target === "enemy.health") {
    const tiers: readonly EnemyTier[] = a.subject === "all" ? ENEMY_TIERS : [a.subject as EnemyTier];
    let up = 0;
    for (const t of tiers) {
      const stats = rt.enemies[t];
      if (a.target === "enemy.speed") {
        const before = stats.speed;
        stats.speed = applyOp(before, a);
        rescaleEnemySpeed(w, t, before, stats.speed);
        up += Math.sign(stats.speed - before);
      } else {
        const before = stats.health;
        stats.health = Math.round(applyOp(before, a));
        rescaleEnemyHealth(w, t, stats.health);
        up += Math.sign(stats.health - before);
      }
    }
    if (up === 0) return null;
    const who = a.subject === "all" || a.subject === "normal" ? t("Vijanden", "Enemies") : a.subject === "strong" ? t("Sterke vijanden", "Strong enemies") : t("Elitevijanden", "Elite enemies");
    if (a.target === "enemy.speed") return t(`${who} gaan ${up > 0 ? "sneller" : "langzamer"}`, `${who} get ${up > 0 ? "faster" : "slower"}`);
    return t(`${who} worden ${up > 0 ? "sterker" : "zwakker"}`, `${who} get ${up > 0 ? "stronger" : "weaker"}`);
  }
  if (a.target === "attack.damage" || a.target === "attack.cooldownSec" || a.target === "attack.projectileSpeed") {
    const atk = rt.attack;
    if (!atk) return null;
    const key = a.target === "attack.damage" ? "damage" : a.target === "attack.cooldownSec" ? "cooldownSec" : "projectileSpeed";
    const before = atk[key];
    atk[key] = key === "damage" ? Math.round(applyOp(before, a)) : applyOp(before, a);
    if (atk[key] === before) return null;
    // Shorter cooldown, more damage or faster shots are all "stronger".
    const stronger = key === "cooldownSec" ? atk[key] < before : atk[key] > before;
    return stronger ? t("Je schoten worden sterker", "Your shots get stronger") : t("Je schoten worden zwakker", "Your shots get weaker");
  }
  if (a.target === "player.moveSpeed") {
    const before = rt.moveSpeed;
    rt.moveSpeed = applyOp(before, a);
    if (rt.moveSpeed === before) return null;
    return rt.moveSpeed > before ? t("Iedereen gaat sneller", "Everyone gets faster") : t("Iedereen gaat langzamer", "Everyone gets slower");
  }
  if (a.target !== "pickup.spawnEverySec" && a.target !== "pickup.max") return null;
  const kinds: readonly PickupKind[] = a.subject === "all" ? PICKUP_KINDS : [a.subject as PickupKind];
  let delta = 0;
  for (const k of kinds) {
    const p = rt.pickups[k];
    if (a.target === "pickup.spawnEverySec") {
      const before = p.spawnEverySec;
      p.spawnEverySec = applyOp(before, a);
      delta += Math.sign(before - p.spawnEverySec); // shorter interval = more often
    } else {
      const before = p.max;
      p.max = Math.round(applyOp(before, a));
      delta += Math.sign(p.max - before);
    }
  }
  if (delta === 0) return null;
  const who = a.subject === "all" ? t("Bonussen", "Pickups") : PLURAL[a.subject!]!;
  if (a.target === "pickup.spawnEverySec") return t(`${who} verschijnen ${delta > 0 ? "vaker" : "minder vaak"}`, `${who} appear ${delta > 0 ? "more often" : "less often"}`);
  return delta > 0 ? t(`Meer ${who.toLowerCase()} tegelijk`, `More ${who.toLowerCase()} at once`) : t(`Minder ${who.toLowerCase()} tegelijk`, `Fewer ${who.toLowerCase()} at once`);
}
