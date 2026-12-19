import { describe, expect, it, vi } from "vitest";
import { compilePlan, mergePlan, planFacts, PLAN_SCHEMA, tidyTitle, type GamePlan } from "@/ai/luvo/game-plan";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { EnvelopeSchema } from "@/ai/envelope";
import { playtest } from "@/engine";
import { createGame } from "@/pipeline/run";
import { missingFeatures, requestedFeatures } from "@/pipeline/scope";
import { hasErrors, validateSemantics } from "@/spec/semantic";
import { deps, FakeClassifier } from "../../pipeline/fakes";

const IDEAS = [
  "Two players race to collect gems in a crystal cave while avoiding falling rocks for 45 seconds.",
  "A space game where I dodge meteors and collect stars. Survive 60 seconds.",
  "Four players on melting ice, last one standing wins.",
  "A calm underwater game where a fish collects bubbles, no enemies, 90 seconds.",
  "Een spel waarin twee spelers sterren vangen in een donker bos en uilen ontwijken.",
  "Een race om munten tegen 2 bots in snoepland. Wie na een minuut de meeste munten heeft, wint.",
  "Een spel waarin ik in een vulkaan lavaballen ontwijk en 30 seconden overleef.",
  "Verzamel zoveel mogelijk appels in een boomgaard terwijl wespen rondvliegen.",
  "Vier spelers op een ijsvloer die smelt. Wie het langst blijft staan, wint.",
  "A party game with power-ups for me and 3 bots where the arena shrinks",
];
const MODEL_ANSWERS: GamePlan[] = [
  { title: "Test", theme: "neon", goal: "collect", hazard: "none", enemies: "none", floor: "none", boosts: false },
  { title: "Test", theme: "lava", goal: "last_standing", hazard: "sweeper", enemies: "chase", floor: "collapse", boosts: true },
  { title: "Test", theme: "ice", goal: "zap", hazard: "roamer", enemies: "roam", floor: "shrink", boosts: true },
  { title: "Test", theme: "candy", goal: "survive", hazard: "falling_block", enemies: "none", floor: "reshuffle", boosts: false },
];
const seeded = (seed: number) => (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };

describe("game plan facts", () => {
  it("reads the numbers, players, themes and mechanics a person states", () => {
    expect(planFacts(IDEAS[0]!)).toMatchObject({ seconds: 45, humans: 2, hazard: "falling_block", goal: "collect" });
    expect(planFacts(IDEAS[2]!)).toMatchObject({ humans: 4, theme: "ice", goal: "last_standing", floor: "collapse" });
    expect(planFacts(IDEAS[3]!)).toMatchObject({ seconds: 90, noEnemies: true, enemies: "none", goal: "collect" });
    expect(planFacts(IDEAS[4]!)).toMatchObject({ humans: 2, theme: "forest", enemies: "roam", goal: "collect" });
    expect(planFacts(IDEAS[5]!)).toMatchObject({ seconds: 60, bots: 2, theme: "candy", goal: "collect" });
    expect(planFacts(IDEAS[6]!)).toMatchObject({ seconds: 30, theme: "lava", hazard: "falling_block", goal: "survive" });
    expect(planFacts(IDEAS[8]!)).toMatchObject({ humans: 4, theme: "ice", floor: "collapse", goal: "last_standing" });
  });
});

describe("game plan compiler", () => {
  it("always makes a valid, playable game that contains every requested mechanic, whatever the model answers", () => {
    let playable = 0; let total = 0;
    for (const idea of IDEAS) {
      const facts = planFacts(idea);
      for (const [i, answer] of MODEL_ANSWERS.entries()) {
        for (const safe of [false, true]) {
          total++;
          const env = compilePlan(mergePlan(answer, facts), facts, { safe, rnd: seeded(i * 31 + 7) });
          expect(EnvelopeSchema.safeParse(env).success).toBe(true);
          expect(hasErrors(validateSemantics(env.spec))).toBe(false);
          expect(missingFeatures(requestedFeatures(idea), env.spec)).toEqual([]);
          if (playtest(env.spec, { rounds: 6 }).ok) playable++;
        }
      }
    }
    // The pipeline repairs a rare unlucky playtest with the calmer version; on the first try nearly all pass.
    expect(playable / total).toBeGreaterThanOrEqual(0.95);
  }, 180_000); // 80 games, each played six times by the automated playtest

  it("lets stated facts win over the model", () => {
    const facts = planFacts(IDEAS[5]!);
    const env = compilePlan(mergePlan({ ...MODEL_ANSWERS[1]!, theme: "ice" }, facts), facts, { rnd: seeded(1) });
    expect(env.spec.arena.theme).toBe("candy");
    expect(env.spec.players.controllers).toEqual(["human", "bot", "bot"]);
    expect(env.spec.winCondition).toEqual({ type: "most_points", seconds: 60, source: "pickups" });
  });

  it("keeps a calm idea calm: no dangers the person did not ask for beyond the limit", () => {
    const facts = planFacts(IDEAS[3]!);
    const env = compilePlan(mergePlan(MODEL_ANSWERS[1]!, facts), facts, { rnd: seeded(2) });
    expect(env.spec.enemies).toEqual([]);
    expect(env.spec.events.some((e) => e.action.kind === "floor.collapse")).toBe(false);
    const repaired = compilePlan(mergePlan(MODEL_ANSWERS[1]!, facts), facts, { safe: true, rnd: seeded(2) });
    expect(repaired.spec.hazards).toEqual([]);
  });

  it("varies arena, floor and pickup pace between games of the same idea", () => {
    const facts = planFacts(IDEAS[4]!);
    const looks = new Set(Array.from({ length: 12 }, (_, i) => {
      const s = compilePlan(mergePlan(MODEL_ANSWERS[0]!, facts), facts, { rnd: seeded(i + 100) }).spec;
      return `${s.arena.width}|${s.arena.initialFloor}|${s.pickups[0]?.spawnEverySec}|${s.pickups[0]?.max}`;
    }));
    expect(looks.size).toBeGreaterThan(3);
  });

  it("tidies identifier-like titles", () => {
    expect(tidyTitle("ice_standing")).toBe("Ice Standing");
    expect(tidyTitle("Sterren in het Bos")).toBe("Sterren in het Bos");
    expect(tidyTitle("  lava--lander ")).toBe("Lava Lander");
    expect(tidyTitle("_")).toBe("Arena");
  });

  it("rejects model answers outside the bounded plan", () => {
    for (const bad of [{ ...MODEL_ANSWERS[0], theme: "space" }, { ...MODEL_ANSWERS[0], goal: "win" }, { ...MODEL_ANSWERS[0], code: "x" }, { ...MODEL_ANSWERS[0], title: "" }]) {
      expect(PLAN_SCHEMA.safeParse(bad).success).toBe(false);
    }
  });
});

describe("plan route in the local interpreter", () => {
  const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 8192, classifierNumCtx: 2048, classifierThink: false };
  const answer = { title: "Sterrenbos", theme: "forest", goal: "collect", hazard: "none", enemies: "roam", floor: "none", boosts: false };
  const response = (value: unknown) => Response.json({ message: { content: JSON.stringify(value) }, prompt_eval_count: 300, eval_count: 40 });

  it("fills a small plan with the classifier's model and settings, then passes every pipeline stage", async () => {
    const f = vi.fn<typeof fetch>(async () => response(answer));
    const cls = new FakeClassifier();
    const result = await createGame(deps(new LuvoGameInterpreter({ ...cfg, planModel: "qwen3:1.7b" }, f, "compact"), cls).deps, IDEAS[4]!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const body = JSON.parse(String(f.mock.calls[0]![1]!.body));
    expect(body.model).toBe("qwen3:1.7b");
    expect(body.options).toMatchObject({ num_ctx: 2048, num_predict: 160 });
    expect(body.think).toBe(false);
    expect(body.format.properties.spec).toBeUndefined();
    expect(cls.calls.map((c) => c.stage)).toEqual(["prompt", "spec"]);
    expect(result.spec.meta.title).toBe("Sterrenbos");
    expect(result.spec.players.count).toBe(2);
    expect(result.missing).toEqual([]);
  });

  it("is off without a plan model: the previous route is used", async () => {
    const f = vi.fn<typeof fetch>(async () => response({}));
    await createGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier()).deps, IDEAS[4]!).catch(() => null);
    const body = JSON.parse(String(f.mock.calls[0]![1]!.body));
    expect(body.model).toBe("qwen2.5:1.5b");
    expect(body.format.properties.spec).toBeDefined();
  });
});
