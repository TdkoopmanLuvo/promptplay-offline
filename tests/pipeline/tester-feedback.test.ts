import { describe, expect, it } from "vitest";
import { createGame, modifyGame } from "@/pipeline/run";
import { missingFeatures, requestedFeatures, samePlay, unsupportedRequest } from "@/pipeline/scope";
import { parseGameSpec, type GameSpec } from "@/spec/schema";
import { canHaveHoles, goalText } from "@/spec/describe";
import { deps, envelope, FakeClassifier, FakeInterpreter, golden } from "./fakes";
import { vi } from "vitest";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { pickupAddEdit, pickupAddEnvelope, pickupRateEdit, pickupRateEnvelope, pickupRateLimit } from "@/pipeline/pickup-rate";
import { diffPaths } from "@/pipeline/diff";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { durationEditEnvelope } from "@/ai/luvo/duration-edit";
import { createWorld, step } from "@/engine";
import { suggestedGame } from "@/pipeline/suggested-game";
import { blockedMessage, PLAYER_VS_PLAYER_MESSAGE, MESSAGES } from "@/pipeline/messages";

/**
 * Regression tests for the findings of tester feedback on 14 Nov 2026 (live alpha).
 * The tester's exact wording is not stored anywhere; these are faithful reconstructions
 * in Dutch and English.
 */

const TRADE_NL = "Maak een handelsspel met vijf grondstoffen, wisselende prijzen en acht concurrenten. Een ronde duurt vijf minuten.";
const TRADE_EN = "A trading game with five resources, changing prices and eight competitors. A round lasts five minutes.";
const FOOD_NL =
  "Een spel met vallend eten, platforms, concurrenten en voorwerpen die de speler beïnvloeden. Spelers kunnen andere spelers aanvallen.";
const FOOD_NO_ATTACK_NL = "Een spel met vallend eten, platforms, concurrenten en voorwerpen die de speler beïnvloeden.";
const CANDY_NL = "Verander de munten in verschillende snoepjes met verschillende effecten.";
const MOVING_NL = "Laat de munten een willekeurige richting op bewegen.";
const MOVING_EN = "Make the coins move in a random direction.";

const spec = (raw: unknown): GameSpec => {
  const p = parseGameSpec(raw);
  if (!p.ok) throw new Error(JSON.stringify(p.issues));
  return p.spec;
};

/** The tester's game: one human, coins only, solid floor (what the model returned). */
function candyCollector(): Record<string, any> {
  return {
    specVersion: "0.1",
    seed: 77,
    meta: { title: "Candy Collector", description: "Collect candy coins." },
    arena: { width: 12, height: 12, initialFloor: "solid", theme: "candy" },
    players: { count: 1, controllers: ["human"], moveSpeed: 4, lives: 3, abilities: [], attack: null },
    enemies: [],
    events: [],
    hazards: [],
    pickups: [{ kind: "coin", spawnEverySec: 2, max: 5 }],
    winCondition: { type: "most_points", seconds: 60, source: "pickups" },
    round: { maxDurationSec: 60, countdownSec: 3 },
  };
}

describe("scope: unsupported mechanics are named before generation", () => {
  it.each([
    ["Make a simple maze game where I collect a key, avoid one moving guard, and reach the exit in 60 seconds.", ["een sleutel pakken"]],
    [TRADE_NL, ["handelen", "meer dan 3 bots"]],
    [TRADE_EN, ["handelen", "meer dan 3 bots"]],
    [FOOD_NL, ["platforms", "voorwerpen met eigen effecten", "spelers die elkaar aanvallen"]],
    [FOOD_NO_ATTACK_NL, ["platforms", "voorwerpen met eigen effecten"]],
  ])("create: %s", (prompt, expected) => {
    const stop = unsupportedRequest(prompt, "create");
    expect(stop).not.toBeNull();
    for (const e of expected) expect(stop!.unsupported.join(" | ")).toContain(e);
    // The suggestion itself fits the prototype.
    expect(unsupportedRequest(stop!.suggestion!, "create")).toBeNull();
    expect(stop!.message).toMatch(/Er is niets gemaakt/);
  });

  it("suggests a simpler game that keeps the supported parts (bots, round length, falling, items)", () => {
    expect(unsupportedRequest(TRADE_NL, "create")!.suggestion).toBe("Een muntenrace tegen 3 bots. Wie in 5 minuten de meeste munten heeft, wint.");
    expect(unsupportedRequest(FOOD_NO_ATTACK_NL, "create")!.suggestion).toBe(
      "Een muntenrace tegen 3 bots. Wie in 1 minuut de meeste munten heeft, wint. Voeg vallende blokken om te ontwijken en snelheids- en schildbonussen toe.",
    );
  });

  it.each([
    [CANDY_NL, "voorwerpen met eigen effecten", "Voeg snelheids- en schildbonussen toe"],
  ])("modify: %s", (request, label, instead) => {
    const stop = unsupportedRequest(request, "modify");
    expect(stop!.unsupported.join(" | ")).toContain(label);
    expect(stop!.suggestion).toBe(instead);
    expect(stop!.message).toMatch(/Je game is niet veranderd/);
    expect(unsupportedRequest(stop!.suggestion!, "modify")).toBeNull();
  });

  it.each([
    "A one-player coin collection game, no enemies. Most coins in 60 seconds wins.",
    "A coin race in candy land against 2 bots. Most coins in one minute wins.",
    "Last one standing on melting ice. The floor crumbles from the edges.",
    "Dodge the spinning laser with a friend on the same keyboard. Survive 45 seconds.",
    "Een muntenspel voor één speler, zonder vijanden. Verzamel zoveel mogelijk munten in 30 seconden.",
    "Make the player move faster",
    "Make it harder",
    "Add falling blocks",
    "Make the game last one minute",
    "Change it to the candy theme",
    "Give players two lives",
    "Make coins appear twice as often",
    "Shoot the slimes before they reach you",
    "A ninja dodging falling blocks",
    "Battle royale where the arena shrinks",
    "Make the game last 5 minutes",
    "Add 3 bots",
  ])("leaves supported requests alone: %s", (text) => {
    expect(unsupportedRequest(text, "create")).toBeNull();
    expect(unsupportedRequest(text, "modify")).toBeNull();
  });

  it("stops the request in the pipeline after safety and before any generation", async () => {
    const ai = new FakeInterpreter([envelope(golden("coin-rush"))]);
    const cls = new FakeClassifier({});
    const r = await createGame(deps(ai, cls).deps, TRADE_NL);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.kind).toBe("unsupported_request");
    expect(r.suggestion).toBe("Een muntenrace tegen 3 bots. Wie in 5 minuten de meeste munten heeft, wint.");
    expect(ai.calls).toHaveLength(0);
    // Safety ran first.
    expect(cls.calls.map((c) => c.stage)).toEqual(["prompt"]);
  });

  it("never turns a safety block into a suggestion", async () => {
    const ai = new FakeInterpreter([envelope(golden("coin-rush"))]);
    const r = await createGame(deps(ai, new FakeClassifier({ handelsspel: "gambling" })).deps, TRADE_NL);
    expect(!r.ok && r.kind).toBe("blocked");
    expect(!r.ok && r.suggestion).toBeUndefined();
  });

  it("stops unsupported change requests without calling the model", async () => {
    const ai = new FakeInterpreter([envelope(candyCollector())]);
    const r = await modifyGame(deps(ai, new FakeClassifier({})).deps, candyCollector(), CANDY_NL);
    expect(!r.ok && r.kind).toBe("unsupported_request");
    expect(ai.calls).toHaveLength(0);
  });
});

describe("modify: no success unless the change is in the playable game", () => {
  it("a version that plays the same is not reported as a new version", async () => {
    const current = candyCollector();
    const same = { ...structuredClone(current), meta: { title: "Candy Collector", description: "Coins now move in random directions." } };
    const ai = new FakeInterpreter([envelope(same, { changedPaths: ["meta.description"], summary: "Coins now move." })]);
    const r = await modifyGame(deps(ai, new FakeClassifier({})).deps, current, "Make the coins wobble a bit");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.kind).toBe("not_applied");
    expect(r.message).toMatch(/precies hetzelfde spelen/);
    expect(r.message).toMatch(/je game is niet veranderd/);
  });

  it("a requested mechanic that is missing from the new version fails the change", async () => {
    const current = candyCollector();
    const next = structuredClone(current);
    next.players.moveSpeed = 5;
    const ai = new FakeInterpreter([envelope(next, { changedPaths: ["players.moveSpeed"] })]);
    const r = await modifyGame(deps(ai, new FakeClassifier({})).deps, current, "Add enemies that chase you");
    expect(!r.ok && r.kind).toBe("not_applied");
    expect(!r.ok && r.message).toMatch(/bevatte niet: vijanden/);
  });

  it("a supported one-rule change succeeds and the new version plays differently", async () => {
    const current = candyCollector();
    const next = structuredClone(current);
    next.pickups[0].max = 10;
    const ai = new FakeInterpreter([envelope(next, { changedPaths: ["pickups.0.max"] })]);
    const r = await modifyGame(deps(ai, new FakeClassifier({})).deps, current, "Allow up to 10 coins at once");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(samePlay(spec(current), r.spec)).toBe(false);
    expect(r.changes).toEqual(["Munten: elke 2 s (max 5) → elke 2 s (max 10)"]);
  });
});

describe("create: requested mechanics that are missing are reported, not claimed", () => {
  it("lists what the game does not contain", async () => {
    const ai = new FakeInterpreter([envelope(candyCollector())]);
    const r = await createGame(deps(ai, new FakeClassifier({})).deps, "Collect falling food against bots and use power-ups");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.missing).toEqual(["bots om tegen te spelen", "vallende voorwerpen", "bonussen voor de speler (snelheidsboost of schild)"]);
  });

  it("does not ask for what the prompt rules out", () => {
    expect(requestedFeatures("A one-player coin collection game, no enemies. Most coins in 60 seconds wins.")).toEqual(["coins"]);
    expect(requestedFeatures("Een muntenspel zonder vijanden")).toEqual(["coins"]);
  });

  it("finds nothing missing when the game has it", () => {
    expect(missingFeatures(["coins", "bots"], spec(golden("coin-rush")))).toEqual([]);
    expect(missingFeatures(["coins", "enemies"], spec(candyCollector()))).toEqual(["vijanden"]);
  });
});

describe("How to play matches the game", () => {
  it("a solid floor without floor events has no holes", () => {
    const s = spec(candyCollector());
    expect(canHaveHoles(s)).toBe(false);
    expect(canHaveHoles(spec(golden("floor-frenzy")))).toBe(true);
    const last = spec({ ...candyCollector(), players: { ...candyCollector().players, count: 2, controllers: ["human", "bot"] }, pickups: [], winCondition: { type: "last_alive" } });
    expect(goalText(last)).toBe("Blijf als laatste overeind.");
  });
});

describe("long requests stop before the browser gives up", () => {
  it("does not start a repair attempt that cannot finish inside the budget", async () => {
    let t = 0;
    const ai = new FakeInterpreter([{ not: "a valid envelope" }]);
    const r = await createGame(deps(ai, new FakeClassifier({}), { budgetMs: 1_000, attemptTimeoutMs: 800, now: () => (t += 300) }).deps, "Collect coins for a minute");
    expect(!r.ok && r.kind).toBe("timed_out");
    expect(ai.calls).toHaveLength(1);
  });
});

describe("real-Ollama reproduction findings (14 Nov)", () => {
  const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 8192 };
  const withInterval = (sec: number) => {
    const s = candyCollector();
    s.pickups[0].spawnEverySec = sec;
    return s;
  };

  it.each([
    ["Make coins appear twice as often", "coin", "more"],
    ["Make the coins appear less often.", "coin", "less"],
    ["Laat de munten vaker verschijnen", "coin", "more"],
    ["Make shields spawn faster", "shield", "more"],
  ] as const)("recognises a pickup-frequency change: %s", (text, kind, direction) => {
    expect(pickupRateEdit(text)).toEqual({ kind, direction });
  });

  it.each(["Make coins appear twice as often and add enemies", "Allow up to 10 coins at once", "Make the coins bigger"])(
    "leaves anything else to the general interpreter: %s",
    (text) => expect(pickupRateEdit(text)).toBeNull(),
  );

  it("the live model ignored 'Make coins appear twice as often'; the bounded edit applies it without generation", async () => {
    const f = vi.fn<typeof fetch>();
    const cls = new FakeClassifier({});
    const v1 = withInterval(4);
    const r = await modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), cls).deps, v1, "Make coins appear twice as often");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.pickups[0]!.spawnEverySec).toBe(2);
    expect(samePlay(spec(v1), r.spec)).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect(cls.calls.map((c) => c.stage)).toEqual(["prompt", "spec"]);
  });

  it("at the limit it says so before any generation and keeps the version", async () => {
    const f = vi.fn<typeof fetch>();
    const r = await modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier({})).deps, withInterval(2), "Make coins appear twice as often");
    expect(!r.ok && r.kind).toBe("not_applied");
    expect(!r.ok && r.message).toMatch(/verschijnen al elke 2 seconden/);
    expect(f).not.toHaveBeenCalled();
    expect(pickupRateLimit(spec(withInterval(30)), { kind: "coin", direction: "less" })).toMatch(/elke 30 seconden/);
    expect(pickupRateEnvelope(spec(withInterval(3)), { kind: "coin", direction: "more" })!.spec.pickups[0]!.spawnEverySec).toBe(2);
  });

  it("the real classifier flagged 'players attack other players' as violence: the block stays, the message explains the missing mechanic", () => {
    const flagged = (text: string) =>
      blockedMessage(
        {
          decision: "BLOCK",
          stage: "prompt",
          reasons: [{ ruleId: "classifier.signals", code: "REAL_WORLD_TARGETING", decision: "BLOCK", detail: "real_world_violence" }],
        } as never,
        text,
      );
    expect(flagged(FOOD_NL)).toEqual({ kind: "blocked", message: PLAYER_VS_PLAYER_MESSAGE });
    // Anything tied to real people or places keeps the general message.
    expect(flagged("Players attack the other players at my school").message).toBe(MESSAGES.blocked);
    expect(flagged("Make a game where I shoot everyone at my school").message).toBe(MESSAGES.blocked);
    expect(flagged("Shoot the other kids in my class").message).toBe(MESSAGES.blocked);
  });
});

describe("suggested changes are exact edits, verified to change the game", () => {
  const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 8192 };

  it("change requests without an exact alternative get no suggestion", () => {
    const stop = unsupportedRequest("Let the players attack each other", "modify")!;
    expect(stop.suggestion).toBeNull();
    expect(stop.message).not.toMatch(/Een wijziging die wel werkt/);
  });

  it.each([
    ["Add speed and shield pickups", ["speed", "shield"]],
    ["Add shield pickups", ["shield"]],
    ["Voeg snelheids- en schildbonussen toe", ["speed", "shield"]],
  ] as const)("adds pickups exactly: %s", async (text, kinds) => {
    expect(pickupAddEdit(text)).toEqual(kinds);
    const f = vi.fn<typeof fetch>();
    const v1 = candyCollector();
    const r = await modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier({})).deps, v1, text);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.pickups.map((p) => p.kind)).toEqual(["coin", ...kinds]);
    expect(f).not.toHaveBeenCalled();
  });

  it("'Make coins appear less often' changes how the round plays: fewer coins on the field early on", async () => {
    const f = vi.fn<typeof fetch>();
    const v1 = candyCollector(); // a coin every 2 s
    const r = await modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier({})).deps, v1, "Make coins appear less often");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const onField = (s: GameSpec, seconds: number) => {
      const w = createWorld(s);
      for (let t = 0; t < 60 * (s.round.countdownSec + seconds); t++) step(w, []);
      return w.pickups.length;
    };
    expect(r.spec.pickups[0]!.spawnEverySec).toBe(4);
    expect(onField(spec(v1), 7)).toBeGreaterThan(onField(r.spec, 7));
  });
});

describe("the simpler games PromptPlay suggests are built exactly and contain what they promise", () => {
  const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 8192 };
  it.each([TRADE_NL, TRADE_EN, FOOD_NL.replace(/ Spelers kunnen andere spelers aanvallen\./u, ""), FOOD_NO_ATTACK_NL, "A trading game with 2 rivals and moving coins, with enemies and falling food"])(
    "suggestion for: %s",
    async (prompt) => {
      const suggestion = unsupportedRequest(prompt, "create")!.suggestion!;
      expect(suggestedGame(suggestion)).not.toBeNull();
      const f = vi.fn<typeof fetch>();
      const r = await createGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier({})).deps, suggestion);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.missing).toEqual([]);
      expect(f).not.toHaveBeenCalled();
    },
  );

  it("recognises only the fixed suggestion shape", () => {
    expect(suggestedGame("A coin race against 3 bots. Most coins in 5 minutes wins.")).toEqual({ bots: 3, seconds: 300, falling: false, pickups: false, enemies: false });
    expect(suggestedGame("A coin race against 3 bots. Most coins in 5 minutes wins. And make the title rude")).toBeNull();
    expect(suggestedGame("A coin race against 9 bots. Most coins in 5 minutes wins.")).toBeNull();
    expect(suggestedGame("A coin race. Most coins in 10 minutes wins.")).toBeNull();
  });
});

describe("exact edits change only their own rule (review before merge)", () => {
  const games: [string, GameSpec][] = [["candy", spec(candyCollector())], ...Object.entries(EXAMPLE_SPECS).map(([k, v]) => [k, spec(v)] as [string, GameSpec])];

  it.each(games)("pickup frequency touches only spawnEverySec of that pickup: %s", (_, g) => {
    for (const kind of ["coin", "speed", "shield"] as const) {
      for (const direction of ["more", "less"] as const) {
        const out = pickupRateEnvelope(g, { kind, direction });
        if (!out) continue;
        const i = g.pickups.findIndex((p) => p.kind === kind);
        expect(diffPaths(g, out.spec)).toEqual([`pickups.${i}.spawnEverySec`]);
        expect(out.changedPaths).toEqual([`pickups.${i}.spawnEverySec`]);
      }
    }
  });

  it.each(games)("adding pickups only appends them; existing pickups and every other rule stay: %s", (_, g) => {
    const out = pickupAddEnvelope(g, ["speed", "shield"]);
    if (!out) return;
    expect(diffPaths(g, out.spec)).toEqual(["pickups"]);
    expect(out.spec.pickups.slice(0, g.pickups.length)).toEqual(g.pickups);
    expect({ ...out.spec, pickups: null }).toEqual({ ...g, pickups: null });
  });

  it.each(games)("play time touches only the timer fields and the matching description: %s", (_, g) => {
    const out = durationEditEnvelope(g, 90);
    if (!out) return;
    for (const p of diffPaths(g, out.spec)) expect(["round.maxDurationSec", "winCondition.seconds", "meta.description"]).toContain(p);
  });

  it("adding pickups that are already there is explained before generating, without a model call", async () => {
    const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 8192 };
    const f = vi.fn<typeof fetch>();
    const g = candyCollector();
    g.pickups.push({ kind: "speed", spawnEverySec: 8, max: 1 }, { kind: "shield", spawnEverySec: 12, max: 1 });
    const r = await modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier({})).deps, g, "Add speed and shield pickups");
    expect(!r.ok && r.kind).toBe("not_applied");
    expect(!r.ok && r.message).toMatch(/heeft die bonussen al/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("scope check does not stop ordinary requests (review of PR #82)", () => {
  it.each([
    "Verzamel munten terwijl je beweegt en ontwijk de vijanden",
    "Collect coins and move in every direction to avoid the enemies",
    "Pak zoveel mogelijk muntjes, beweeg met de pijltjestoetsen",
    "Een spel waar je eten verzamelt in de markt",
    "Een spel in de supermarkt waar je boodschappen verzamelt",
    "Make the price of losing higher: only 1 life",
    "Ontsnap uit een neon doolhof en ontwijk de drones",
  ])("lets through: %s", (text) => {
    expect(unsupportedRequest(text, "create")).toBeNull();
    expect(unsupportedRequest(text, "modify")).toBeNull();
  });

  // Moving coins are supported since the second playtest (29 Nov): see tests/pipeline/tester-playtest-2.test.ts.
  it("no longer stops moving coins", () => {
    for (const text of [MOVING_NL, MOVING_EN, "Moving coins that fly around"]) expect(unsupportedRequest(text, "modify")).toBeNull();
  });

  it.each([TRADE_NL, TRADE_EN, "Een spel met kopen en verkopen op de markt"])(
    "still stops: %s",
    (text) => {
      expect(unsupportedRequest(text, "modify")).not.toBeNull();
    },
  );
});
