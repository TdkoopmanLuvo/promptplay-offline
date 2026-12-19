import { describe, expect, it } from "vitest";
import { COIN_TARGET_MESSAGE, requestsCoinTarget } from "@/pipeline/coin-target";
import { createGame, modifyGame } from "@/pipeline/run";
import { deps, envelope, FakeClassifier, FakeInterpreter, golden } from "./fakes";

describe("unsupported coin targets", () => {
  it.each([
    "Make a game where I collect 10 coins. No enemies.",
    "Maak een spel waarin je tien munten verzamelt. Zonder vijanden.",
    "Laat de speler 12 muntjes verzamelen.",
    "Pick up exactly 20 coins to win",
    "Win after collecting 10 coins",
    "Win when you have collected 10 coins",
    "De speler verzamelt tien munten",
    "Collect １０ coins",
    "Change the goal to 10 coins",
    "Verander het doel naar tien munten",
  ])("explains the engine limit before generation: %s", async (prompt) => {
    const ai = new FakeInterpreter([envelope(golden("coin-rush"))]);
    const cls = new FakeClassifier();
    const r = await createGame(deps(ai, cls).deps, prompt);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.kind).toBe("invalid_request");
    expect(r.message).toBe(COIN_TARGET_MESSAGE);
    expect(r.stats.aiCalls).toBe(0);
    expect(ai.calls).toHaveLength(0);
    expect(cls.calls.map(c => c.stage)).toEqual(["prompt"]);
    expect(r.stats.decisions).toEqual(["prompt:ALLOW"]);
  });

  it.each([
    "Collect as many coins as possible in 60 seconds",
    "Verzamel zoveel mogelijk munten in 60 seconden",
    "Place 10 coins in the arena",
    "Make the player move 10 percent faster",
    "Do not collect 10 coins",
    "Don't collect ten coins",
    "Niet tien munten verzamelen",
    "Geen tien munten verzamelen",
  ])("does not infer a target from unrelated or immediately negated text: %s", (prompt) => {
    expect(requestsCoinTarget(prompt)).toBe(false);
  });

  it("allows supported timed scoring through the complete pipeline", async () => {
    const ai = new FakeInterpreter([envelope(golden("coin-rush"))]);
    const r = await createGame(deps(ai).deps, "Collect as many coins as possible in 60 seconds");
    expect(r.ok).toBe(true);
    expect(ai.calls).toHaveLength(1);
    expect(r.stats.decisions).toEqual(["prompt:ALLOW", "spec:ALLOW", "age_eligibility:ALLOW"]);
  });

  it("preserves a safety block instead of replacing it with a capability message", async () => {
    const ai = new FakeInterpreter([envelope(golden("coin-rush"))]);
    const cls = new FakeClassifier({ bully: "bullying" });
    const r = await createGame(deps(ai, cls).deps, "Collect 10 coins and bully other people");
    expect(!r.ok && r.kind).toBe("blocked");
    expect(!r.ok && r.message).not.toBe(COIN_TARGET_MESSAGE);
    expect(ai.calls).toHaveLength(0);
  });

  it("fails closed when the prompt classifier is unavailable", async () => {
    const ai = new FakeInterpreter([envelope(golden("coin-rush"))]);
    const r = await createGame(deps(ai, new FakeClassifier({}, "always")).deps, "Collect 10 coins");
    expect(!r.ok && r.kind).toBe("safety_unavailable");
    expect(ai.calls).toHaveLength(0);
  });

  it("also protects modification without mutating the current game", async () => {
    const current = golden("coin-rush"), before = structuredClone(current);
    const ai = new FakeInterpreter([envelope(current)]);
    const r = await modifyGame(deps(ai).deps, current, "Change the goal to 10 coins");
    expect(!r.ok && r.message).toBe(COIN_TARGET_MESSAGE);
    expect(ai.calls).toHaveLength(0);
    expect(current).toEqual(before);
  });

  it("has no regex state shared across requests", () => {
    for (let i = 0; i < 4; i++) expect(requestsCoinTarget("collect 10 coins")).toBe(true);
  });
});
