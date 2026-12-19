import { describe, expect, it } from "vitest";
import { InterpreterError } from "@/ai/types";
import { checkChangedPaths, diffPaths } from "@/pipeline/diff";
import { modifyGame } from "@/pipeline/run";
import { parseGameSpec } from "@/spec/schema";
import { deps, envelope, FakeClassifier, FakeInterpreter, golden } from "./fakes";

const current = () => golden("floor-frenzy");

function changed(fn: (s: Record<string, any>) => void) {
  const s = current();
  fn(s);
  return s;
}

describe("diff and changedPaths contract", () => {
  it("diffs leaf paths, and whole arrays when their length changes", () => {
    const a = current();
    const b = changed((s) => {
      s.events[0].trigger.every = 10;
      s.hazards.push({ kind: "roamer", speed: 2, count: 1 });
    });
    expect(diffPaths(a, b)).toEqual(["events.0.trigger.every", "hazards"]);
  });

  it("declared ancestors cover descendants; seed and specVersion are never declarable", () => {
    const a = current();
    const b = changed((s) => (s.events[0].trigger.every = 10));
    expect(checkChangedPaths(a, b, ["events"]).ok).toBe(true);
    expect(checkChangedPaths(a, b, ["events.0.trigger.every"]).ok).toBe(true);
    expect(checkChangedPaths(a, b, ["players"]).undeclared).toEqual(["events.0.trigger.every"]);
    expect(checkChangedPaths(a, changed((s) => (s.seed = 1)), ["seed"]).invalidDeclarations).toEqual(["seed"]);
  });
});

describe("modify: only permitted paths change", () => {
  it("applies a scoped change and describes it", async () => {
    const next = changed((s) => (s.events[0].trigger.every = 10));
    const ai = new FakeInterpreter([envelope(next, { changedPaths: ["events.0.trigger.every"], summary: "The floor now changes every 10 seconds." })]);
    const r = await modifyGame(deps(ai).deps, current(), "Make the floor disappear every 10 seconds");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.events[0]!.trigger).toEqual({ every: 10 });
    expect(r.changes.join(" ")).toMatch(/elke 10 s/);
    expect(ai.calls[0]!.mode).toBe("modify");
  });

  it("undeclared changes are rejected and retried", async () => {
    const sneaky = changed((s) => {
      s.events[0].trigger.every = 10;
      s.arena.theme = "lava";
    });
    const honest = changed((s) => (s.events[0].trigger.every = 10));
    const ai = new FakeInterpreter([envelope(sneaky, { changedPaths: ["events.0.trigger.every"] }), envelope(honest, { changedPaths: ["events.0.trigger.every"] })]);
    const r = await modifyGame(deps(ai).deps, current(), "Make the floor disappear every 10 seconds");
    expect(r.ok).toBe(true);
    expect(ai.calls[1]!.repair!.problems.join(" ")).toContain('"arena.theme"');
    if (r.ok) expect(r.spec.arena.theme).toBe("neon");
  });

  it("persistent undeclared changes end in rejection, and seed changes are never accepted", async () => {
    const sneaky = changed((s) => (s.arena.theme = "lava"));
    const r1 = await modifyGame(deps(new FakeInterpreter([envelope(sneaky, { changedPaths: [] })])).deps, current(), "Give players two lives");
    expect(r1.ok || r1.kind).toBe("repair_exhausted");
    const reseeded = changed((s) => (s.seed = 42));
    const r2 = await modifyGame(deps(new FakeInterpreter([envelope(reseeded, { changedPaths: ["seed"] })])).deps, current(), "Shuffle it up");
    expect(r2.ok || r2.kind).toBe("repair_exhausted");
  });

  it("the complete resulting game is safety-checked: a safe game cannot become unsafe", async () => {
    // Text-level: contact info introduced by a modification is repaired or rejected, never shipped.
    const contact = changed((s) => (s.meta.title = "add me on insta"));
    const r1 = await modifyGame(deps(new FakeInterpreter([envelope(contact, { changedPaths: ["meta.title"] })])).deps, current(), "Rename it");
    expect(r1.ok).toBe(false);
    // Semantic-level: a classifier flag on the new game blocks it (no repair).
    const targeted = changed((s) => (s.meta.description = "Escape from Lincoln High School before the floor goes!"));
    const ai = new FakeInterpreter([envelope(targeted, { changedPaths: ["meta.description"] })]);
    const r2 = await modifyGame(deps(ai).deps, current(), "Change the description");
    expect(r2.ok || r2.kind).toBe("blocked");
    expect(ai.calls).toHaveLength(1);
  });

  it("an unsafe change request never reaches the generator", async () => {
    const ai = new FakeInterpreter([envelope(current())]);
    const r = await modifyGame(deps(ai).deps, current(), "add a mystery box you can buy");
    expect(r.ok || r.kind).toBe("blocked");
    expect(ai.calls).toHaveLength(0);
  });

  it("a tampered or invalid current game is rejected before any AI call", async () => {
    const cls = new FakeClassifier();
    const ai = new FakeInterpreter([envelope(current())]);
    const tampered = changed((s) => (s.meta.title = "dm me on discord"));
    const invalid = changed((s) => (s.players.count = 99));
    for (const c of [tampered, invalid, null, "not a spec"]) {
      const r = await modifyGame(deps(ai, cls).deps, c, "Give players two lives");
      expect(r.ok || r.kind).toBe("invalid_current_game");
    }
    expect(ai.calls).toHaveLength(0);
    expect(cls.calls).toHaveLength(0);
  });

  it("AI failure returns an error and leaves the current game untouched", async () => {
    const before = current();
    const input = structuredClone(before);
    const r = await modifyGame(deps(new FakeInterpreter([new InterpreterError("api")])).deps, input, "Add a bouncing ball");
    expect(r.ok || r.kind).toBe("ai_unavailable");
    const slow = await modifyGame(deps(new FakeInterpreter([new InterpreterError("timeout")])).deps, input, "Add a bouncing ball");
    expect(slow.ok || slow.kind).toBe("timed_out");
    expect(input).toEqual(before);
    expect(parseGameSpec(input).ok).toBe(true);
  });
});

describe("modify: combat stats contract", () => {
  const blaster = () => golden("slime-blaster");

  it("'make the enemies slower but give them more health' changes only enemy speed and health", async () => {
    const next = blaster();
    next.enemies[0].speed = 1.4;
    next.enemies[0].health = 2;
    next.enemies[1].speed = 1.1;
    next.enemies[1].health = 5;
    const declared = ["enemies.0.speed", "enemies.0.health", "enemies.1.speed", "enemies.1.health"];
    const ai = new FakeInterpreter([envelope(next, { changedPaths: declared })]);
    const r = await modifyGame(deps(ai).deps, blaster(), "Make the enemies slower but give them more health");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(diffPaths(blaster(), r.spec).sort()).toEqual([...declared].sort());
    expect(r.changes).toEqual(["Vijanden: snelheid 1.8 → 1.4, treffers 1 → 2", "Sterke vijanden: snelheid 1.4 → 1.1, treffers 3 → 5"]);
  });

  it("an undeclared change to the attack is rejected and retried", async () => {
    const sneaky = blaster();
    sneaky.enemies[0].speed = 1.4;
    sneaky.players.attack.damage = 5;
    const honest = blaster();
    honest.enemies[0].speed = 1.4;
    const ai = new FakeInterpreter([envelope(sneaky, { changedPaths: ["enemies.0.speed"] }), envelope(honest, { changedPaths: ["enemies.0.speed"] })]);
    const r = await modifyGame(deps(ai).deps, blaster(), "Make the enemies slower");
    expect(r.ok).toBe(true);
    expect(ai.calls[1]!.repair!.problems.join(" ")).toContain('"players.attack.damage"');
  });
});
