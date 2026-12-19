import { getMechanic, mechanicId, type MechanicSafety } from "@/mechanics/catalog";
import type { GameSpec } from "@/spec/schema";
import type { SafetyManifest } from "./types";

/** Mechanic ids a spec uses, including core mechanics present in every game. */
export function specMechanicIds(spec: GameSpec): string[] {
  const ids = new Set<string>(["core:arena", "core:local_players", "core:creator_text"]);
  for (const e of spec.events) {
    ids.add(mechanicId("action", e.action.kind));
    ids.add(mechanicId("trigger", Object.keys(e.trigger)[0]!));
    if (e.action.kind === "hazard.spawn") ids.add(mechanicId("hazard", e.action.hazard));
    if (e.action.kind === "modify") ids.add(mechanicId("modifier", e.action.target));
  }
  for (const h of spec.hazards) ids.add(mechanicId("hazard", h.kind));
  for (const p of spec.pickups) ids.add(mechanicId("pickup", p.kind));
  if (spec.players.movement === "skate") ids.add("core:skate_movement");
  if (spec.arena.weakIce) ids.add("core:weak_ice");
  for (const a of spec.players.abilities) ids.add(mechanicId("ability", a));
  if (spec.players.attack) ids.add(mechanicId("attack", spec.players.attack.kind));
  for (const e of spec.enemies) ids.add(mechanicId("enemy", e.behavior));
  ids.add(mechanicId("win", spec.winCondition.type));
  return [...ids].sort();
}

const VIOLENCE = ["none", "peril", "abstract", "cartoon", "fantasy", "realistic"] as const;
const INTERACTION = ["none", "local_same_device", "preset_messages", "free_text", "direct_messages", "voice"] as const;
const SCOPE = ["none", "invite_only", "private_group", "matchmade", "open"] as const;
const MONETIZATION = ["none", "transparent_purchase", "subscription", "unknown", "paid_random"] as const;
const RANDOM_REWARD = ["none", "free_random", "paid_random"] as const;
const UGT = ["none", "creator_text", "player_text"] as const;
const EXTERNAL = ["none", "links", "contact_exchange"] as const;

const maxOf = <T extends string>(order: readonly T[], values: T[], fallback: T): T =>
  values.reduce((acc, v) => (order.indexOf(v) > order.indexOf(acc) ? v : acc), fallback);

/**
 * Derive the manifest from mechanic ids by catalog lookup. Unknown ids are
 * recorded, never silently ignored; the policy engine decides what they mean.
 * An optional catalog lookup can be injected for tests of future mechanics.
 */
export function deriveManifestFromIds(
  ids: readonly string[],
  lookup: (id: string) => MechanicSafety | undefined = (id) => getMechanic(id)?.safety,
): SafetyManifest {
  const known: MechanicSafety[] = [];
  const unknown: string[] = [];
  for (const id of ids) {
    const s = lookup(id);
    if (s) known.push(s);
    else unknown.push(id);
  }
  return {
    mechanics: [...ids].sort(),
    unknownMechanics: unknown.sort(),
    maxViolence: maxOf(VIOLENCE, known.map((k) => k.violence), "none"),
    contentCategories: [...new Set(known.map((k) => k.contentCategory))].sort(),
    social: {
      interaction: maxOf(INTERACTION, known.map((k) => k.social.interaction), "none"),
      scope: maxOf(SCOPE, known.map((k) => k.social.scope), "none"),
    },
    monetization: maxOf(MONETIZATION, known.map((k) => k.monetization), "none"),
    randomReward: maxOf(RANDOM_REWARD, known.map((k) => k.randomReward), "none"),
    userGeneratedText: maxOf(UGT, known.map((k) => k.userGeneratedText), "none"),
    externalCommunication: maxOf(EXTERNAL, known.map((k) => k.externalCommunication), "none"),
  };
}

/** Pipeline stage S4: derive the SafetyManifest of a structurally valid spec. */
export function deriveManifest(spec: GameSpec): SafetyManifest {
  return deriveManifestFromIds(specMechanicIds(spec));
}
