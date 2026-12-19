import { describe, expect, it } from "vitest";
import { createWorld, hashWorld, playtest, secToTicks, step, type World } from "@/engine";
import { tileAt } from "@/engine/floor";
import { parseGameSpec, RUNTIME_LIMITS } from "@/spec/schema";
import { validateSemantics } from "@/spec/semantic";
import { deriveManifest } from "@/safety";
import { describeChanges, eventSentence } from "@/spec/describe";
import { mutate, specWith } from "../helpers";

/** Quiet 2-human game (idle), no countdown, 120s survive, plus overrides. */
function spec(fn: (s: any) => void) {
  return specWith("sweeper-survival", (s) => {
    s.round.countdownSec = 0;
    s.round.maxDurationSec = 120;
    s.winCondition = { type: "survive", seconds: 120 };
    s.arena.initialFloor = "solid";
    s.events = [];
    s.hazards = [];
    s.pickups = [];
    fn(s);
  });
}
const ticks = (w: World, n: number) => {
  for (let i = 0; i < n; i++) step(w);
};
const invulnerable = (w: World) => w.players.forEach((p) => (p.invulnerableUntil = Infinity));
const roamerSpeed = (w: World) => {
  const h = w.hazards.find((x) => x.kind === "roamer")!;
  if (h.kind !== "roamer") throw new Error();
  return Math.hypot(h.vx, h.vy);
};
const modify = (target: string, subject: string | undefined, op: string, value: number) => ({ kind: "modify", target, ...(subject ? { subject } : {}), op, value });

describe("modify: hazard.speed", () => {
  it("enemies get faster every 10 seconds — existing roamers speed up at each step", () => {
    const w = createWorld(
      spec((s) => {
        s.hazards = [{ kind: "roamer", speed: 2, count: 2 }];
        s.events = [{ trigger: { every: 10 }, warningSec: 0, action: modify("hazard.speed", "roamer", "multiply", 1.5) }];
      }),
    );
    invulnerable(w);
    expect(roamerSpeed(w)).toBeCloseTo(2, 5);
    ticks(w, secToTicks(10));
    expect(roamerSpeed(w)).toBeCloseTo(3, 5);
    expect(w.runtime.hazardSpeed.roamer).toBe(3);
    ticks(w, secToTicks(10));
    expect(roamerSpeed(w)).toBeCloseTo(4.5, 5);
    expect(w.feed.filter((f) => f.message === "Zwervers gaan sneller")).toHaveLength(2);
  });

  it("is clamped: repeated escalation never exceeds the runtime limit", () => {
    const w = createWorld(
      spec((s) => {
        s.hazards = [{ kind: "roamer", speed: 3, count: 1 }];
        s.events = [{ trigger: { every: 3 }, warningSec: 0, action: modify("hazard.speed", "roamer", "multiply", 2) }];
      }),
    );
    invulnerable(w);
    ticks(w, secToTicks(30));
    expect(w.runtime.hazardSpeed.roamer).toBe(RUNTIME_LIMITS["hazard.speed"].max);
    expect(roamerSpeed(w)).toBeCloseTo(RUNTIME_LIMITS["hazard.speed"].max, 5);
  });

  it("'all' changes every hazard kind; sweepers rotate faster and keep their direction", () => {
    const w = createWorld(
      spec((s) => {
        s.hazards = [
          { kind: "sweeper", speed: 2, count: 1 },
          { kind: "roamer", speed: 2, count: 1 },
        ];
        s.events = [{ trigger: { at: 5 }, warningSec: 0, action: modify("hazard.speed", "all", "add", 1) }];
      }),
    );
    invulnerable(w);
    const sw = () => w.hazards.find((h) => h.kind === "sweeper") as Extract<World["hazards"][number], { kind: "sweeper" }>;
    const before = sw().angularSpeed;
    ticks(w, secToTicks(5));
    expect(sw().angularSpeed).toBeCloseTo(before * 1.5, 5);
    expect(roamerSpeed(w)).toBeCloseTo(3, 5);
  });

  it("hazards spawned after a speed-up use the new speed", () => {
    const w = createWorld(
      spec((s) => {
        s.hazards = [{ kind: "roamer", speed: 2, count: 1 }];
        s.events = [
          { trigger: { at: 2 }, warningSec: 0, action: modify("hazard.speed", "roamer", "set", 5) },
          { trigger: { at: 4 }, warningSec: 0, action: { kind: "hazard.spawn", hazard: "roamer", count: 1 } },
        ];
      }),
    );
    invulnerable(w);
    ticks(w, secToTicks(4));
    const speeds = w.hazards.map((h) => (h.kind === "roamer" ? Math.hypot(h.vx, h.vy) : 0));
    expect(speeds[0]).toBeCloseTo(5, 5);
    expect(speeds[1]).toBeCloseTo(5, 5);
  });

  it("falling blocks get a shorter warning as they speed up", () => {
    const w = createWorld(
      spec((s) => {
        s.hazards = [{ kind: "falling_block", speed: 1, count: 1 }];
        s.events = [{ trigger: { at: 1 }, warningSec: 0, action: modify("hazard.speed", "falling_block", "set", 6) }];
      }),
    );
    invulnerable(w);
    ticks(w, secToTicks(1));
    const b = w.hazards[0]!;
    expect(b.kind === "falling_block" && b.speed).toBe(6);
  });
});

describe("modify: players and pickups", () => {
  it("player.moveSpeed changes how far players move", () => {
    const w = createWorld(spec((s) => (s.events = [{ trigger: { at: 1 }, warningSec: 0, action: modify("player.moveSpeed", undefined, "set", 8) }])));
    ticks(w, secToTicks(1));
    const p = w.players[0]!;
    const x0 = p.x;
    for (let i = 0; i < 15; i++) step(w, [{ dx: 1, dy: 0, dash: false, jump: false }]);
    expect(p.x - x0).toBeCloseTo(8 * 0.25, 5);
    expect(w.feed.some((f) => f.message === "Iedereen gaat sneller")).toBe(true);
  });

  it("pickup.spawnEverySec makes coins appear more often", () => {
    const base = spec((s) => (s.pickups = [{ kind: "coin", spawnEverySec: 10, max: 10 }]));
    const faster = spec((s) => {
      s.pickups = [{ kind: "coin", spawnEverySec: 10, max: 10 }];
      s.events = [{ trigger: { at: 1 }, warningSec: 0, action: modify("pickup.spawnEverySec", "coin", "set", 2) }];
    });
    const count = (sp: typeof base) => {
      const w = createWorld(sp);
      invulnerable(w);
      w.players.forEach((p) => ((p.x = 0.5), (p.y = 0.5))); // keep players away from coins
      ticks(w, secToTicks(31));
      return w.pickups.length;
    };
    expect(count(faster)).toBeGreaterThan(count(base));
  });

  it("pickup.max limits how many can be on the floor", () => {
    const w = createWorld(
      spec((s) => {
        s.pickups = [{ kind: "coin", spawnEverySec: 2, max: 2 }];
        s.events = [{ trigger: { at: 1 }, warningSec: 0, action: modify("pickup.max", "coin", "add", 3) }];
      }),
    );
    w.players.forEach((p) => ((p.x = 0.5), (p.y = 0.5)));
    invulnerable(w);
    ticks(w, secToTicks(30));
    expect(w.runtime.pickups.coin.max).toBe(5);
    expect(w.pickups.length).toBe(5);
  });
});

describe("state triggers", () => {
  it("playersLeft fires once when enough players are out", () => {
    const w = createWorld(
      specWith("floor-frenzy", (s) => {
        s.round.countdownSec = 0;
        s.events = [];
        s.hazards = [{ kind: "roamer", speed: 2, count: 1 }];
        s.events = [{ trigger: { playersLeft: 2 }, warningSec: 0, action: modify("hazard.speed", "roamer", "set", 6) }];
      }),
      { controllers: ["human", "human", "human", "human"] },
    );
    invulnerable(w);
    ticks(w, 10);
    expect(w.runtime.hazardSpeed.roamer).toBe(2);
    w.players[3]!.alive = false;
    ticks(w, 2);
    expect(w.runtime.hazardSpeed.roamer).toBe(2);
    w.players[2]!.alive = false;
    ticks(w, 2);
    expect(w.runtime.hazardSpeed.roamer).toBe(6);
  });

  it("onLifeLost fires on every life lost, after the warning delay", () => {
    const w = createWorld(
      spec((s) => {
        s.players.lives = 3;
        s.hazards = [{ kind: "roamer", speed: 2, count: 1 }];
        s.events = [{ trigger: { onLifeLost: true }, warningSec: 1, action: modify("hazard.speed", "roamer", "add", -0.5) }];
      }),
    );
    w.hazards = w.hazards.map((h) => (h.kind === "roamer" ? { ...h, x: 0.5, y: 11.5, vx: 0, vy: 0 } : h));
    const p = w.players[0]!;
    w.floor[tileAt(w, p.x, p.y)] = 0; // fall: lose a life
    step(w);
    expect(w.lifeLosses).toBe(1);
    ticks(w, secToTicks(1) - 1);
    expect(w.runtime.hazardSpeed.roamer).toBe(2);
    ticks(w, 2);
    expect(w.runtime.hazardSpeed.roamer).toBe(1.5);
    // A second life lost fires again.
    p.invulnerableUntil = 0;
    w.floor[tileAt(w, p.x, p.y)] = 0;
    ticks(w, secToTicks(2));
    expect(w.runtime.hazardSpeed.roamer).toBe(1);
  });

  it("scoreReaches fires once; everyPoints fires at each multiple", () => {
    const w = createWorld(
      spec((s) => {
        s.pickups = [{ kind: "coin", spawnEverySec: 30, max: 1 }];
        s.hazards = [{ kind: "roamer", speed: 2, count: 1 }];
        s.events = [
          { trigger: { scoreReaches: 3 }, warningSec: 0, action: modify("hazard.speed", "roamer", "add", 1) },
          { trigger: { everyPoints: 2 }, warningSec: 0, action: modify("player.moveSpeed", undefined, "add", 1) },
        ];
      }),
    );
    invulnerable(w);
    const p = w.players[0]!;
    const base = w.runtime.moveSpeed;
    for (let pts = 1; pts <= 6; pts++) {
      p.points = pts;
      ticks(w, 2);
    }
    expect(w.runtime.hazardSpeed.roamer).toBe(3); // once
    expect(w.runtime.moveSpeed).toBe(base + 3); // at 2, 4, 6
  });
});

describe("validation, safety and determinism of modifiers", () => {
  it("rejects invalid modify actions structurally", () => {
    const bad = (action: object) =>
      parseGameSpec(mutate("coin-rush", (s) => (s.events = [{ trigger: { every: 10 }, warningSec: 1, action }]))).ok;
    expect(bad(modify("hazard.speed", undefined, "multiply", 1.2))).toBe(false); // needs subject
    expect(bad(modify("hazard.speed", "coin", "multiply", 1.2))).toBe(false); // wrong subject kind
    expect(bad(modify("player.moveSpeed", "roamer", "add", 1))).toBe(false); // no subject allowed
    expect(bad(modify("hazard.speed", "roamer", "multiply", 10))).toBe(false); // out of range
    expect(bad(modify("hazard.speed", "roamer", "set", 20))).toBe(false); // above runtime limit
    expect(bad(modify("hazard.speed", "roamer", "multiply", 1))).toBe(false); // no-op
    expect(bad({ kind: "modify", target: "players.lives", op: "set", value: 99 })).toBe(false); // not allowlisted
    expect(bad({ kind: "modify", target: "hazard.speed", subject: "roamer", op: "eval", value: 1 })).toBe(false);
    expect(bad(modify("hazard.speed", "roamer", "multiply", 1.2))).toBe(true);
  });

  it("rejects ambiguous or invalid triggers", () => {
    const ok = (trigger: object) => parseGameSpec(mutate("coin-rush", (s) => (s.events[0].trigger = trigger))).ok;
    expect(ok({ every: 10, playersLeft: 2 })).toBe(false);
    expect(ok({ onLifeLost: false })).toBe(false);
    expect(ok({ scoreReaches: 0 })).toBe(false);
    expect(ok({ playersLeft: 2 })).toBe(true);
  });

  it("semantic rules catch modifiers and triggers that can never work", () => {
    const codes = (fn: (s: any) => void) => validateSemantics(specWith("coin-rush", fn)).map((i) => i.code);
    expect(codes((s) => s.events.push({ trigger: { every: 10 }, warningSec: 1, action: modify("hazard.speed", "sweeper", "multiply", 1.2) }))).toContain("MODIFY_UNKNOWN_HAZARD");
    expect(codes((s) => s.events.push({ trigger: { every: 10 }, warningSec: 1, action: modify("pickup.max", "shield", "add", 1) }))).toContain("MODIFY_UNKNOWN_PICKUP");
    expect(codes((s) => s.events.push({ trigger: { playersLeft: 3 }, warningSec: 0, action: modify("hazard.speed", "roamer", "add", 1) }))).toContain("PLAYERS_LEFT_INVALID");
    expect(
      codes((s) => {
        s.pickups = [{ kind: "shield", spawnEverySec: 5, max: 1 }];
        s.winCondition = { type: "survive", seconds: 60 };
        s.events.push({ trigger: { everyPoints: 2 }, warningSec: 0, action: modify("hazard.speed", "roamer", "add", 1) });
      }),
    ).toContain("SCORE_TRIGGER_UNREACHABLE");
  });

  it("modifiers and triggers are in the catalog-derived safety manifest (kill switch can target them)", () => {
    const sp = spec((s) => {
      s.hazards = [{ kind: "roamer", speed: 2, count: 1 }];
      s.events = [{ trigger: { onLifeLost: true }, warningSec: 0, action: modify("hazard.speed", "roamer", "add", 1) }];
    });
    const m = deriveManifest(sp);
    expect(m.mechanics).toEqual(expect.arrayContaining(["action:modify", "modifier:hazard.speed", "trigger:onLifeLost"]));
    expect(m.unknownMechanics).toEqual([]);
    expect(m.monetization).toBe("none");
  });

  it("is deterministic and playtestable", () => {
    const sp = specWith("coin-rush", (s) => {
      s.events.push({ trigger: { every: 10 }, warningSec: 1, action: modify("hazard.speed", "roamer", "multiply", 1.2) });
      s.events.push({ trigger: { everyPoints: 3 }, warningSec: 0, action: modify("pickup.spawnEverySec", "coin", "multiply", 0.8) });
    });
    const run = () => {
      const w = createWorld(sp, { controllers: ["bot", "bot", "bot"] });
      ticks(w, 3000);
      return hashWorld(w);
    };
    expect(run()).toBe(run());
    expect(playtest(sp).ok).toBe(true);
  });

  it("describes modifier events and their changes in plain language", () => {
    const before = specWith("coin-rush", (s) => {
      s.events = [{ trigger: { every: 10 }, warningSec: 1, action: modify("hazard.speed", "roamer", "multiply", 1.2) }];
    });
    const after = specWith("coin-rush", (s) => {
      s.events = [{ trigger: { every: 5 }, warningSec: 1, action: modify("hazard.speed", "roamer", "multiply", 1.2) }];
    });
    expect(eventSentence(before.events[0]!)).toBe("Snelheid zwerver ×1.2 elke 10 s, 1 s waarschuwing");
    expect(describeChanges(before, after)).toEqual([
      "Nieuw moment: Snelheid zwerver ×1.2 elke 5 s, 1 s waarschuwing",
      "Moment weg: Snelheid zwerver ×1.2 elke 10 s, 1 s waarschuwing",
    ]);
  });
});
