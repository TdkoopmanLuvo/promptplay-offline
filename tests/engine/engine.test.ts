import { describe, expect, it } from "vitest";
import { createWorld, hashWorld, runToEnd, secToTicks, step, SOLID, VOID, type InputFrame, type World } from "@/engine";
import { idx, insetTiles, tileAt } from "@/engine/floor";
import { example, specWith } from "../helpers";

const RIGHT: InputFrame = { dx: 1, dy: 0, dash: false, jump: false };
const JUMP: InputFrame = { dx: 0, dy: 0, dash: false, jump: true };

/** Two idle humans, no hazards/events/pickups, no countdown, survive 60s. */
function quietSpec(fn: (s: any) => void = () => {}) {
  return specWith("sweeper-survival", (s) => {
    s.round.countdownSec = 0;
    s.round.maxDurationSec = 60;
    s.winCondition = { type: "survive", seconds: 60 };
    s.arena.initialFloor = "solid";
    s.events = [];
    s.hazards = [];
    s.pickups = [];
    fn(s);
  });
}

function ticks(w: World, n: number, input: InputFrame[] = []) {
  for (let i = 0; i < n; i++) step(w, input);
}

function solidCount(w: World) {
  return insetTiles(w).filter((i) => w.floor[i] === SOLID).length;
}

describe("determinism", () => {
  it("same spec + seed gives identical state", () => {
    const spec = example("floor-frenzy");
    const bots = ["bot", "bot", "bot", "bot"] as const;
    const a = createWorld(spec, { controllers: [...bots] });
    const b = createWorld(spec, { controllers: [...bots] });
    for (let i = 0; i < 3000; i++) {
      step(a);
      step(b);
      if (i % 500 === 0) expect(hashWorld(a)).toBe(hashWorld(b));
    }
    expect(hashWorld(a)).toBe(hashWorld(b));
  });

  it("a different seed gives a different game", () => {
    const spec = example("floor-frenzy");
    const a = runToEnd(createWorld(spec, { seed: 1 }), 2000);
    const b = runToEnd(createWorld(spec, { seed: 2 }), 2000);
    expect(hashWorld(a)).not.toBe(hashWorld(b));
  });

  it("the floor sequence does not depend on bot behaviour (separate RNG streams)", () => {
    const spec = example("floor-frenzy");
    const a = createWorld(spec, { controllers: ["human", "human", "human", "human"] });
    const b = createWorld(spec, { controllers: ["bot", "bot", "bot", "bot"] });
    const t = a.playStartTick + secToTicks(20);
    ticks(a, t);
    ticks(b, t);
    expect(Array.from(a.floor)).toEqual(Array.from(b.floor));
  });
});

describe("countdown and movement", () => {
  it("ignores input during the countdown", () => {
    const w = createWorld(quietSpec((s) => (s.round.countdownSec = 3)));
    const x0 = w.players[0]!.x;
    ticks(w, secToTicks(3) - 1, [RIGHT]);
    expect(w.phase).toBe("countdown");
    expect(w.players[0]!.x).toBe(x0);
    step(w, [RIGHT]);
    expect(w.phase).toBe("playing");
    expect(w.players[0]!.x).toBeGreaterThan(x0);
  });

  it("moves at moveSpeed tiles per second", () => {
    const w = createWorld(quietSpec((s) => (s.players.moveSpeed = 4)));
    const x0 = w.players[0]!.x;
    ticks(w, 30, [RIGHT]);
    expect(w.players[0]!.x - x0).toBeCloseTo(2, 5);
  });

  it("dash multiplies speed briefly", () => {
    const w = createWorld(quietSpec((s) => (s.players.moveSpeed = 4)));
    const x0 = w.players[0]!.x;
    ticks(w, 6, [{ ...RIGHT, dash: true }]);
    expect(w.players[0]!.x - x0).toBeCloseTo(4 * 2.5 * (6 / 60), 5);
  });
});

describe("falling, lives and shields", () => {
  it("falling costs a life and respawns on safe ground", () => {
    const w = createWorld(quietSpec((s) => (s.players.lives = 2)));
    const p = w.players[0]!;
    w.floor[tileAt(w, p.x, p.y)] = VOID;
    step(w);
    expect(p.lives).toBe(1);
    expect(p.alive).toBe(true);
    expect(w.floor[tileAt(w, p.x, p.y)]).toBe(SOLID);
  });

  it("the last life eliminates the player", () => {
    const w = createWorld(quietSpec((s) => (s.players.lives = 1)));
    const p = w.players[0]!;
    w.floor[tileAt(w, p.x, p.y)] = VOID;
    step(w);
    expect(p.alive).toBe(false);
    expect(p.eliminatedAt).toBe(w.tick);
  });

  it("airborne players do not fall", () => {
    const w = createWorld(quietSpec((s) => (s.players.lives = 1)));
    const p = w.players[0]!;
    step(w, [JUMP]);
    w.floor[tileAt(w, p.x, p.y)] = VOID;
    ticks(w, 10);
    expect(p.alive).toBe(true);
  });

  it("jump is unavailable without the ability", () => {
    const w = createWorld(quietSpec((s) => (s.players.abilities = [])));
    step(w, [JUMP]);
    expect(w.players[0]!.airborneUntil).toBe(0);
  });

  it("a shield absorbs a fall", () => {
    const w = createWorld(quietSpec((s) => (s.players.lives = 1)));
    const p = w.players[0]!;
    p.shield = true;
    w.floor[tileAt(w, p.x, p.y)] = VOID;
    step(w);
    expect(p.alive).toBe(true);
    expect(p.shield).toBe(false);
  });
});

describe("timed events", () => {
  it("reshuffle warns at T-warning and applies at T with the requested safe fraction", () => {
    const spec = example("floor-frenzy");
    const w = createWorld(spec, { controllers: ["human", "human", "human", "human"] });
    const effect = w.playStartTick + secToTicks(20);
    ticks(w, effect - secToTicks(3) - 1);
    expect(w.pending).toHaveLength(0);
    step(w);
    expect(w.pending).toHaveLength(1);
    expect(w.warning.some((x) => x === 1)).toBe(true);
    expect(w.feed.at(-1)?.kind).toBe("warning");
    ticks(w, effect - w.tick);
    expect(w.pending).toHaveLength(0);
    expect(w.warning.every((x) => x === 0)).toBe(true);
    expect(solidCount(w) / (14 * 14)).toBeCloseTo(0.4, 2);
  });

  it("repeats every interval", () => {
    const w = createWorld(example("floor-frenzy"), { controllers: ["human", "human", "human", "human"] });
    for (const p of w.players) p.invulnerableUntil = Infinity;
    ticks(w, w.playStartTick + secToTicks(40));
    expect(w.feed.filter((f) => f.kind === "event")).toHaveLength(2);
  });

  it("collapse outside_in removes the outermost tiles first", () => {
    const w = createWorld(
      quietSpec((s) => {
        s.events = [{ trigger: { at: 1 }, warningSec: 0, action: { kind: "floor.collapse", pattern: "outside_in", fraction: 0.3 } }];
      }),
    );
    ticks(w, secToTicks(1));
    const removed = insetTiles(w).filter((i) => w.floor[i] === VOID);
    expect(removed.length).toBe(Math.round(0.3 * 144));
    expect(w.floor[idx(w, 0, 0)]).toBe(VOID);
    expect(w.floor[idx(w, 6, 6)]).toBe(SOLID);
  });

  it("arena.shrink removes the outer ring permanently", () => {
    const w = createWorld(
      quietSpec((s) => {
        s.events = [{ trigger: { at: 1 }, warningSec: 0, action: { kind: "arena.shrink", tiles: 1 } }];
      }),
    );
    ticks(w, secToTicks(1));
    expect(w.inset).toBe(1);
    expect(w.floor[idx(w, 0, 5)]).toBe(VOID);
    // Players standing on the old edge fell and were relocated inside.
    for (const p of w.players) expect(p.x).toBeGreaterThan(1);
  });

  it("players.speed changes and then restores speed", () => {
    const w = createWorld(
      quietSpec((s) => {
        s.events = [{ trigger: { at: 1 }, warningSec: 0, action: { kind: "players.speed", multiplier: 2, durationSec: 2 } }];
      }),
    );
    ticks(w, secToTicks(1));
    expect(w.speedMultiplier).toBe(2);
    ticks(w, secToTicks(2));
    expect(w.speedMultiplier).toBe(1);
  });

  it("hazard.spawn adds hazards up to the global cap", () => {
    const w = createWorld(
      quietSpec((s) => {
        s.events = [{ trigger: { every: 3 }, warningSec: 0, action: { kind: "hazard.spawn", hazard: "roamer", count: 5 } }];
      }),
    );
    for (const p of w.players) p.invulnerableUntil = Infinity;
    ticks(w, secToTicks(9));
    expect(w.hazards).toHaveLength(12);
  });
});

describe("hazards", () => {
  it("the sweeper hits grounded players and misses airborne ones", () => {
    const w = createWorld(quietSpec((s) => (s.hazards = [{ kind: "sweeper", speed: 1, count: 1 }])));
    const h = w.hazards[0]!;
    if (h.kind !== "sweeper") throw new Error();
    h.angle = 0;
    h.angularSpeed = 0;
    const [a, b] = w.players;
    a!.x = 3;
    a!.y = 6; // on the horizontal beam through the centre (6, 6)
    b!.x = 9;
    b!.y = 6;
    b!.airborneUntil = 100;
    step(w);
    expect(a!.lives).toBe(1);
    expect(b!.lives).toBe(2);
  });

  it("a falling block hits the player on its target tile at impact", () => {
    const w = createWorld(quietSpec((s) => (s.hazards = [{ kind: "falling_block", speed: 2, count: 1 }])));
    const h = w.hazards[0]!;
    if (h.kind !== "falling_block") throw new Error();
    const p = w.players[0]!;
    h.target = tileAt(w, p.x, p.y);
    h.impactAt = 1;
    step(w);
    expect(p.lives).toBe(1);
    expect(h.target).toBe(-1);
  });

  it("falling blocks never target anyone during the start grace period", () => {
    const w = createWorld(
      quietSpec((s) => {
        s.round.countdownSec = 3;
        s.hazards = [{ kind: "falling_block", speed: 6, count: 5 }];
      }),
    );
    ticks(w, w.playStartTick + secToTicks(2) - 1);
    for (const h of w.hazards) if (h.kind === "falling_block") expect(h.target).toBe(-1);
    ticks(w, secToTicks(1.5));
    expect(w.hazards.some((h) => h.kind === "falling_block" && h.target >= 0)).toBe(true);
  });

  it("a roamer bounces inside the arena and hits on contact", () => {
    const w = createWorld(quietSpec((s) => (s.hazards = [{ kind: "roamer", speed: 6, count: 1 }])));
    for (const p of w.players) p.invulnerableUntil = Infinity;
    ticks(w, 600);
    const h = w.hazards[0]!;
    if (h.kind !== "roamer") throw new Error();
    expect(h.x).toBeGreaterThan(0);
    expect(h.x).toBeLessThan(12);
    const p = w.players[0]!;
    p.invulnerableUntil = 0;
    h.vx = 0;
    h.vy = 0;
    p.x = h.x + 0.3;
    p.y = h.y;
    step(w);
    expect(p.lives).toBe(1);
  });
});

describe("pickups", () => {
  it("spawns on schedule up to max and is collected on contact", () => {
    const w = createWorld(quietSpec((s) => (s.pickups = [{ kind: "coin", spawnEverySec: 2, max: 2 }])));
    ticks(w, secToTicks(10));
    expect(w.pickups).toHaveLength(2);
    const p = w.players[0]!;
    const t = w.pickups[0]!.tile;
    p.x = (t % w.width) + 0.5;
    p.y = Math.floor(t / w.width) + 0.5;
    step(w);
    expect(p.points).toBe(1);
    expect(w.pickups).toHaveLength(1);
  });
});

describe("win conditions", () => {
  it("last_alive: the last remaining player wins", () => {
    const w = createWorld(example("floor-frenzy"), { controllers: ["human", "human", "human", "human"] });
    ticks(w, w.playStartTick);
    for (const p of w.players.slice(1)) {
      p.alive = false;
      p.eliminatedAt = w.tick;
    }
    step(w);
    expect(w.phase).toBe("ended");
    expect(w.result).toMatchObject({ winners: [0], reason: "last_alive" });
  });

  it("last_alive: simultaneous final elimination is shared", () => {
    const w = createWorld(example("floor-frenzy"), { controllers: ["human", "human", "human", "human"] });
    ticks(w, w.playStartTick);
    w.players[0]!.alive = false;
    w.players[0]!.eliminatedAt = w.tick;
    for (const p of w.players.slice(1)) {
      p.lives = 1;
      w.floor[tileAt(w, p.x, p.y)] = VOID;
    }
    step(w);
    expect(w.result).toMatchObject({ winners: [1, 2, 3], reason: "all_eliminated" });
  });

  it("survive: everyone alive at the timer wins", () => {
    const w = runToEnd(createWorld(quietSpec()));
    expect(w.result).toMatchObject({ winners: [0, 1], reason: "survived" });
    expect(w.tick).toBe(secToTicks(60));
  });

  it("most_points: highest score wins", () => {
    const w = createWorld(example("coin-rush"), { controllers: ["human", "human", "human"] });
    w.players[2]!.points = 5;
    for (const p of w.players) p.invulnerableUntil = Infinity;
    runToEnd(w);
    expect(w.result?.reason).toBe("most_points");
    expect(w.result?.winners).toEqual([2]);
  });
});
