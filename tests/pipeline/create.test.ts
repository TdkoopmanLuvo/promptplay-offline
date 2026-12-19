import { describe, expect, it } from "vitest";
import { InterpreterError } from "@/ai/types";
import { createGame } from "@/pipeline/run";
import { deps, envelope, FakeClassifier, FakeInterpreter, golden } from "./fakes";

const PROMPT = "Create a survival game for me and 3 bots where the floor reshuffles every 20 seconds";

describe("create: prompt → valid GameSpec", () => {
  it("runs the full pipeline and returns a playable, validated game", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const cls = new FakeClassifier();
    const { deps: d, progress, audit } = deps(ai, cls);
    const r = await createGame(d, PROMPT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.meta.title).toBe("Floor Frenzy");
    expect(r.summary).toContain("floor");
    expect(r.assumptions).toEqual(["You play against 3 bots."]);
    expect(progress).toEqual(["checking_request", "generating", "validating", "testing", "done"]);
    expect(r.stats.decisions).toEqual(["prompt:ALLOW", "spec:ALLOW", "age_eligibility:ALLOW"]);
    expect(r.stats.aiCalls).toBe(1);
    expect(cls.calls.map((c) => c.stage)).toEqual(["prompt", "spec"]);
    // The spec-stage classifier sees the creator text and AI-visible text.
    expect(cls.calls[1]!.texts.map((t) => t.path)).toEqual(expect.arrayContaining(["meta.title", "meta.description", "envelope.summary"]));
    // Audit holds no raw prompt.
    expect(JSON.stringify(audit.events)).not.toContain("survival game");
  });

  it("surfaces unsupported requests", async () => {
    const unsupported = [{ request: "online multiplayer", substitution: "you plus 3 bots on this device" }, { request: "shooting", substitution: null }];
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"), { unsupported })]);
    const r = await createGame(deps(ai).deps, "online multiplayer game where you shoot lasers and the floor changes");
    expect(r.ok && r.unsupported).toEqual(unsupported);
  });

  it("rejects empty and overlong prompts without calling anything", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const cls = new FakeClassifier();
    for (const p of ["   ", "x".repeat(601)]) {
      const r = await createGame(deps(ai, cls).deps, p);
      expect(r.ok || r.kind).toBe("invalid_request");
    }
    expect(ai.calls).toHaveLength(0);
    expect(cls.calls).toHaveLength(0);
  });
});

describe("create: prompt safety runs before generation", () => {
  it("a classifier-blocked prompt never calls the generation model", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const r = await createGame(deps(ai).deps, "Make a game where I shoot everyone at my school");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.kind).toBe("blocked");
    expect(r.message).not.toMatch(/rule|classifier|policy|targeting/i);
    expect(ai.calls).toHaveLength(0);
    expect(r.stats.decisions).toEqual(["prompt:BLOCK"]);
  });

  it("contact details in the prompt are blocked by the scanners without calling the classifier or generator", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const cls = new FakeClassifier();
    const r = await createGame(deps(ai, cls).deps, "call the game 'text me 555 123 4567'");
    expect(r.ok || r.kind).toBe("blocked");
    expect(ai.calls).toHaveLength(0);
    expect(cls.calls).toHaveLength(0);
  });

  it("classifier unavailable at prompt stage fails closed (no generation)", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const r = await createGame(deps(ai, new FakeClassifier({}, "always")).deps, PROMPT);
    expect(r.ok || r.kind).toBe("safety_unavailable");
    expect(ai.calls).toHaveLength(0);
  });

  it("the abuse boundary is consulted first", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const cls = new FakeClassifier();
    const abuse = { checkGeneration: async () => ({ allowed: false as const, reason: "RATE_LIMITED" as const }), recordOutcome: () => {} };
    const r = await createGame(deps(ai, cls, { abuse }).deps, PROMPT);
    expect(r.ok || r.kind).toBe("rate_limited");
    expect(cls.calls).toHaveLength(0);
    expect(ai.calls).toHaveLength(0);
  });
});

describe("create: generated specs go through safety", () => {
  it("contact info in generated text is repaired, never shipped", async () => {
    const bad = golden("floor-frenzy");
    bad.meta.description = "Join our discord for more!";
    const ai = new FakeInterpreter([envelope(bad), envelope(golden("floor-frenzy"))]);
    const r = await createGame(deps(ai).deps, PROMPT);
    expect(r.ok).toBe(true);
    expect(r.stats.repairs).toBe(1);
    const repair = ai.calls[1]!.repair!;
    expect(repair.problems.join(" ")).toMatch(/meta\.description.*contact|links/);
  });

  it("a classifier flag on generated text blocks without repair", async () => {
    const bad = golden("floor-frenzy");
    bad.meta.title = "School Floor Escape";
    const ai = new FakeInterpreter([envelope(bad)]);
    const r = await createGame(deps(ai).deps, PROMPT);
    expect(r.ok || r.kind).toBe("blocked");
    expect(ai.calls).toHaveLength(1);
  });

  it("classifier unavailable at spec stage ⇒ REQUIRE_REVIEW ⇒ not playable", async () => {
    const ai = new FakeInterpreter([envelope(golden("floor-frenzy"))]);
    const r = await createGame(deps(ai, new FakeClassifier({}, "spec")).deps, PROMPT);
    expect(r.ok || r.kind).toBe("safety_unavailable");
    expect(r.stats.decisions).toContain("spec:REQUIRE_REVIEW");
  });

  it("an AI refusal stops generation (advisory) and nothing is playable", async () => {
    for (const script of [[envelope(null, { declined: true, declineReason: "Let's make a kinder game!" })], [new InterpreterError("refusal")]]) {
      const ai = new FakeInterpreter(script);
      const r = await createGame(deps(ai).deps, PROMPT);
      expect(r.ok || r.kind).toBe("declined");
      // Asked exactly twice: a second refusal is final.
      expect(ai.calls).toHaveLength(2);
    }
  });

  it("a single refusal of a checked idea is asked once more, unchanged", async () => {
    const ai = new FakeInterpreter([envelope(null, { declined: true, declineReason: "no" }), envelope(golden("floor-frenzy"))]);
    const r = await createGame(deps(ai).deps, PROMPT);
    expect(r.ok).toBe(true);
    expect(ai.calls).toHaveLength(2);
    expect(ai.calls[1]!.repair).toBeUndefined();
    expect(r.stats.repairReasons).toContain("model refusal: asked once more");
  });
});

describe("create: invalid or unplayable output is repaired or rejected", () => {
  it("invalid structured output is repaired", async () => {
    const bad = golden("floor-frenzy");
    bad.arena.width = 100;
    const ai = new FakeInterpreter([envelope(bad), envelope(golden("floor-frenzy"))]);
    const r = await createGame(deps(ai).deps, PROMPT);
    expect(r.ok).toBe(true);
    expect(ai.calls[1]!.repair!.problems.join(" ")).toContain("spec.arena.width");
  });

  it("malformed JSON is repaired", async () => {
    const ai = new FakeInterpreter([new InterpreterError("invalid_json"), envelope(golden("coin-rush"))]);
    const r = await createGame(deps(ai).deps, PROMPT);
    expect(r.ok).toBe(true);
    expect(r.stats.aiCalls).toBe(2);
  });

  it("persistently invalid output ends in repair exhaustion after 3 calls", async () => {
    const bad = golden("floor-frenzy");
    bad.players.count = 9;
    const ai = new FakeInterpreter([envelope(bad)]);
    const r = await createGame(deps(ai).deps, PROMPT);
    expect(r.ok || r.kind).toBe("repair_exhausted");
    expect(ai.calls).toHaveLength(3);
  });

  it("semantic errors are repaired", async () => {
    const bad = golden("floor-frenzy");
    bad.players.count = 1;
    bad.players.controllers = ["human"];
    const ai = new FakeInterpreter([envelope(bad), envelope(golden("floor-frenzy"))]);
    const r = await createGame(deps(ai).deps, PROMPT);
    expect(r.ok).toBe(true);
    expect(ai.calls[1]!.repair!.problems.join(" ")).toContain("last_alive");
  });

  it("a controllers list that does not match the player count is fitted without a repair round", async () => {
    const bad = golden("floor-frenzy");
    bad.players.controllers = ["human"];
    const ai = new FakeInterpreter([envelope(bad)]);
    const r = await createGame(deps(ai).deps, PROMPT);
    expect(r.ok).toBe(true);
    expect(ai.calls).toHaveLength(1);
  });

  it("an unplayable game is repaired via playtest feedback, or rejected", async () => {
    const brutal = golden("floor-frenzy");
    brutal.players.abilities = [];
    brutal.events = [{ trigger: { every: 3 }, warningSec: 0, action: { kind: "floor.reshuffle", pattern: "random", safeFraction: 0.2 } }];
    // No interval in this prompt: a named interval ("every 20 seconds") would already be applied by intent alignment.
    const prompt = "Create a survival game for me and 3 bots where the floor reshuffles";
    const fixed = await createGame(deps(new FakeInterpreter([envelope(brutal), envelope(golden("floor-frenzy"))])).deps, prompt);
    expect(fixed.ok).toBe(true);
    expect(fixed.stats.repairs).toBe(1);
    const never = await createGame(deps(new FakeInterpreter([envelope(brutal)])).deps, prompt);
    expect(never.ok || never.kind).toBe("repair_exhausted");
  });

  it("applies the floor interval the person named, even when the model picked another", async () => {
    const hasty = golden("floor-frenzy");
    hasty.events = [{ trigger: { every: 3 }, warningSec: 0, action: { kind: "floor.reshuffle", pattern: "random", safeFraction: 0.2 } }];
    const r = await createGame(deps(new FakeInterpreter([envelope(hasty)])).deps, PROMPT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.events.some((e) => "every" in e.trigger && e.trigger.every === 20)).toBe(true);
  });

  it("API failure and timeout are reported, not crashed", async () => {
    for (const kind of ["api", "rate_limited", "auth", "not_configured"] as const) {
      const r = await createGame(deps(new FakeInterpreter([new InterpreterError(kind)])).deps, PROMPT);
      expect(r.ok || r.kind).toBe("ai_unavailable");
    }
    // A slow model is reported as slow, not as unavailable (and never as "not supported").
    const slow = await createGame(deps(new FakeInterpreter([new InterpreterError("timeout")])).deps, PROMPT);
    expect(slow.ok || slow.kind).toBe("timed_out");
  });
});

describe("diagnostics", () => {
  it("records validator repair reasons (no user text) in run stats", async () => {
    const bad = golden("floor-frenzy");
    bad.arena.width = 100;
    const r = await createGame(deps(new FakeInterpreter([envelope(bad), envelope(golden("floor-frenzy"))])).deps, "A floor game with a secret phrase xyzzy");
    expect(r.stats.repairReasons.join(" ")).toContain("spec.arena.width");
    expect(JSON.stringify(r.stats)).not.toContain("xyzzy");
  });
});
