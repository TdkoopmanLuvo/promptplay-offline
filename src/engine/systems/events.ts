import type { Action } from "@/spec/schema";
import { announce } from "../feed";
import { planFloorAction, recomputeWarnings } from "../floor";
import { secToTicks, SOLID, VOID, type PendingEvent, type World } from "../types";
import { spawnHazard } from "./hazards";
import { applyModify } from "./modifiers";
import { announceEnemy, spawnEnemy } from "./combat";
import { score } from "./win";
import type { TimedEvent } from "@/spec/schema";
import { actionLabel } from "@/spec/describe";
import { t } from "@/i18n/lang";

const HAZARD_PLURAL: Record<string, string> = {
  get sweeper() { return t("vegers", "sweepers"); },
  get falling_block() { return t("vallende blokken", "falling blocks"); },
  get roamer() { return t("zwervers", "roamers"); },
};

/** Fixed engine strings for announcements — never derived from user text. */
function describe(action: Action): string {
  switch (action.kind) {
    case "floor.reshuffle":
      return t("De vloer schuift", "The floor shifts");
    case "floor.collapse":
      return t("Een deel van de vloer stort in", "Part of the floor collapses");
    case "floor.restore":
      return t("De vloer herstelt zich", "The floor restores itself");
    case "arena.shrink":
      return t("De arena krimpt", "The arena shrinks");
    case "hazard.spawn":
      return t(`Meer ${HAZARD_PLURAL[action.hazard]} op komst`, `More ${HAZARD_PLURAL[action.hazard]} coming`);
    case "players.speed":
      return action.multiplier >= 1 ? t("Sneller", "Faster") : t("Langzamer", "Slower");
    case "modify":
      // Fixed, spec-derived text (e.g. "Enemy speed ×1.1"); never user text.
      return actionLabel(action);
    case "enemy.spawn":
      return action.tier === "normal" ? t("Vijanden op komst", "Enemies coming") : action.tier === "strong" ? t("Een sterke vijand komt eraan", "A strong enemy is coming") : t("Een elitevijand komt eraan", "An elite enemy is coming");
  }
}

function apply(w: World, pe: PendingEvent): void {
  const a = pe.action;
  for (const i of pe.removes) w.floor[i] = VOID;
  for (const i of pe.adds) w.floor[i] = SOLID;
  if (pe.newInset !== null) w.inset = pe.newInset;
  let message: string | null = describe(a);
  if (a.kind === "hazard.spawn") {
    // New hazards use the current runtime speed of their kind (equals the spec speed unless modified).
    for (let k = 0; k < a.count; k++) spawnHazard(w, a.hazard, w.runtime.hazardSpeed[a.hazard]);
  } else if (a.kind === "players.speed") {
    w.speedMultiplier = a.multiplier;
    w.speedUntil = w.tick + secToTicks(a.durationSec);
  } else if (a.kind === "modify") {
    message = applyModify(w, a);
  } else if (a.kind === "enemy.spawn") {
    let n = 0;
    for (let k = 0; k < a.count; k++) if (spawnEnemy(w, a.tier)) n++;
    message = n > 0 ? announceEnemy(w, a.tier, n) : null;
  }
  // Pickups on tiles that just vanished are lost.
  w.pickups = w.pickups.filter((p) => w.floor[p.tile] === SOLID);
  if (message) announce(w, { kind: "event", message });
}

/**
 * State triggers: when the condition is met, schedule the effect after the
 * event's warning (time triggers are pre-scheduled in createWorld).
 */
function checkStateTrigger(w: World, e: TimedEvent, i: number): void {
  const t = e.trigger;
  const st = w.triggers[i]!;
  if (st.done || w.nextEffect[i]! >= 0) return;
  let fire = false;
  if ("scoreReaches" in t) {
    fire = Math.max(...w.players.map((p) => score(w, p))) >= t.scoreReaches;
    if (fire) st.done = true;
  } else if ("everyPoints" in t) {
    const multiple = Math.floor(Math.max(...w.players.map((p) => score(w, p))) / t.everyPoints);
    fire = multiple > st.last;
    if (fire) st.last = multiple;
  } else if ("playersLeft" in t) {
    fire = w.players.filter((p) => p.alive).length <= t.playersLeft;
    if (fire) st.done = true;
  } else if ("onLifeLost" in t) {
    fire = w.lifeLosses > st.last;
    if (fire) st.last = w.lifeLosses;
  }
  if (fire) w.nextEffect[i] = w.tick + secToTicks(e.warningSec);
}

/** Event scheduler: plans each occurrence at warning time, applies it at effect time. */
export function updateEvents(w: World): void {
  w.spec.events.forEach((e, i) => {
    if (!("every" in e.trigger) && !("at" in e.trigger)) checkStateTrigger(w, e, i);
    const effect = w.nextEffect[i]!;
    if (effect < 0 || w.plannedFor[i] === effect) return;
    if (w.tick < effect - secToTicks(e.warningSec)) return;
    const plan = planFloorAction(w, w.rng.events, e.action);
    w.pending.push({ eventIndex: i, effectTick: effect, action: e.action, ...plan });
    w.plannedFor[i] = effect;
    if (effect > w.tick) announce(w, { kind: "warning", message: t(`${describe(e.action)} — zo meteen!`, `${describe(e.action)} — any moment now!`) });
  });

  let changed = w.pending.length > 0;
  const due = w.pending.filter((p) => p.effectTick <= w.tick);
  if (due.length > 0) {
    w.pending = w.pending.filter((p) => p.effectTick > w.tick);
    for (const pe of due) {
      apply(w, pe);
      const e = w.spec.events[pe.eventIndex]!;
      w.nextEffect[pe.eventIndex] = "every" in e.trigger ? pe.effectTick + secToTicks(e.trigger.every) : -1;
    }
    changed = true;
  }
  if (changed) recomputeWarnings(w);

  if (w.speedUntil > 0 && w.tick >= w.speedUntil) {
    w.speedMultiplier = 1;
    w.speedUntil = 0;
  }
}
