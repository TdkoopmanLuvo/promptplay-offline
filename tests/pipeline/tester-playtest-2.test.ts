import { describe, expect, it, vi } from "vitest";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import type { GamePlan } from "@/ai/luvo/game-plan";
import { createWorld, playtest, step } from "@/engine";
import { NO_INPUT, VOID } from "@/engine/types";
import { idx } from "@/engine/floor";
import { diffPaths } from "@/pipeline/diff";
import { gameEditEnvelope, gameEditFor } from "@/pipeline/game-edits";
import { createGame, modifyGame } from "@/pipeline/run";
import { GameSpecSchema, type GameSpec } from "@/spec/schema";
import { deps, FakeClassifier, golden } from "./fakes";

/**
 * Second playtest by a tester (29 Nov 2026, live alpha). His exact prompts and changes are used here,
 * with a fake local model that answers like the real one did (it added enemies and power-ups nobody asked for).
 */
const P1 =
  "One screen game. Items drop from top of screen. There are platforms on which characters can jump on top of, and to where the items will stop dropping too. Some items give points, others give some effects, like more speed, more size. There is water on bottom of screen. If character drops there, it is slow to move and need to get up from there. Bigger the size, slower, but bigger pushes smaller sized one.";
const P2 =
  "Coins appear on screen. Characters are Ice Skaters, therefore accelerating movement system. Some spots of ice are weak spots, and they start cracking. After too many times going over, they will fall through the ice and be eliminated from the competition. One with most coins when time runs out, is the winner. There are 2 minutes to collect coins.";
const C1 = "Make enemies (the red star kind cicles) be competitotrs who are also trying to collect coins.";
const C2 = "Make Coins move around";
const C3 = "Add also red coins, which are worth 5 points each.";
const C4 = "make more enemies";

const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", planModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 8192, classifierNumCtx: 2048, classifierThink: false };
const response = (value: unknown) => Response.json({ message: { content: JSON.stringify(value) }, prompt_eval_count: 300, eval_count: 40 });
/** What the live model answered for prompt 2: enemies and power-ups that the idea never mentions. */
const MODEL_PLAN: GamePlan = { title: "Ice Skaters", theme: "ice", goal: "collect", hazard: "roamer", enemies: "roam", floor: "none", boosts: true };

const interpreter = (f: typeof fetch) => new LuvoGameInterpreter(cfg, f, "compact");

/** a tester's game as the live alpha built it: one human, roaming enemies, speed and shield pickups. */
function testerGame(): GameSpec {
  return GameSpecSchema.parse({
    ...golden("coin-rush"),
    meta: { title: "Ice Skaters", description: "Collect the most coins in 120 seconds." },
    arena: { width: 12, height: 12, initialFloor: "solid", theme: "ice" },
    players: { count: 1, controllers: ["human"], moveSpeed: 4, lives: 3, abilities: [], attack: null },
    enemies: [{ tier: "normal", behavior: "roam", target: "nearest_player", speed: 1.5, health: 1, count: 2 }],
    events: [], hazards: [],
    pickups: [{ kind: "coin", spawnEverySec: 2, max: 5 }, { kind: "speed", spawnEverySec: 10, max: 1 }, { kind: "shield", spawnEverySec: 12, max: 1 }],
    winCondition: { type: "most_points", seconds: 120, source: "pickups" },
    round: { maxDurationSec: 120, countdownSec: 3 },
  });
}

describe("prompt 1: a side-view platform game is named before generation", () => {
  it("says what is missing and generates nothing", async () => {
    const f = vi.fn<typeof fetch>(async () => response(MODEL_PLAN));
    const r = await createGame(deps(interpreter(f), new FakeClassifier({})).deps, P1);
    expect(!r.ok && r.kind).toBe("unsupported_request");
    expect(!r.ok && r.message).toMatch(/platformspellen van opzij/);
    expect(!r.ok && r.message).toMatch(/zie je van boven/);
    expect(!r.ok && r.suggestion).toBe("Een muntenrace tegen 2 bots. Wie in 1 minuut de meeste munten heeft, wint. Voeg snelheids- en schildbonussen toe.");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("prompt 2: ice skating coin competition", () => {
  async function build() {
    const f = vi.fn<typeof fetch>(async () => response(MODEL_PLAN));
    const r = await createGame(deps(interpreter(f), new FakeClassifier({})).deps, P2);
    if (!r.ok) throw new Error(`${r.kind}: ${r.message}`);
    return r;
  }

  it("builds skating, weak ice, coins and computer opponents, and nothing that was not asked for", async () => {
    const r = await build();
    const s = r.spec;
    expect(s.players.movement).toBe("skate");
    expect(s.arena.weakIce).toMatchObject({ crossings: 3 });
    expect(s.arena.theme).toBe("ice");
    expect(s.players.controllers).toEqual(["human", "bot", "bot"]);
    expect(s.pickups.map((p) => p.kind)).toEqual(["coin"]);
    expect(s.enemies).toEqual([]);
    expect(s.hazards).toEqual([]);
    expect(s.winCondition).toEqual({ type: "most_points", seconds: 120, source: "pickups" });
    expect(r.missing).toEqual([]);
    expect(r.assumptions.join(" ")).toMatch(/computerspelers strijden met je mee/);
  });

  it("a new prompt never carries over items from an earlier game", async () => {
    const first = await createGame(deps(interpreter(vi.fn<typeof fetch>(async () => response(MODEL_PLAN))), new FakeClassifier({})).deps, P2);
    const second = await createGame(
      deps(interpreter(vi.fn<typeof fetch>(async () => response({ ...MODEL_PLAN, theme: "candy", boosts: false }))), new FakeClassifier({})).deps,
      "A coin race in candy land against 2 bots. Most coins in one minute wins.",
    );
    expect(first.ok && second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.spec.players.movement).toBeUndefined();
    expect(second.spec.arena.weakIce).toBeUndefined();
    expect(second.spec.pickups.map((p) => p.kind)).toEqual(["coin"]);
  });
});

describe("engine: skating and weak ice", () => {
  const skateGame = (): GameSpec => {
    const s = testerGame();
    s.enemies = [];
    s.players.movement = "skate";
    s.round.countdownSec = 0;
    return s;
  };

  it("skaters speed up gradually and glide after letting go", () => {
    const w = createWorld(skateGame());
    const right = [{ ...NO_INPUT, dx: 1 as const }];
    step(w, right);
    const first = w.players[0]!.vx;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(1);
    for (let t = 0; t < 60; t++) step(w, right);
    expect(w.players[0]!.vx).toBeCloseTo(4, 1);
    const x = w.players[0]!.x;
    for (let t = 0; t < 20; t++) step(w, [NO_INPUT]);
    expect(w.players[0]!.x).toBeGreaterThan(x + 0.5);
    expect(w.players[0]!.vx).toBeLessThan(4);
  });

  it("weak ice cracks on every crossing and breaks on the last one; falling through with one life is out", () => {
    const s = skateGame();
    s.players.movement = undefined;
    s.players.lives = 1;
    s.arena.weakIce = { tiles: 2, crossings: 3 };
    const w = createWorld(s);
    w.weak.fill(0);
    const t = idx(w, 4, 2);
    w.weak[t] = 1;
    const p = w.players[0]!;
    // Back and forth over the weak tile (x = 4) from x = 3.5 to 5.5.
    const go = (dx: 1 | -1, ticks: number) => { for (let i = 0; i < ticks && p.alive; i++) step(w, [{ ...NO_INPUT, dx }]); };
    p.x = 3.5; p.y = 2.5;
    go(1, 30); expect(w.cracks[t]).toBe(1);
    go(-1, 30); expect(w.cracks[t]).toBe(2);
    expect(w.floor[t]).not.toBe(VOID);
    go(1, 30);
    expect(w.floor[t]).toBe(VOID);
    expect(p.alive).toBe(false);
    expect(w.feed.some((f) => f.kind === "ice")).toBe(true);
  });

  it("the skating game passes the automated playtest and the bots collect coins", async () => {
    const f = vi.fn<typeof fetch>(async () => response(MODEL_PLAN));
    const r = await createGame(deps(interpreter(f), new FakeClassifier({})).deps, P2);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(playtest(r.spec, { rounds: 6 }).ok).toBe(true);
    const w = createWorld(r.spec);
    for (let t = 0; t < 60 * 40; t++) step(w, []);
    expect(w.players.filter((pl) => pl.controller === "bot").some((pl) => pl.points > 0)).toBe(true);
  }, 30_000);
});

describe("a tester's changes, one after another on his game", () => {
  const modify = (spec: GameSpec, request: string) => {
    const f = vi.fn<typeof fetch>(async () => response({ change: "none", seconds: null, theme: null, lives: null }));
    return { f, run: modifyGame(deps(interpreter(f), new FakeClassifier({})).deps, spec, request) };
  };

  it("recognises each change exactly", () => {
    expect([C1, C2, C3, C4].map(gameEditFor)).toEqual(["enemies_to_rivals", "moving_coins", "red_coins", "more_enemies"]);
    expect(gameEditFor("Make the player move faster and add enemies")).toBeNull();
    expect(gameEditFor("make the enemies slower but give them more health")).toBeNull();
  });

  it("each accepted change really changes the game and keeps everything else", async () => {
    let game = testerGame();

    const c1 = modify(game, C1);
    const r1 = await c1.run;
    if (!r1.ok) throw new Error(r1.message);
    expect(r1.builtBy).toBe("rules");
    expect(c1.f).not.toHaveBeenCalled();
    expect(r1.spec.enemies).toEqual([]);
    expect(r1.spec.players.controllers).toEqual(["human", "bot", "bot"]);
    expect(r1.spec.pickups).toEqual(game.pickups);
    expect(diffPaths(game, r1.spec).every((p) => /^(?:enemies|players|arena)/u.test(p))).toBe(true);
    game = r1.spec;

    const r2 = await modify(game, C2).run;
    if (!r2.ok) throw new Error(r2.message);
    expect(r2.spec.pickups.find((p) => p.kind === "coin")!.moving).toBe(true);
    expect(diffPaths(game, r2.spec)).toEqual(["pickups.0.moving"]);
    game = r2.spec;

    const r3 = await modify(game, C3).run;
    if (!r3.ok) throw new Error(r3.message);
    expect(r3.spec.pickups.at(-1)).toEqual({ kind: "red_coin", spawnEverySec: 8, max: 1, moving: true });
    expect(diffPaths(game, r3.spec)).toEqual(["pickups"]);
    game = r3.spec;

    // The enemies became competitors, so "more enemies" adds one more competitor (said in the summary).
    const r4 = await modify(game, C4).run;
    if (!r4.ok) throw new Error(r4.message);
    expect(r4.spec.players.controllers).toEqual(["human", "bot", "bot", "bot"]);
    expect(r4.summary).toMatch(/geen vijanden: je tegenstanders zijn de computerspelers/);
    game = r4.spec;

    // At the limit: a fixed explanation, no success message and no model call.
    const again = modify(game, C4);
    const r5 = await again.run;
    expect(!r5.ok && r5.kind).toBe("not_applied");
    expect(!r5.ok && r5.message).toMatch(/heeft al 4 spelers/);
    expect(again.f).not.toHaveBeenCalled();
  }, 30_000);

  it("a computer skater added to a weak-ice game comes with a fifth fewer weak tiles, and says so", () => {
    const s = testerGame();
    s.enemies = [];
    s.players.controllers = ["human", "bot", "bot"];
    s.players.count = 3;
    s.arena.width = 16;
    s.arena.height = 16;
    s.arena.weakIce = { tiles: 36, crossings: 3 };
    const r = gameEditEnvelope(s, "more_rivals")!;
    expect(r.spec.arena.weakIce).toEqual({ tiles: 29, crossings: 3 });
    expect(r.summary).toMatch(/Zwak ijs: 29 tegels in plaats van 36/);
  });

  it("'make more enemies' on a game that still has enemies adds enemies", async () => {
    const r = await modify(testerGame(), C4).run;
    if (!r.ok) throw new Error(r.message);
    expect(r.spec.enemies[0]!.count).toBe(4);
  });

  it("moving coins glide and stay catchable; a red coin is worth 5 points", () => {
    const s = testerGame();
    s.enemies = [];
    s.round.countdownSec = 0;
    s.pickups = [{ kind: "coin", spawnEverySec: 2, max: 3, moving: true }, { kind: "red_coin", spawnEverySec: 2, max: 1 }];
    const w = createWorld(s);
    for (let t = 0; t < 130; t++) step(w, [NO_INPUT]);
    const coin = w.pickups.find((p) => p.kind === "coin")!;
    const x = coin.x;
    const y = coin.y;
    for (let t = 0; t < 30; t++) step(w, [NO_INPUT]);
    expect(Math.hypot(coin.x - x, coin.y - y)).toBeGreaterThan(0.3);
    const red = w.pickups.find((p) => p.kind === "red_coin")!;
    w.players[0]!.x = red.x;
    w.players[0]!.y = red.y;
    const before = w.players[0]!.points;
    step(w, [NO_INPUT]);
    expect(w.players[0]!.points - before).toBeGreaterThanOrEqual(5);
  });
});
