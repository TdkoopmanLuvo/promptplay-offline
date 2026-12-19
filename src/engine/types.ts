import type { Action, GameSpec, HazardDef } from "@/spec/schema";
import type { EnemyBehavior, EnemyTier, HazardKind, PickupKind } from "@/mechanics/catalog";
import type { Rng } from "./rng";

export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;
export const PLAYER_RADIUS = 0.35;

export const VOID = 0;
export const SOLID = 1;

export const secToTicks = (s: number) => Math.round(s * TICK_HZ);

export interface InputFrame {
  dx: -1 | 0 | 1;
  dy: -1 | 0 | 1;
  dash: boolean;
  jump: boolean;
  /** Fire the attack (if the game has one). Humans fire in their facing direction. */
  fire?: boolean;
  /** Optional aim direction (bots); one of 8 directions. */
  aim?: { x: -1 | 0 | 1; y: -1 | 0 | 1 };
}

export const NO_INPUT: InputFrame = { dx: 0, dy: 0, dash: false, jump: false };

export interface BotState {
  path: number[]; // tile indices to walk through, next first
  goal: number | null;
  replanAt: number;
  /**
   * Playtest only: "beginner" models a child still learning the game —
   * standing still for the first 1.5 s of play, then decisions about 0.7 s
   * apart and no instant reaction to danger.
   * Real bots never use it.
   */
  skill?: "beginner";
}

export interface Player {
  id: number;
  controller: "human" | "bot";
  x: number;
  y: number;
  alive: boolean;
  lives: number;
  points: number;
  aliveTicks: number;
  airborneUntil: number;
  jumpReadyAt: number;
  dashUntil: number;
  dashReadyAt: number;
  boostUntil: number;
  shield: boolean;
  invulnerableUntil: number;
  eliminatedAt: number | null;
  bot: BotState | null;
  /** Last movement direction (8-way); projectiles fly this way. */
  facing: { x: -1 | 0 | 1; y: -1 | 0 | 1 };
  attackReadyAt: number;
  defeats: number;
  /** Velocity in tiles/s; only used by "skate" movement (players glide). */
  vx: number;
  vy: number;
  /** Tile under the player last tick (-1 before the first move); weak ice cracks when it changes. */
  lastTile: number;
}

export interface Enemy {
  id: number;
  tier: EnemyTier;
  behavior: EnemyBehavior;
  x: number;
  y: number;
  vx: number;
  vy: number;
  health: number;
  maxHealth: number;
  hitUntil: number;
}

export interface Projectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  owner: number;
  damage: number;
  expiresAt: number;
}

export type Hazard =
  | { kind: "sweeper"; angle: number; angularSpeed: number }
  | { kind: "falling_block"; speed: number; target: number; impactAt: number; nextAt: number }
  | { kind: "roamer"; x: number; y: number; vx: number; vy: number };

export interface Pickup {
  kind: PickupKind;
  tile: number;
  /** Centre position (tiles). Equals the tile centre unless the pickup moves. */
  x: number;
  y: number;
  /** Velocity in tiles/s; 0 for pickups that stay where they appear. */
  vx: number;
  vy: number;
}

export interface PendingEvent {
  eventIndex: number;
  effectTick: number;
  action: Action;
  removes: number[];
  adds: number[];
  newInset: number | null;
}

export type FeedKind = "warning" | "event" | "life_lost" | "shield" | "eliminated" | "pickup" | "ended" | "defeat" | "ice";

/** Engine-generated announcements for the UI. Messages are fixed strings, never user text. */
export interface FeedItem {
  tick: number;
  kind: FeedKind;
  message: string;
  playerId?: number;
}

export interface RoundResult {
  winners: number[];
  reason: "last_alive" | "survived" | "most_points" | "time_up" | "all_eliminated" | "reached_exit";
  endTick: number;
}

/** Runtime parameters that `modify` actions change. Initialised from the spec; always clamped. */
export interface RuntimeParams {
  hazardSpeed: Record<HazardKind, number>;
  moveSpeed: number;
  pickups: Record<PickupKind, { spawnEverySec: number; max: number }>;
  enemies: Record<EnemyTier, { speed: number; health: number }>;
  attack: { damage: number; cooldownSec: number; projectileSpeed: number; rangeTiles: number } | null;
}

/** Per-event state for state-based triggers. */
export interface TriggerState {
  done: boolean;
  /** Last observed value (score multiple or life-loss count) for repeating triggers. */
  last: number;
}

export interface World {
  spec: GameSpec;
  tick: number;
  phase: "countdown" | "playing" | "ended";
  playStartTick: number;
  width: number;
  height: number;
  floor: Uint8Array;
  warning: Uint8Array;
  inset: number;
  pending: PendingEvent[];
  nextEffect: number[];
  plannedFor: number[];
  players: Player[];
  hazards: Hazard[];
  pickups: Pickup[];
  nextPickupSpawn: number[];
  speedMultiplier: number;
  speedUntil: number;
  runtime: RuntimeParams;
  triggers: TriggerState[];
  /** Total lives lost (including eliminations) — read by `onLifeLost` triggers. */
  lifeLosses: number;
  rng: { events: Rng; spawn: Rng; bots: Rng; enemies: Rng; ice: Rng; items: Rng };
  /** 1 where the floor is weak ice (all 0 in games without weak ice). */
  weak: Uint8Array;
  /** How often each weak tile has been crossed. */
  cracks: Uint8Array;
  enemies: Enemy[];
  projectiles: Projectile[];
  nextEnemyId: number;
  result: RoundResult | null;
  feed: FeedItem[];
  /** reach_exit games: the exit tile; -1 in every other game. */
  exitTile: number;
}

export type { HazardDef, HazardKind };
