/**
 * Mechanic catalog — the single source of game vocabulary.
 *
 * Every mechanic a GameSpec can express is listed here with fixed safety
 * metadata. The spec schema is checked against this catalog (see
 * tests/spec/catalog.test.ts), so a mechanic cannot exist without metadata.
 *
 * Pure data: this module must not import anything.
 */

export type MechanicCategory = "core" | "action" | "hazard" | "pickup" | "ability" | "win" | "modifier" | "trigger" | "enemy" | "attack";

export interface MechanicSafety {
  contentCategory:
    | "abstract"
    | "cartoon_peril"
    /** Abstract targets only (never players or people); defeat = disappearing; no weapon types. */
    | "abstract_combat"
    | "cartoon_combat"
    | "fantasy_combat"
    | "realistic_violence"
    | "horror";
  violence: "none" | "peril" | "abstract" | "cartoon" | "fantasy" | "realistic";
  social: {
    interaction: "none" | "local_same_device" | "preset_messages" | "free_text" | "direct_messages" | "voice";
    scope: "none" | "invite_only" | "private_group" | "matchmade" | "open";
  };
  monetization: "none" | "transparent_purchase" | "subscription" | "paid_random" | "unknown";
  randomReward: "none" | "free_random" | "paid_random";
  userGeneratedText: "none" | "creator_text" | "player_text";
  externalCommunication: "none" | "links" | "contact_exchange";
}

export interface MechanicEntry {
  /** Globally unique id: `${category}:${kind}`. */
  id: string;
  category: MechanicCategory;
  /** The value used in the GameSpec (e.g. `kind: "sweeper"`). */
  kind: string;
  /** Short description, also used to document the vocabulary for the AI. */
  description: string;
  safety: MechanicSafety;
}

const NONE_SOCIAL = { interaction: "none", scope: "none" } as const;

const BASE = {
  social: NONE_SOCIAL,
  monetization: "none",
  randomReward: "none",
  userGeneratedText: "none",
  externalCommunication: "none",
} as const;

const abstract = (): MechanicSafety => ({ ...BASE, contentCategory: "abstract", violence: "none" });
const peril = (): MechanicSafety => ({ ...BASE, contentCategory: "cartoon_peril", violence: "peril" });
const abstractCombat = (): MechanicSafety => ({ ...BASE, contentCategory: "abstract_combat", violence: "abstract" });

export const ACTION_KINDS = [
  "floor.reshuffle",
  "floor.collapse",
  "floor.restore",
  "arena.shrink",
  "hazard.spawn",
  "players.speed",
  "modify",
  "enemy.spawn",
] as const;
export const HAZARD_KINDS = ["sweeper", "falling_block", "roamer"] as const;
export const PICKUP_KINDS = ["coin", "speed", "shield", "red_coin"] as const;
export const ABILITY_KINDS = ["dash", "jump"] as const;
export const WIN_KINDS = ["last_alive", "survive", "most_points", "reach_exit"] as const;
/** Runtime parameters a `modify` action may change (finite allowlist). */
export const MODIFY_TARGETS = [
  "hazard.speed",
  "player.moveSpeed",
  "pickup.spawnEverySec",
  "pickup.max",
  "enemy.speed",
  "enemy.health",
  "attack.damage",
  "attack.cooldownSec",
  "attack.projectileSpeed",
] as const;
/** Enemy tiers: stat blocks defined per game; "stronger" variants use higher tiers. */
export const ENEMY_TIERS = ["normal", "strong", "elite"] as const;
export const ENEMY_BEHAVIORS = ["roam", "chase"] as const;
export const ENEMY_TARGETS = ["nearest_player", "human"] as const;
export const ATTACK_KINDS = ["projectile"] as const;
/** Deterministic event triggers. */
export const TRIGGER_KINDS = ["every", "at", "scoreReaches", "everyPoints", "playersLeft", "onLifeLost"] as const;

export type ActionKind = (typeof ACTION_KINDS)[number];
export type HazardKind = (typeof HAZARD_KINDS)[number];
export type PickupKind = (typeof PICKUP_KINDS)[number];
export type AbilityKind = (typeof ABILITY_KINDS)[number];
export type WinKind = (typeof WIN_KINDS)[number];
export type ModifyTarget = (typeof MODIFY_TARGETS)[number];
export type EnemyTier = (typeof ENEMY_TIERS)[number];
export type EnemyBehavior = (typeof ENEMY_BEHAVIORS)[number];
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

const entry = (
  category: MechanicCategory,
  kind: string,
  description: string,
  safety: MechanicSafety,
): MechanicEntry => ({ id: `${category}:${kind}`, category, kind, description, safety });

export const CATALOG: readonly MechanicEntry[] = [
  // Core mechanics present in every v0.1 game.
  entry("core", "arena", "Top-down tile arena; players fall when standing on a missing tile.", peril()),
  entry("core", "local_players", "1–4 players on one shared device; bots fill empty slots.", {
    ...peril(),
    social: { interaction: "local_same_device", scope: "none" },
  }),
  entry("core", "skate_movement", "Ice-skating movement: players speed up gradually and glide before they stop.", abstract()),
  entry("core", "weak_ice", "Weak floor tiles crack each time a player crosses them and break after a few crossings.", peril()),
  entry("core", "creator_text", "Creator-authored title and description, rendered as plain text.", {
    ...abstract(),
    userGeneratedText: "creator_text",
  }),

  entry("action", "floor.reshuffle", "Replace the floor with a new pattern of safe tiles.", peril()),
  entry("action", "floor.collapse", "Remove a fraction of the remaining floor tiles.", peril()),
  entry("action", "floor.restore", "Restore a fraction of missing floor tiles.", abstract()),
  entry("action", "arena.shrink", "Permanently remove the outer ring(s) of the arena.", peril()),
  entry("action", "hazard.spawn", "Spawn additional hazards of a given kind.", peril()),
  entry("action", "players.speed", "Temporarily change every player's movement speed.", abstract()),
  entry("action", "modify", "Permanently change a runtime parameter (bounded, from an allowlist).", abstract()),
  entry("action", "enemy.spawn", "Spawn enemies of a defined tier.", peril()),

  // Enemies: abstract hovering foes; contact costs a life (same consequence as a hazard).
  entry("enemy", "roam", "Enemy that wanders and bounces around the arena.", peril()),
  entry("enemy", "chase", "Enemy that moves towards a target player.", peril()),

  // Player attacks hit enemies only — never players. Defeated enemies simply disappear.
  entry("attack", "projectile", "Players fire a small projectile that damages enemies.", abstractCombat()),

  // Runtime parameters a `modify` action can change. All values are clamped by the engine.
  entry("modifier", "hazard.speed", "Speed of one hazard kind (or all hazards).", abstract()),
  entry("modifier", "player.moveSpeed", "Every player's base movement speed.", abstract()),
  entry("modifier", "pickup.spawnEverySec", "How often a pickup kind spawns.", abstract()),
  entry("modifier", "pickup.max", "How many of a pickup kind can be on the floor.", abstract()),
  entry("modifier", "enemy.speed", "Speed of one enemy tier (or all enemies).", abstract()),
  entry("modifier", "enemy.health", "Health of one enemy tier (or all enemies).", abstract()),
  entry("modifier", "attack.damage", "Damage of the players' projectile.", abstractCombat()),
  entry("modifier", "attack.cooldownSec", "Time between the players' shots.", abstractCombat()),
  entry("modifier", "attack.projectileSpeed", "Speed of the players' projectile.", abstractCombat()),

  // Event triggers: all read existing deterministic game state.
  entry("trigger", "every", "Repeats every N seconds.", abstract()),
  entry("trigger", "at", "Once, at N seconds.", abstract()),
  entry("trigger", "scoreReaches", "Once, when the highest score reaches N.", abstract()),
  entry("trigger", "everyPoints", "Each time the highest score passes another N points.", abstract()),
  entry("trigger", "playersLeft", "Once, when N or fewer players are still in.", abstract()),
  entry("trigger", "onLifeLost", "Whenever any player loses a life.", abstract()),

  entry("hazard", "sweeper", "A beam rotating around the arena centre; jump over it.", peril()),
  entry("hazard", "falling_block", "Blocks that drop on a tile after a visible shadow warning.", peril()),
  entry("hazard", "roamer", "A hovering obstacle that bounces around the arena.", peril()),

  // Pickups spawn on a timer at seeded positions. They are not rewards for
  // payment and carry no reward randomness the player can buy into.
  entry("pickup", "coin", "Collect for one point.", abstract()),
  entry("pickup", "speed", "Temporary speed boost.", abstract()),
  entry("pickup", "shield", "Absorbs the next hit or fall.", abstract()),
  entry("pickup", "red_coin", "A rarer red coin worth five points.", abstract()),

  entry("ability", "dash", "Short burst of speed with a cooldown.", abstract()),
  entry("ability", "jump", "Brief airborne moment: cross a gap or hop a sweeper.", abstract()),

  entry("win", "last_alive", "Last player standing wins.", peril()),
  entry("win", "survive", "Everyone alive when the timer ends wins.", peril()),
  entry("win", "most_points", "Highest score when the timer ends wins.", abstract()),
  entry("win", "reach_exit", "The arena is a maze over a drop; the first player to reach the exit wins.", peril()),
];

const BY_ID = new Map(CATALOG.map((e) => [e.id, e]));

export function mechanicId(category: MechanicCategory, kind: string): string {
  return `${category}:${kind}`;
}

export function getMechanic(id: string): MechanicEntry | undefined {
  return BY_ID.get(id);
}
