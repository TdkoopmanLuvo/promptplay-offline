import { describe, expect, it } from "vitest";
import { alignToIdea, describesOtherGoal } from "@/pipeline/align-intent";
import { parseGameSpec, type GameSpec } from "@/spec/schema";
import { hasErrors, validateSemantics } from "@/spec/semantic";
import { EXAMPLE_SPECS } from "@/spec/examples";

const example = (name: string): GameSpec => {
  const p = parseGameSpec(EXAMPLE_SPECS[name]);
  if (!p.ok) throw new Error(name);
  return p.spec;
};
/** The game a model made for "a cat that catches falling pizzas" (18 Dec 2026): survival with falling blocks. */
const pizzaSurvival = (): GameSpec => ({
  ...example("floor-frenzy"),
  meta: { title: "Pizza-Pakkat", description: "Survive 45 seconden en vermijd dat de kat valt." },
  players: { count: 1, controllers: ["human"], moveSpeed: 5, lives: 2, abilities: ["jump", "dash"], attack: null },
  events: [{ trigger: { every: 10 }, warningSec: 1, action: { kind: "hazard.spawn", hazard: "falling_block", count: 1 } }],
  hazards: [{ kind: "falling_block", speed: 3, count: 0 }],
  pickups: [{ kind: "red_coin", spawnEverySec: 4, max: 3 }],
  enemies: [],
  winCondition: { type: "survive", seconds: 45 },
  round: { maxDurationSec: 45, countdownSec: 3 },
});
const valid = (s: GameSpec) => {
  const p = parseGameSpec(s);
  expect(p.ok).toBe(true);
  if (p.ok) expect(hasErrors(validateSemantics(p.spec))).toBe(false);
};

describe("alignToIdea", () => {
  it("turns a catching idea into a points game with coins and a true Dutch description", () => {
    const a = alignToIdea(pizzaSurvival(), "Een kat die vallende pizza's vangt in de keuken, 45 seconden");
    expect(a.spec.winCondition).toEqual({ type: "most_points", seconds: 45, source: "pickups" });
    expect(a.spec.pickups.some((p) => p.kind === "coin")).toBe(true);
    expect(a.rewroteText).toBe(true);
    expect(a.spec.meta.description).not.toMatch(/survive/i);
    expect(a.spec.meta.description).toMatch(/munten in 45 seconden/);
    valid(a.spec);
  });

  it("changes nothing when the game already matches the idea", () => {
    const coin = example("coin-rush");
    const a = alignToIdea(coin, "Verzamel zoveel mogelijk munten");
    expect(a.fixes.filter((f) => f !== "text" && f !== "seconds")).toEqual([]);
  });

  it("scores by defeats when the idea asks who zaps the most and the game can zap", () => {
    const a = alignToIdea(example("slime-blaster"), "Schiet slijmpjes weg, wie de meeste verslaat wint");
    expect(a.spec.winCondition).toMatchObject({ type: "most_points", source: "defeats" });
    valid(a.spec);
  });

  it("sets two humans for a same-keyboard duel and the last-one-standing goal", () => {
    const a = alignToIdea(example("coin-rush"), "Met 2 spelers op één toetsenbord, wie het langst blijft staan wint");
    expect(a.spec.players.controllers.filter((c) => c === "human")).toHaveLength(2);
    expect(a.spec.winCondition.type).toBe("last_alive");
  });

  it("escalates every N seconds when the idea says so", () => {
    const base = { ...example("slime-blaster") };
    const a = alignToIdea(base, "Monsters die elke 15 seconden sneller worden");
    expect(a.spec.events.some((e) => "every" in e.trigger && e.trigger.every === 15 && e.action.kind === "modify" && e.action.target === "enemy.speed")).toBe(true);
    valid(a.spec);
  });

  it("moves an existing floor event to the interval the idea names", () => {
    const a = alignToIdea(example("floor-frenzy"), "Een bos waar de vloer elke 20 seconden verandert");
    expect(a.spec.arena.theme).toBe("forest");
    expect(a.spec.events.some((e) => "every" in e.trigger && e.trigger.every === 20 && e.action.kind.startsWith("floor."))).toBe(true);
    valid(a.spec);
  });

  it("sets the theme the idea names but never adds mechanics (missing ones are reported by the pipeline)", () => {
    const a = alignToIdea(example("coin-rush"), "Een lava-arena met een draaiende laserbalk");
    expect(a.spec.arena.theme).toBe("lava");
    expect(a.spec.hazards).toEqual(example("coin-rush").hazards);
    valid(a.spec);
  });

  it("leaves English ideas and multi-player survival games alone", () => {
    const g = example("floor-frenzy");
    const a = alignToIdea(g, "Create a survival game for me and 3 bots where the floor reshuffles every 20 seconds");
    expect(a.spec.winCondition).toEqual(g.winCondition);
    expect(a.rewroteText).toBe(false);
  });

  it("keeps a game for young players calm", () => {
    const a = alignToIdea({ ...example("slime-blaster"), players: { ...example("slime-blaster").players, lives: 1 } }, "Een makkelijk spelletje voor mijn broertje van 6");
    expect(a.spec.players.lives).toBe(3);
    expect(a.spec.enemies.some((e) => e.behavior === "chase")).toBe(false);
  });

  it("replaces English game words in a Dutch description", () => {
    const g = { ...example("coin-rush"), meta: { title: "Munten", description: "Collect coins voordat de tijd op is." } };
    const a = alignToIdea(g, "Verzamel munten");
    expect(a.spec.meta.description).not.toMatch(/collect|coins/i);
  });

  it("drops floor events from a maze game, even when the model already chose the exit goal", () => {
    const g = example("floor-frenzy");
    g.winCondition = { type: "reach_exit", seconds: 60 };
    const a = alignToIdea(g, "Ontsnap uit een doolhof voordat de tijd op is");
    expect(a.spec.events.some((e) => e.action.kind.startsWith("floor."))).toBe(false);
    expect(a.fixes).toContain("maze:no-floor-events");
    expect(a.spec.arena.width).toBe(24);
    expect(a.spec.players.moveSpeed).toBeLessThanOrEqual(3.5);
    expect(parseGameSpec(a.spec).ok).toBe(true);
  });

  it("replaces an English summary for a Dutch idea", () => {
    const a = alignToIdea(example("coin-rush"), "Verzamel sterren in 60 seconden", "Collect the most coins in 60 seconds!");
    expect(a.rewroteText).toBe(true);
    expect(a.spec.meta.description).not.toMatch(/\b(?:collect|coins|seconds)\b/i);
  });

  it("reads 'met z'n tweeën' as two people on one keyboard", () => {
    const a = alignToIdea(example("floor-frenzy"), "Met z'n tweeën op één toetsenbord, wie het langst blijft staan wint");
    expect(a.spec.players.controllers.filter((c) => c === "human")).toHaveLength(2);
    expect(parseGameSpec(a.spec).ok).toBe(true);
  });

  it("replaces a description that names another way to win, in English too", () => {
    const g = example("coin-rush");
    g.meta.description = "Catch falling fish! Last player standing or with the most points wins.";
    const a = alignToIdea(g, "A cat catching falling fish in 40 seconds");
    expect(a.rewroteText).toBe(true);
    expect(a.spec.meta.description).not.toMatch(/last player standing/i);
  });

  it("keeps a description that fits the goal", () => {
    expect(describesOtherGoal("Grab the most coins in 60 seconds.", { type: "most_points", seconds: 60, source: "pickups" })).toBe(false);
    expect(describesOtherGoal("Find the exit before time runs out.", { type: "survive", seconds: 60 })).toBe(true);
  });
});
