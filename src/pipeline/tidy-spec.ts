/**
 * Deterministic clean-up of harmless AI slips before validation, so a game is not lost over bookkeeping:
 * - removes a `subject` from "modify" actions whose target never takes one (player speed, attack values);
 * - makes `players.controllers` as long as `players.count` (humans first, extra slots filled with bots);
 * - moves a pickup's `spawnEverySec` that is just outside 2–30 s to the nearest allowed value (coins cannot appear faster).
 * It never adds, loosens or changes anything the safety checks look at; validation still runs in full afterwards.
 */
const NO_SUBJECT_TARGETS = new Set(["player.moveSpeed", "attack.damage", "attack.cooldownSec", "attack.projectileSpeed"]);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export function dropStraySubjects(spec: unknown): unknown {
  if (!isObj(spec) || !Array.isArray(spec.events)) return spec;
  let changed = false;
  const events = spec.events.map((ev) => {
    if (!isObj(ev) || !isObj(ev.action)) return ev;
    const a = ev.action;
    if (a.kind !== "modify" || typeof a.target !== "string" || !NO_SUBJECT_TARGETS.has(a.target) || !("subject" in a)) return ev;
    changed = true;
    const { subject: _drop, ...rest } = a;
    return { ...ev, action: rest };
  });
  return changed ? { ...spec, events } : spec;
}

export function fitControllers(spec: unknown): unknown {
  if (!isObj(spec) || !isObj(spec.players)) return spec;
  const { count, controllers } = spec.players;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 4 || !Array.isArray(controllers)) return spec;
  if (!controllers.every((c) => c === "human" || c === "bot") || controllers.length === count) return spec;
  const fitted = [...controllers.filter((c) => c === "human"), ...controllers.filter((c) => c === "bot")].slice(0, count);
  while (fitted.length < count) fitted.push("bot");
  return { ...spec, players: { ...spec.players, controllers: fitted } };
}

export function clampPickupRate(spec: unknown): unknown {
  if (!isObj(spec) || !Array.isArray(spec.pickups)) return spec;
  let changed = false;
  const pickups = spec.pickups.map((p) => {
    if (!isObj(p) || typeof p.spawnEverySec !== "number" || !Number.isFinite(p.spawnEverySec)) return p;
    const v = Math.min(30, Math.max(2, p.spawnEverySec));
    if (v === p.spawnEverySec) return p;
    changed = true;
    return { ...p, spawnEverySec: v };
  });
  return changed ? { ...spec, pickups } : spec;
}

/** All clean-ups, in order. */
export const tidySpec = (spec: unknown): unknown => clampPickupRate(fitControllers(dropStraySubjects(spec)));
