import { describe, expect, it } from "vitest";
import { modifyGame } from "@/pipeline/run";
import { missingRequestedEditEffects } from "@/pipeline/edit-effects";
import type { GameSpec } from "@/spec/schema";
import { deps, envelope, FakeInterpreter, golden } from "./fakes";

const base = () => golden("floor-frenzy");
const effects = (request: string, current: Record<string, any>, next: Record<string, any>) =>
  missingRequestedEditEffects(request, current as GameSpec, next as GameSpec);

describe("requested edit effects", () => {
  it.each(["Give players two lives", "Geef spelers twee levens", "Set lives to 2"])("rejects unrelated gameplay changes for %s", async (request) => {
    const current = base();
    const next = structuredClone(current);
    next.arena.theme = "candy";
    const ai = new FakeInterpreter([envelope(next, { changedPaths: ["arena.theme"] })]);
    const result = await modifyGame(deps(ai).deps, current, request);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("not_applied");
      expect(result.message).toContain("2 lives");
    }
    expect(current.players.lives).toBe(1);
  });

  it("accepts the requested two lives when the playable result actually contains them", async () => {
    const current = base();
    const next = structuredClone(current);
    next.players.lives = 2;
    const result = await modifyGame(deps(new FakeInterpreter([envelope(next, { changedPaths: ["players.lives"] })])).deps, current, "Give players two lives");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.spec.players.lives).toBe(2);
  });

  it("does not mistake a different recurring event for the requested floor interval", async () => {
    const current = base();
    const next = structuredClone(current);
    next.players.moveSpeed = 5;
    next.events.push({ trigger: { every: 10 }, warningSec: 0, action: { kind: "players.speed", multiplier: 1.1, durationSec: 5 } });
    const result = await modifyGame(deps(new FakeInterpreter([envelope(next, { changedPaths: ["players.moveSpeed", "events"] })])).deps, current, "Make the floor disappear every 10 seconds");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("not_applied");
    expect(current.events[0].trigger.every).toBe(20);
  });

  it("accepts a matching floor interval and leaves unrelated requests alone", async () => {
    const current = base();
    const next = structuredClone(current);
    next.events[0].trigger.every = 10;
    const result = await modifyGame(deps(new FakeInterpreter([envelope(next, { changedPaths: ["events.0.trigger.every"] })])).deps, current, "Make the floor disappear every 10 seconds");
    expect(result.ok).toBe(true);
    if (result.ok) expect(missingRequestedEditEffects("Make it harder", current as GameSpec, result.spec)).toEqual([]);
  });

  it("rejects unrelated changes when the requested lives or floor interval were already present", () => {
    const current = base();
    current.players.lives = 2;
    current.events[0].trigger.every = 10;
    const next = structuredClone(current);
    next.arena.theme = "candy";
    expect(effects("Give players two lives", current, next)).toContain("2 lives");
    expect(effects("Make the floor disappear every 10 seconds", current, next)).toContain("floor event every 10 seconds");
  });

  it("verifies an exact playing time rather than accepting a theme change", async () => {
    const current = base();
    const next = structuredClone(current);
    next.arena.theme = "candy";
    const result = await modifyGame(deps(new FakeInterpreter([envelope(next, { changedPaths: ["arena.theme"] })])).deps, current, "Make the game last 90 seconds");
    expect(!result.ok && result.kind).toBe("not_applied");
    expect(effects("Make the game last 90 seconds", current, next)).toContain("90 seconds of play");
    next.round.maxDurationSec = 90;
    expect(effects("Make the game last 90 seconds", current, next)).toEqual([]);
  });

  it("checks the requested direction of player speed", async () => {
    const current = base();
    const wrong = structuredClone(current);
    wrong.players.moveSpeed = 3;
    const result = await modifyGame(deps(new FakeInterpreter([envelope(wrong, { changedPaths: ["players.moveSpeed"] })])).deps, current, "Make the player move faster");
    expect(!result.ok && result.kind).toBe("not_applied");
    const correct = structuredClone(current);
    correct.players.moveSpeed = 5;
    expect(effects("Make the player move faster", current, correct)).toEqual([]);
  });
});
