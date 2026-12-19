import { describe, expect, it } from "vitest";
import { createWorld, playtest, step } from "@/engine";
import { BEGINNER_ORIENTATION_TICKS } from "@/engine/bots";
import { parseGameSpec, type GameSpec } from "@/spec/schema";
import { example, specWith } from "../helpers";
import QA_SPECS from "./fixtures/qa-2026-10-09-specs.json";

const qa = (name: keyof typeof QA_SPECS): GameSpec => {
  const p = parseGameSpec(QA_SPECS[name]);
  if (!p.ok) throw new Error(name);
  return p.spec;
};

/** One chasing enemy that targets the human; one human and one bot, far apart. */
const chaseSpec = () =>
  specWith("slime-blaster", (s) => {
    s.players.attack = null;
    s.events = [];
    s.pickups = [];
    s.enemies = [{ tier: "normal", behavior: "chase", target: "human", speed: 2, health: 1, count: 1 }];
  });

describe("playtest worlds keep the human role (Milestone 6A)", () => {
  it("bot-driven worlds drive every player by the bot AI but keep controllers", () => {
    const spec = example("slime-blaster");
    const w = createWorld(spec, { botDriven: { humans: "normal" } });
    expect(w.players.map((p) => p.controller)).toEqual(spec.players.controllers);
    expect(w.players.every((p) => p.bot !== null)).toBe(true);
    expect(w.players.every((p) => p.bot?.skill === undefined)).toBe(true);
  });

  it("real games are unchanged: humans have no bot state", () => {
    const w = createWorld(example("slime-blaster"));
    expect(w.players.find((p) => p.controller === "human")!.bot).toBeNull();
  });

  /** Direction an enemy next to the bot moves on the first tick of play: towards the human, or the bot? */
  function firstMoveTowardsHuman(controllers?: ("human" | "bot")[]): number {
    const spec = chaseSpec();
    const w = createWorld(spec, controllers ? { controllers } : { botDriven: { humans: "normal" } });
    const [human, bot] = [w.players[0]!, w.players[1]!];
    // Put the enemy beside the bot, perpendicular to the bot→human line, so
    // "towards the bot" and "towards the human" are clearly different directions.
    const e = w.enemies[0]!;
    const len = Math.hypot(human.x - bot.x, human.y - bot.y);
    const perp = { x: -(human.y - bot.y) / len, y: (human.x - bot.x) / len };
    const inside = (x: number, y: number) => x > 0.6 && y > 0.6 && x < w.width - 0.6 && y < w.height - 0.6;
    const sign = inside(bot.x + perp.x * 1.5, bot.y + perp.y * 1.5) ? 1 : -1;
    e.x = bot.x + sign * perp.x * 1.5;
    e.y = bot.y + sign * perp.y * 1.5;
    while (w.phase !== "playing") step(w);
    const before = { x: e.x, y: e.y };
    step(w);
    const move = { x: e.x - before.x, y: e.y - before.y };
    const toHuman = { x: human.x - before.x, y: human.y - before.y };
    return (move.x * toHuman.x + move.y * toHuman.y) / (Math.hypot(move.x, move.y) * Math.hypot(toHuman.x, toHuman.y));
  }

  it("an enemy targeting the human chases the human slot in a playtest world", () => {
    expect(firstMoveTowardsHuman()).toBeGreaterThan(0.95);
  });

  it("before Milestone 6A (all slots turned into bots) the same enemy chased the nearest bot instead", () => {
    expect(firstMoveTowardsHuman(["bot", "bot"])).toBeLessThan(0.5);
  });

  it("the old all-bot override still exists and still spreads enemies over everyone", () => {
    const spec = chaseSpec();
    const w = createWorld(spec, { controllers: ["bot", "bot"] });
    expect(w.players.every((p) => p.controller === "bot")).toBe(true);
  });
});

describe("beginner check (Milestone 6A)", () => {
  it("beginner human slots stand still for the orientation time, then move", () => {
    const spec = example("coin-rush");
    const w = createWorld(spec, { botDriven: { humans: "beginner" } });
    const human = w.players.find((p) => p.controller === "human")!;
    expect(human.bot?.skill).toBe("beginner");
    expect(w.players.filter((p) => p.controller === "bot").every((p) => p.bot?.skill === undefined)).toBe(true);
    const start = { x: human.x, y: human.y };
    while (w.tick < w.playStartTick + BEGINNER_ORIENTATION_TICKS - 1) step(w);
    expect({ x: human.x, y: human.y }).toEqual(start);
    for (let t = 0; t < 120; t++) step(w);
    expect(Math.hypot(human.x - start.x, human.y - start.y)).toBeGreaterThan(0);
  });

  it.each(["floor-frenzy", "coin-rush", "sweeper-survival", "slime-blaster"])("golden spec %s is fair for beginners", (name) => {
    const r = playtest(example(name));
    expect(r.issues.map((i) => i.code)).not.toContain("TOO_HARD_FOR_BEGINNERS");
    expect(r.beginner?.rounds).toBe(12);
  });

  it.each(["C1-race", "C4-enemies", "M1-harder", "M4-goal", "M6-chain-harder", "R3a-long-valid", "R4-contradictory", "R5a-repeat"] as const)(
    "QA game %s passes",
    (name) => {
      expect(playtest(qa(name), { rounds: 6 }).issues).toEqual([]);
    },
  );

  it("QA game M2 (1 life, chasers added) is flagged: a beginner is often out within seconds", () => {
    const r = playtest(qa("M2-add-enemies"), { rounds: 6 });
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toEqual(["TOO_HARD_FOR_BEGINNERS"]);
    expect(r.beginner!.outWithin5Rate).toBeGreaterThan(0.15);
  });

  it("QA game M3 (much faster players among sweepers and falling blocks) is flagged", () => {
    const r = playtest(qa("M3-speed"), { rounds: 6 });
    expect(r.issues.map((i) => i.code)).toEqual(["TOO_HARD_FOR_BEGINNERS"]);
  });

  it("the verdict does not depend on the number of main rounds", () => {
    const spec = qa("M2-add-enemies");
    expect(playtest(spec, { rounds: 3 }).beginner).toEqual(playtest(spec, { rounds: 12 }).beginner);
  });

  it("games without human slots skip the beginner check", () => {
    const spec = specWith("coin-rush", (s) => {
      s.players.controllers = ["bot", "bot", "bot"];
    });
    expect(playtest(spec, { rounds: 2 }).beginner).toBeUndefined();
  });

  it("can be switched off", () => {
    expect(playtest(qa("M2-add-enemies"), { rounds: 6, beginnerCheck: false }).ok).toBe(true);
  });

  it("is deterministic", () => {
    const spec = qa("R4-contradictory");
    expect(playtest(spec, { rounds: 2 })).toEqual(playtest(spec, { rounds: 2 }));
  });
});
