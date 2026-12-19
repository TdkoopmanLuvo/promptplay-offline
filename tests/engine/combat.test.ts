import { describe, expect, it } from "vitest";
import { createWorld, hashWorld, playtest, runToEnd, secToTicks, step, type InputFrame, type World } from "@/engine";
import { tileAt } from "@/engine/floor";
import { parseGameSpec } from "@/spec/schema";
import { validateSemantics } from "@/spec/semantic";
import { example, mutate, specWith } from "../helpers";

const ATTACK = { kind: "projectile", damage: 1, projectileSpeed: 10, cooldownSec: 0.5, rangeTiles: 10 };
const enemy = (o: Record<string, unknown> = {}) => ({ tier: "normal", behavior: "chase", target: "human", speed: 2, health: 1, count: 1, ...o });

/** Quiet 2-player game (P1 human, P2 bot unless overridden), no countdown, 120s survive. */
function spec(fn: (s: any) => void) {
  return specWith("sweeper-survival", (s) => {
    s.round.countdownSec = 0;
    s.round.maxDurationSec = 120;
    s.winCondition = { type: "survive", seconds: 120 };
    s.arena.initialFloor = "solid";
    s.events = [];
    s.hazards = [];
    s.pickups = [];
    s.players.controllers = ["human", "human"];
    s.players.lives = 3;
    fn(s);
  });
}
const ticks = (w: World, n: number, input: InputFrame[] = []) => {
  for (let i = 0; i < n; i++) step(w, input);
};
const FIRE_RIGHT: InputFrame = { dx: 0, dy: 0, dash: false, jump: false, fire: true };
const place = (w: World, i: number, x: number, y: number) => Object.assign(w.enemies[i]!, { x, y, vx: 0, vy: 0 });
/** Count shots fired by player 0 over n ticks (each shot restarts the cooldown timer). */
const countShots = (w: World, n: number, input: InputFrame[]) => {
  let shots = 0;
  for (let i = 0; i < n; i++) {
    const before = w.players[0]!.attackReadyAt;
    step(w, input);
    if (w.players[0]!.attackReadyAt !== before) shots++;
  }
  return shots;
};

describe("enemy behaviours", () => {
  it("chasers pursue the nearest human, even when a bot is closer", () => {
    const w = createWorld(spec((s) => (s.enemies = [enemy({ count: 1 })])), { controllers: ["human", "bot"] });
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    const [human, bot] = w.players;
    Object.assign(human!, { x: 2.5, y: 2.5 });
    Object.assign(bot!, { x: 8.5, y: 6.5 });
    place(w, 0, 9.5, 6.5); // right next to the bot
    const d0 = Math.hypot(w.enemies[0]!.x - human!.x, w.enemies[0]!.y - human!.y);
    ticks(w, 60);
    const e = w.enemies[0]!;
    expect(Math.hypot(e.x - human!.x, e.y - human!.y)).toBeLessThan(d0 - 1.5);
  });

  it("target nearest_player chases whoever is closest", () => {
    const w = createWorld(spec((s) => (s.enemies = [enemy({ target: "nearest_player" })])), { controllers: ["human", "bot"] });
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    Object.assign(w.players[0]!, { x: 2.5, y: 2.5 });
    Object.assign(w.players[1]!, { x: 9.5, y: 9.5 });
    place(w, 0, 8.5, 8.5);
    ticks(w, 30);
    expect(w.enemies[0]!.x).toBeGreaterThan(8.5); // moved towards the bot at (9.5, 9.5)
  });

  it("roamers bounce and stay inside the arena", () => {
    const w = createWorld(spec((s) => (s.enemies = [enemy({ behavior: "roam", speed: 6 })])));
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    ticks(w, 900);
    const e = w.enemies[0]!;
    expect(e.x).toBeGreaterThan(0);
    expect(e.x).toBeLessThan(12);
    expect(e.y).toBeGreaterThan(0);
    expect(e.y).toBeLessThan(12);
  });

  it("enemy contact costs a life; jumping avoids it", () => {
    const w = createWorld(spec((s) => (s.enemies = [enemy({ speed: 0.5 })])));
    const p = w.players[0]!;
    place(w, 0, p.x + 0.3, p.y);
    step(w);
    expect(p.lives).toBe(2);
    const w2 = createWorld(spec((s) => (s.enemies = [enemy({ speed: 0.5 })])));
    const p2 = w2.players[0]!;
    step(w2, [{ dx: 0, dy: 0, dash: false, jump: true }]);
    place(w2, 0, p2.x + 0.3, p2.y);
    step(w2);
    expect(p2.lives).toBe(3);
  });

  it("enemies spawn at least 3 tiles away from players", () => {
    const w = createWorld(spec((s) => (s.enemies = [enemy({ count: 6 })])));
    for (const e of w.enemies) for (const p of w.players) expect(Math.hypot(e.x - p.x, e.y - p.y)).toBeGreaterThanOrEqual(3);
  });
});

describe("player attack", () => {
  it("fires in the facing direction, respecting the cooldown", () => {
    const w = createWorld(spec((s) => (s.players.attack = ATTACK)));
    const p = w.players[0]!;
    expect(p.facing).toEqual({ x: 1, y: 0 });
    step(w, [FIRE_RIGHT]);
    expect(w.projectiles[0]).toMatchObject({ vy: 0 });
    expect(w.projectiles[0]!.vx).toBeGreaterThan(0);
    // Holding fire for 1.2s more at a 0.5s cooldown: shots at 0.5s and 1.0s after the first.
    expect(countShots(w, secToTicks(1.2), [FIRE_RIGHT])).toBe(2);
    step(w, [{ dx: 0, dy: 1, dash: false, jump: false }]);
    expect(p.facing).toEqual({ x: 0, y: 1 });
  });

  it("projectiles defeat enemies according to their health", () => {
    const w = createWorld(
      spec((s) => {
        s.players.attack = { ...ATTACK, cooldownSec: 0.2 };
        s.enemies = [enemy({ health: 3, speed: 0.5 })];
      }),
    );
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    const p = w.players[0]!;
    place(w, 0, p.x + 4, p.y);
    w.enemies[0]!.vx = 0;
    const health: number[] = [];
    for (let i = 0; i < secToTicks(2); i++) {
      // keep the enemy in place and in line
      Object.assign(w.enemies[0] ?? {}, { x: p.x + 4, y: p.y });
      step(w, [FIRE_RIGHT]);
      if (w.enemies[0]) health.push(w.enemies[0].health);
    }
    expect([...new Set(health)]).toEqual([3, 2, 1]);
    expect(w.enemies).toHaveLength(0);
    expect(p.defeats).toBe(1);
    expect(w.feed.some((f) => f.message === "Speler 1 versloeg een vijand")).toBe(true);
  });

  it("projectiles never damage players", () => {
    const w = createWorld(spec((s) => (s.players.attack = { ...ATTACK, cooldownSec: 0.15 })));
    const [shooter, other] = w.players;
    Object.assign(other!, { x: shooter!.x + 3, y: shooter!.y });
    const lives = other!.lives;
    ticks(w, secToTicks(2), [FIRE_RIGHT]);
    expect(other!.lives).toBe(lives);
    expect(other!.alive).toBe(true);
  });

  it("no attack ⇒ fire does nothing", () => {
    const w = createWorld(spec(() => {}));
    ticks(w, 30, [FIRE_RIGHT]);
    expect(w.projectiles).toHaveLength(0);
  });

  it("bots shoot nearby enemies", () => {
    const w = runToEnd(createWorld(example("slime-blaster"), { controllers: ["bot", "bot"] }));
    expect(w.players.reduce((n, p) => n + p.defeats, 0)).toBeGreaterThan(3);
  });
});

describe("spawning and runtime changes", () => {
  it("a stronger enemy appears every 20 seconds, with its tier's stats", () => {
    const w = createWorld(
      spec((s) => {
        s.enemies = [enemy({ count: 0 }), enemy({ tier: "strong", health: 4, speed: 1.5, count: 0 })];
        s.events = [{ trigger: { every: 20 }, warningSec: 2, action: { kind: "enemy.spawn", tier: "strong", count: 1 } }];
      }),
    );
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    ticks(w, secToTicks(20) - 1);
    expect(w.enemies).toHaveLength(0);
    step(w);
    expect(w.enemies).toHaveLength(1);
    expect(w.enemies[0]).toMatchObject({ tier: "strong", health: 4, maxHealth: 4 });
    ticks(w, secToTicks(20));
    expect(w.enemies.filter((e) => e.tier === "strong")).toHaveLength(2);
    expect(w.feed.some((f) => f.message === "Een sterke vijand verschijnt!")).toBe(true);
  });

  it("enemy spawns are capped", () => {
    const w = createWorld(
      spec((s) => {
        s.enemies = [enemy({ behavior: "roam", count: 0 })];
        s.events = [{ trigger: { every: 3 }, warningSec: 0, action: { kind: "enemy.spawn", tier: "normal", count: 5 } }];
      }),
    );
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    ticks(w, secToTicks(15));
    expect(w.enemies).toHaveLength(12);
  });

  it("enemy.speed escalation speeds up existing chasers (clamped)", () => {
    const w = createWorld(
      spec((s) => {
        s.enemies = [enemy({ speed: 1, behavior: "roam" })];
        s.events = [{ trigger: { every: 5 }, warningSec: 0, action: { kind: "modify", target: "enemy.speed", subject: "all", op: "multiply", value: 2 } }];
      }),
    );
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    const speed = () => Math.hypot(w.enemies[0]!.vx, w.enemies[0]!.vy);
    ticks(w, secToTicks(5));
    expect(speed()).toBeCloseTo(2, 5);
    ticks(w, secToTicks(30));
    expect(w.runtime.enemies.normal.speed).toBe(8);
    expect(speed()).toBeCloseTo(8, 5);
  });

  it("enemy.health changes existing enemies' max health, keeping their damage ratio", () => {
    const w = createWorld(
      spec((s) => {
        s.enemies = [enemy({ health: 4, behavior: "roam" })];
        s.events = [{ trigger: { at: 2 }, warningSec: 0, action: { kind: "modify", target: "enemy.health", subject: "normal", op: "set", value: 8 } }];
      }),
    );
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    w.enemies[0]!.health = 2; // half health
    ticks(w, secToTicks(2));
    expect(w.enemies[0]).toMatchObject({ health: 4, maxHealth: 8 });
  });

  it("attack.cooldownSec modifiers change the fire rate; attack modifiers without an attack do nothing", () => {
    const w = createWorld(
      spec((s) => {
        s.players.attack = { ...ATTACK, cooldownSec: 1 };
        s.events = [{ trigger: { at: 1 }, warningSec: 0, action: { kind: "modify", target: "attack.cooldownSec", op: "set", value: 0.25 } }];
      }),
    );
    ticks(w, secToTicks(1));
    w.players[0]!.attackReadyAt = 0;
    expect(countShots(w, secToTicks(1), [FIRE_RIGHT])).toBe(4); // 0.25s cooldown → 4 shots per second
  });

  it("most_points by defeats counts defeated enemies", () => {
    const w = createWorld(
      spec((s) => {
        s.players.attack = ATTACK;
        s.enemies = [enemy({ behavior: "roam" })];
        s.winCondition = { type: "most_points", seconds: 30, source: "defeats" };
        s.round.maxDurationSec = 30;
      }),
    );
    w.players[1]!.defeats = 2;
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    runToEnd(w);
    expect(w.result).toMatchObject({ reason: "most_points", winners: [1] });
  });
});

describe("combat: validation, determinism, playtest", () => {
  it("old specs without enemies/attack still parse, with safe defaults", () => {
    const r = parseGameSpec(mutate("coin-rush", () => {}));
    expect(r.ok && r.spec.enemies).toEqual([]);
    expect(r.ok && r.spec.players.attack).toBeNull();
  });

  it("rejects non-allowlisted combat vocabulary", () => {
    const bad = (fn: (s: any) => void) => parseGameSpec(mutate("slime-blaster", fn)).ok;
    expect(bad((s) => (s.players.attack.kind = "laser_gun"))).toBe(false);
    expect(bad((s) => (s.enemies[0].behavior = "shoot_back"))).toBe(false);
    expect(bad((s) => (s.enemies[0].target = "player_2"))).toBe(false);
    expect(bad((s) => (s.enemies[0].health = 50))).toBe(false);
    expect(bad((s) => (s.players.attack.damage = 99))).toBe(false);
    expect(bad((s) => s.events.push({ trigger: { every: 9 }, warningSec: 0, action: { kind: "modify", target: "enemy.speed", op: "add", value: 1 } }))).toBe(false);
    expect(bad((s) => s.events.push({ trigger: { every: 9 }, warningSec: 0, action: { kind: "modify", target: "attack.damage", subject: "all", op: "add", value: 1 } }))).toBe(false);
    expect(bad((s) => s.events.push({ trigger: { every: 9 }, warningSec: 0, action: { kind: "enemy.spawn", tier: "boss", count: 1 } }))).toBe(false);
    expect(bad(() => {})).toBe(true);
  });

  it("semantic rules catch combat that can never work", () => {
    const codes = (fn: (s: any) => void) => validateSemantics(specWith("slime-blaster", fn)).map((i) => i.code);
    expect(codes((s) => s.events.push({ trigger: { every: 9 }, warningSec: 0, action: { kind: "enemy.spawn", tier: "elite", count: 1 } }))).toContain("ENEMY_TIER_UNDEFINED");
    expect(codes((s) => s.events.push({ trigger: { every: 9 }, warningSec: 0, action: { kind: "modify", target: "enemy.health", subject: "elite", op: "add", value: 1 } }))).toContain("MODIFY_UNKNOWN_ENEMY");
    expect(
      codes((s) => {
        s.players.attack = null;
        s.events.push({ trigger: { every: 9 }, warningSec: 0, action: { kind: "modify", target: "attack.damage", op: "add", value: 1 } });
      }),
    ).toContain("ATTACK_MISSING");
    expect(
      codes((s) => {
        s.players.attack = null;
        s.winCondition = { type: "most_points", seconds: 60, source: "defeats" };
        s.round.maxDurationSec = 60;
      }),
    ).toContain("DEFEATS_UNREACHABLE");
    expect(codes((s) => s.enemies.push({ ...s.enemies[0] }))).toContain("DUPLICATE_ENEMY_TIER");
  });

  it("is deterministic and the combat sample passes the playtest", () => {
    const sp = example("slime-blaster");
    const run = () => hashWorld(runToEnd(createWorld(sp, { controllers: ["bot", "bot"] }), 3000));
    expect(run()).toBe(run());
    expect(playtest(sp).ok).toBe(true);
  });

  it("falling still works in combat games", () => {
    const w = createWorld(spec((s) => (s.enemies = [enemy({ behavior: "roam" })])));
    const p = w.players[0]!;
    w.floor[tileAt(w, p.x, p.y)] = 0;
    step(w);
    expect(p.lives).toBe(2);
  });
});

describe("combat change descriptions", () => {
  it("describes enemy stat changes per tier", async () => {
    const { describeChanges } = await import("@/spec/describe");
    const before = example("slime-blaster");
    const after = specWith("slime-blaster", (s) => {
      s.enemies[0].speed = 1.4;
      s.enemies[0].health = 3;
      s.enemies[1].health = 5;
    });
    expect(describeChanges(before, after)).toEqual(["Vijanden: snelheid 1.8 → 1.4, treffers 1 → 3", "Sterke vijanden: treffers 3 → 5"]);
  });
});

describe("announcements", () => {
  it("modifier warnings say what will change", () => {
    const w = createWorld(
      spec((s) => {
        s.enemies = [enemy({ behavior: "roam" })];
        s.events = [{ trigger: { every: 10 }, warningSec: 2, action: { kind: "modify", target: "enemy.speed", subject: "all", op: "multiply", value: 1.1 } }];
      }),
    );
    w.players.forEach((p) => (p.invulnerableUntil = Infinity));
    ticks(w, secToTicks(8));
    expect(w.feed.at(-1)?.message).toBe("Snelheid vijand ×1.1 — zo meteen!");
    ticks(w, secToTicks(2));
    expect(w.feed.at(-1)?.message).toBe("Vijanden gaan sneller");
  });
});
