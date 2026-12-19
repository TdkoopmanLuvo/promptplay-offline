import { describe, expect, it } from "vitest";
import { playtest } from "@/engine";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { example, specWith } from "../helpers";

describe("automated playtest", () => {
  it.each(Object.keys(EXAMPLE_SPECS))("golden spec %s passes", (name) => {
    const report = playtest(example(name));
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it("flags a brutal spec (instant floor wipe with no warning)", () => {
    const spec = specWith("floor-frenzy", (s) => {
      s.players.abilities = [];
      s.events = [
        { trigger: { every: 3 }, warningSec: 0, action: { kind: "floor.reshuffle", pattern: "random", safeFraction: 0.2 } },
      ];
    });
    const report = playtest(spec);
    expect(report.ok).toBe(false);
    expect(report.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["EARLY_ELIMINATIONS"]));
  });

  it("is deterministic", () => {
    const spec = example("coin-rush");
    expect(playtest(spec, { rounds: 4 })).toEqual(playtest(spec, { rounds: 4 }));
  });
});
