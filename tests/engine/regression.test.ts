import { describe, expect, it } from "vitest";
import { createWorld, hashWorld, step } from "@/engine";
import { REGRESSION_SPECS } from "./regression-fixtures";

/**
 * Simulation fingerprints recorded with the Milestone 3 engine (commit ce215ea)
 * and, for the m4-* specs, the Milestone 4 engine (commit 625db44). Existing GameSpecs must simulate
 * bit-for-bit identically: same floor, positions, hazards, pickups and RNG state.
 */
const FROZEN: Record<string, string[]> = {"floor-frenzy":["b0b09ed2","3ba89807","c31df437","bdb6b16b"],"coin-rush":["e1faa988","e96e0ec9","ec0e5ce8","d257e4c3"],"sweeper-survival":["88e3391f","26713f48","ea635da5","ea635da5"],"spawn-and-speed":["f35004d3","69cee94d","e7bfbd18","efb50161"],"reshuffle-islands":["a122b19c","a122b19c","a122b19c","a122b19c"],"collapse-stripes":["b6a7b519","3b748e70","6a405942","6a405942"],
  // Recorded with the Milestone 4 engine (commit 625db44): runtime modifiers + state triggers.
  "m4-modifiers": ["7cc92f9b","1a9de070","d89822fb","a49ec88d"],
  "m4-state-triggers": ["6bd02b39","6b377794","6b377794","6b377794"]};

describe("backward compatibility: existing specs simulate identically", () => {
  for (const [name, make] of Object.entries(REGRESSION_SPECS)) {
    it(name, () => {
      const spec = make();
      const w = createWorld(spec, { controllers: spec.players.controllers.map(() => "bot") });
      const hashes: string[] = [];
      for (let t = 1; t <= 4800; t++) {
        step(w);
        if (t % 1200 === 0) hashes.push(hashWorld(w));
      }
      expect(hashes).toEqual(FROZEN[name]);
    });
  }
});
