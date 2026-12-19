import { z } from "zod";
import {
  ABILITY_KINDS,
  ATTACK_KINDS,
  ENEMY_BEHAVIORS,
  ENEMY_TARGETS,
  ENEMY_TIERS,
  HAZARD_KINDS,
  MODIFY_TARGETS,
  PICKUP_KINDS,
  type ActionKind,
  type ModifyTarget,
  type TriggerKind,
  type WinKind,
} from "@/mechanics/catalog";

/**
 * GameSpec v0.1 — the only thing the AI is allowed to produce.
 *
 * Unknown object keys are stripped (so AI-supplied "safety" fields never
 * survive parsing); unknown mechanic kinds are rejected.
 */

export const SPEC_VERSION = "0.1" as const;

export const LIMITS = {
  titleMax: 40,
  descriptionMax: 200,
  arenaMin: 8,
  arenaMax: 24,
  playersMax: 4,
  eventsMax: 8,
  hazardsMax: 3,
  pickupsMax: 4,
  totalHazardCap: 12,
  enemiesMax: 3,
  totalEnemyCap: 12,
} as const;

export const THEMES = ["neon", "lava", "ice", "forest", "candy"] as const;
export const INITIAL_FLOORS = ["solid", "checker", "rings", "random"] as const;

/**
 * Engine clamps for runtime parameters changed by `modify`. However often a
 * modifier repeats, values never leave these ranges.
 */
export const RUNTIME_LIMITS: Record<ModifyTarget, { min: number; max: number }> = {
  "hazard.speed": { min: 0.5, max: 8 },
  "player.moveSpeed": { min: 1, max: 10 },
  "pickup.spawnEverySec": { min: 1, max: 60 },
  "pickup.max": { min: 1, max: 12 },
  "enemy.speed": { min: 0.25, max: 8 },
  "enemy.health": { min: 1, max: 20 },
  "attack.damage": { min: 1, max: 10 },
  "attack.cooldownSec": { min: 0.1, max: 5 },
  "attack.projectileSpeed": { min: 2, max: 20 },
};

const ENEMY_MODIFY_TARGETS: readonly ModifyTarget[] = ["enemy.speed", "enemy.health"];
const ATTACK_MODIFY_TARGETS: readonly ModifyTarget[] = ["attack.damage", "attack.cooldownSec", "attack.projectileSpeed"];

/** Allowed `value` ranges per operation (`set` uses the target's runtime limits). */
export const MODIFY_OP_RANGES = { add: { min: -10, max: 10 }, multiply: { min: 0.25, max: 4 } } as const;

export const HazardKindSchema = z.enum(HAZARD_KINDS);
export const PickupKindSchema = z.enum(PICKUP_KINDS);
export const AbilityKindSchema = z.enum(ABILITY_KINDS);
export const EnemyTierSchema = z.enum(ENEMY_TIERS);

/** An enemy tier's bounded stat block. Stronger variants = higher health and/or speed. */
export const EnemyDefSchema = z.object({
  tier: EnemyTierSchema,
  behavior: z.enum(ENEMY_BEHAVIORS),
  /** Who a chasing enemy pursues: the nearest player, or the nearest human (falls back to nearest player). */
  target: z.enum(ENEMY_TARGETS),
  speed: z.number().min(0.5).max(6),
  /** Hits needed to defeat (projectile damage is subtracted). */
  health: z.int().min(1).max(10),
  /** Enemies present at the start. */
  count: z.int().min(0).max(6),
});

/** The players' attack. Projectiles damage enemies only — never players. */
export const AttackSchema = z.object({
  kind: z.enum(ATTACK_KINDS),
  damage: z.int().min(1).max(5),
  projectileSpeed: z.number().min(4).max(16),
  cooldownSec: z.number().min(0.15).max(3),
  rangeTiles: z.number().min(3).max(20),
});

const actionSchemas = {
  "floor.reshuffle": z.object({
    kind: z.literal("floor.reshuffle"),
    pattern: z.enum(["random", "stripes", "checker", "islands"]),
    safeFraction: z.number().min(0.2).max(0.9),
  }),
  "floor.collapse": z.object({
    kind: z.literal("floor.collapse"),
    pattern: z.enum(["random", "outside_in", "stripes"]),
    fraction: z.number().min(0.05).max(0.5),
  }),
  "floor.restore": z.object({
    kind: z.literal("floor.restore"),
    fraction: z.number().min(0.1).max(1),
  }),
  "arena.shrink": z.object({
    kind: z.literal("arena.shrink"),
    tiles: z.int().min(1).max(3),
  }),
  "hazard.spawn": z.object({
    kind: z.literal("hazard.spawn"),
    hazard: HazardKindSchema,
    count: z.int().min(1).max(5),
  }),
  "players.speed": z.object({
    kind: z.literal("players.speed"),
    multiplier: z.number().min(0.5).max(2),
    durationSec: z.number().min(1).max(30),
  }),
  "enemy.spawn": z.object({
    kind: z.literal("enemy.spawn"),
    tier: EnemyTierSchema,
    count: z.int().min(1).max(5),
  }),
  modify: z
    .object({
      kind: z.literal("modify"),
      target: z.enum(MODIFY_TARGETS),
      /** Hazard kind/"all" for hazard.speed; pickup kind/"all" for pickup targets; enemy tier/"all" for enemy targets; absent otherwise. */
      subject: z.enum([...HAZARD_KINDS, ...PICKUP_KINDS, ...ENEMY_TIERS, "all"]).optional(),
      op: z.enum(["add", "multiply", "set"]),
      value: z.number(),
    })
    .superRefine((a, ctx) => {
      const hazardTarget = a.target === "hazard.speed";
      const pickupTarget = a.target === "pickup.spawnEverySec" || a.target === "pickup.max";
      const isHazard = (HAZARD_KINDS as readonly string[]).includes(a.subject ?? "");
      const isPickup = (PICKUP_KINDS as readonly string[]).includes(a.subject ?? "");
      const isTier = (ENEMY_TIERS as readonly string[]).includes(a.subject ?? "");
      if (ENEMY_MODIFY_TARGETS.includes(a.target) && !(isTier || a.subject === "all")) {
        ctx.addIssue({ code: "custom", path: ["subject"], message: `${a.target} needs subject: an enemy tier or "all"` });
      }
      if (ATTACK_MODIFY_TARGETS.includes(a.target) && a.subject !== undefined) {
        ctx.addIssue({ code: "custom", path: ["subject"], message: `${a.target} takes no subject` });
      }
      if (hazardTarget && !(isHazard || a.subject === "all")) {
        ctx.addIssue({ code: "custom", path: ["subject"], message: "hazard.speed needs subject: a hazard kind or \"all\"" });
      }
      if (pickupTarget && !(isPickup || a.subject === "all")) {
        ctx.addIssue({ code: "custom", path: ["subject"], message: `${a.target} needs subject: a pickup kind or "all"` });
      }
      if (a.target === "player.moveSpeed" && a.subject !== undefined) {
        ctx.addIssue({ code: "custom", path: ["subject"], message: "player.moveSpeed takes no subject" });
      }
      const range = a.op === "set" ? RUNTIME_LIMITS[a.target] : MODIFY_OP_RANGES[a.op];
      if (a.value < range.min || a.value > range.max) {
        ctx.addIssue({ code: "custom", path: ["value"], message: `value for ${a.op} ${a.target} must be ${range.min}–${range.max}` });
      }
      if (a.op === "add" && a.value === 0) ctx.addIssue({ code: "custom", path: ["value"], message: "add 0 changes nothing" });
      if (a.op === "multiply" && a.value === 1) ctx.addIssue({ code: "custom", path: ["value"], message: "multiply by 1 changes nothing" });
    }),
} satisfies Record<ActionKind, z.ZodType>;

/** Action kinds the schema implements — compared against the catalog in tests. */
export const SCHEMA_ACTION_KINDS = Object.keys(actionSchemas) as ActionKind[];

export const ActionSchema = z.discriminatedUnion("kind", [
  actionSchemas["floor.reshuffle"],
  actionSchemas["floor.collapse"],
  actionSchemas["floor.restore"],
  actionSchemas["arena.shrink"],
  actionSchemas["hazard.spawn"],
  actionSchemas["players.speed"],
  actionSchemas.modify,
  actionSchemas["enemy.spawn"],
]);

const triggerSchemas = {
  every: z.strictObject({ every: z.number().min(3).max(120) }),
  at: z.strictObject({ at: z.number().min(0).max(300) }),
  scoreReaches: z.strictObject({ scoreReaches: z.int().min(1).max(100) }),
  everyPoints: z.strictObject({ everyPoints: z.int().min(1).max(50) }),
  playersLeft: z.strictObject({ playersLeft: z.int().min(1).max(3) }),
  onLifeLost: z.strictObject({ onLifeLost: z.literal(true) }),
} satisfies Record<TriggerKind, z.ZodObject>;

/** Trigger kinds the schema implements — compared against the catalog in tests. */
export const SCHEMA_TRIGGER_KINDS = Object.keys(triggerSchemas) as TriggerKind[];

export const TriggerSchema = z.union([
  triggerSchemas.every,
  triggerSchemas.at,
  triggerSchemas.scoreReaches,
  triggerSchemas.everyPoints,
  triggerSchemas.playersLeft,
  triggerSchemas.onLifeLost,
]);

export type Trigger = z.infer<typeof TriggerSchema>;
export const triggerKind = (t: Trigger): TriggerKind => Object.keys(t)[0] as TriggerKind;

export const TimedEventSchema = z.object({
  trigger: TriggerSchema,
  warningSec: z.number().min(0).max(5),
  action: ActionSchema,
});

export const HazardDefSchema = z.object({
  kind: HazardKindSchema,
  speed: z.number().min(1).max(6),
  count: z.int().min(0).max(5),
});

const PickupCoreSchema = z.object({
  kind: PickupKindSchema,
  spawnEverySec: z.number().min(2).max(30),
  max: z.int().min(1).max(10),
});
export const PickupDefSchema = PickupCoreSchema.extend({
  /** Moving pickups glide slowly around the arena instead of staying where they appear (absent: they stay). */
  moving: z.boolean().optional(),
});

/** Weak ice: `tiles` weak floor tiles crack each time a player crosses one and break after `crossings`. */
export const WeakIceSchema = z.object({
  tiles: z.int().min(2).max(40),
  crossings: z.int().min(2).max(6),
});

const winSchemas = {
  last_alive: z.object({ type: z.literal("last_alive") }),
  survive: z.object({ type: z.literal("survive"), seconds: z.number().min(15).max(300) }),
  most_points: z.object({
    type: z.literal("most_points"),
    seconds: z.number().min(30).max(300),
    source: z.enum(["pickups", "time_alive", "defeats"]),
  }),
  /** Escape (11 Dec 2026): the arena becomes a maze; the first player on the exit tile wins within `seconds`. */
  reach_exit: z.object({ type: z.literal("reach_exit"), seconds: z.number().min(30).max(300) }),
} satisfies Record<WinKind, z.ZodObject>;

export const SCHEMA_WIN_KINDS = Object.keys(winSchemas) as WinKind[];

export const WinConditionSchema = z.discriminatedUnion("type", [
  winSchemas.last_alive,
  winSchemas.survive,
  winSchemas.most_points,
  winSchemas.reach_exit,
]);

const uniqueArray = <T extends z.ZodType>(item: T, max: number) =>
  z
    .array(item)
    .max(max)
    .refine((xs) => new Set(xs).size === xs.length, { message: "Duplicate entries" });

const ArenaCoreSchema = z.object({
  width: z.int().min(LIMITS.arenaMin).max(LIMITS.arenaMax),
  height: z.int().min(LIMITS.arenaMin).max(LIMITS.arenaMax),
  initialFloor: z.enum(INITIAL_FLOORS),
  theme: z.enum(THEMES),
});
const ArenaSchema = ArenaCoreSchema.extend({
  /** Absent: no weak ice. */
  weakIce: WeakIceSchema.optional(),
});

const PlayersCoreSchema = z.object({
  count: z.int().min(1).max(LIMITS.playersMax),
  controllers: z.array(z.enum(["human", "bot"])).min(1).max(LIMITS.playersMax),
  moveSpeed: z.number().min(2).max(8),
  lives: z.int().min(1).max(3),
  abilities: uniqueArray(AbilityKindSchema, ABILITY_KINDS.length),
  /** Optional player attack (absent/null in games without combat). */
  attack: AttackSchema.nullable().default(null),
});
const PlayersSchema = PlayersCoreSchema.extend({
  /** "skate": players accelerate and glide (ice skating). Absent or "direct": they move at once at full speed. */
  movement: z.enum(["direct", "skate"]).optional(),
});

function gameSpecSchema<A extends z.ZodType, P extends z.ZodType, K extends z.ZodType>(arena: A, players: P, pickup: K) {
  return z.object({
    specVersion: z.literal(SPEC_VERSION),
    seed: z.int().min(0).max(2_147_483_647),
    meta: z.object({
      title: z.string().trim().min(1).max(LIMITS.titleMax),
      description: z.string().trim().max(LIMITS.descriptionMax),
    }),
    arena,
    players,
    events: z.array(TimedEventSchema).max(LIMITS.eventsMax),
    hazards: z.array(HazardDefSchema).max(LIMITS.hazardsMax),
    pickups: z.array(pickup).max(LIMITS.pickupsMax),
    /** Enemy tiers in this game (empty in games without enemies). */
    enemies: z.array(EnemyDefSchema).max(LIMITS.enemiesMax).default([]),
    winCondition: WinConditionSchema,
    round: z.object({
      maxDurationSec: z.number().min(30).max(300),
      countdownSec: z.int().min(0).max(5),
    }),
  });
}

export const GameSpecSchema = gameSpecSchema(ArenaSchema, PlayersSchema, PickupDefSchema);

/**
 * The part of the GameSpec a model may write in a whole-game answer. Skating, weak ice and moving pickups
 * are made by code only (game plan and exact edits), so the structured-output schema stays as small as it
 * was (Gemini rejects larger schemas). The full schema above still validates every game.
 */
export const AiGameSpecSchema = gameSpecSchema(ArenaCoreSchema, PlayersCoreSchema, PickupCoreSchema);

/**
 * A whole-game answer from a model cannot contain the code-only fields (see AiGameSpecSchema). When it
 * rewrites a game, those fields are carried over from the current game, so a rewrite never silently drops
 * skating, weak ice or moving pickups.
 */
export function keepCodeOnlyFields(current: GameSpec, answer: unknown): unknown {
  if (!answer || typeof answer !== "object") return answer;
  const out = structuredClone(answer) as Record<string, unknown>;
  const arena = out.arena as Record<string, unknown> | undefined;
  if (arena && typeof arena === "object" && current.arena.weakIce && arena.weakIce === undefined) arena.weakIce = current.arena.weakIce;
  const players = out.players as Record<string, unknown> | undefined;
  if (players && typeof players === "object" && current.players.movement && players.movement === undefined) players.movement = current.players.movement;
  if (Array.isArray(out.pickups)) {
    for (const p of out.pickups as Record<string, unknown>[]) {
      if (p && typeof p === "object" && p.moving === undefined && current.pickups.some((c) => c.kind === p.kind && c.moving)) p.moving = true;
    }
  }
  return out;
}

export type GameSpec = z.infer<typeof GameSpecSchema>;
export type Action = z.infer<typeof ActionSchema>;
export type TimedEvent = z.infer<typeof TimedEventSchema>;
export type HazardDef = z.infer<typeof HazardDefSchema>;
export type PickupDef = z.infer<typeof PickupDefSchema>;
export type EnemyDef = z.infer<typeof EnemyDefSchema>;
export type AttackDef = z.infer<typeof AttackSchema>;
export type WinCondition = z.infer<typeof WinConditionSchema>;
export type Theme = (typeof THEMES)[number];

export type ParseResult =
  | { ok: true; spec: GameSpec }
  | { ok: false; issues: { path: string; message: string }[] };

/** Structural validation (pipeline stage S3). */
export function parseGameSpec(input: unknown): ParseResult {
  const result = GameSpecSchema.safeParse(input);
  if (result.success) return { ok: true, spec: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  };
}
