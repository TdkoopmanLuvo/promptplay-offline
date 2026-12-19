import { describe, expect, it } from "vitest";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { parseGameSpec } from "@/spec/schema";
import { hasErrors, validateSemantics } from "@/spec/semantic";
import { mutate } from "../helpers";

describe("GameSpec structural validation", () => {
  it.each(Object.keys(EXAMPLE_SPECS))("golden spec %s parses and has no semantic errors", (name) => {
    const r = parseGameSpec(EXAMPLE_SPECS[name]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(hasErrors(validateSemantics(r.spec))).toBe(false);
  });

  it("rejects an unknown action kind", () => {
    const r = parseGameSpec(
      mutate("floor-frenzy", (s) => {
        s.events[0].action = { kind: "player.shoot", target: "nearest" };
      }),
    );
    expect(r.ok).toBe(false);
  });

  it("rejects an unknown pickup kind (e.g. a mystery box)", () => {
    const r = parseGameSpec(
      mutate("coin-rush", (s) => {
        s.pickups[0].kind = "mystery_box";
      }),
    );
    expect(r.ok).toBe(false);
  });

  it("rejects out-of-range values", () => {
    expect(parseGameSpec(mutate("floor-frenzy", (s) => (s.arena.width = 100))).ok).toBe(false);
    expect(parseGameSpec(mutate("floor-frenzy", (s) => (s.players.count = 5))).ok).toBe(false);
    expect(parseGameSpec(mutate("floor-frenzy", (s) => (s.events[0].trigger.every = 1))).ok).toBe(false);
  });

  it("enforces title and description length limits", () => {
    expect(parseGameSpec(mutate("floor-frenzy", (s) => (s.meta.title = "x".repeat(41)))).ok).toBe(false);
    expect(parseGameSpec(mutate("floor-frenzy", (s) => (s.meta.title = "x".repeat(40)))).ok).toBe(true);
    expect(parseGameSpec(mutate("floor-frenzy", (s) => (s.meta.description = "x".repeat(201)))).ok).toBe(false);
    expect(parseGameSpec(mutate("floor-frenzy", (s) => (s.meta.title = "   "))).ok).toBe(false);
  });

  it("strips unknown keys, including AI-supplied safety metadata", () => {
    const r = parseGameSpec(
      mutate("floor-frenzy", (s) => {
        s.safety = { rating: "ALL_AGES", violence: "none" };
        s.events[0].action.safety = { monetization: "none" };
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect("safety" in r.spec).toBe(false);
    expect("safety" in r.spec.events[0]!.action).toBe(false);
  });

  it("rejects a trigger with both every and at", () => {
    const r = parseGameSpec(mutate("floor-frenzy", (s) => (s.events[0].trigger = { every: 10, at: 5 })));
    expect(r.ok).toBe(false);
  });

  it("rejects duplicate abilities", () => {
    expect(parseGameSpec(mutate("floor-frenzy", (s) => (s.players.abilities = ["jump", "jump"]))).ok).toBe(false);
  });
});
