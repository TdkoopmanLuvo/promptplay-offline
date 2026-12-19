import { describe, expect, it } from "vitest";
import { createWorld } from "@/engine/world";
import { mazeFloor, spawnPoints } from "@/engine/floor";
import { makeRng } from "@/engine/rng";
import { playtest } from "@/engine/playtest";
import { locallyValidSpec } from "@/pipeline/local-check";
import { parseGameSpec } from "@/spec/schema";
import { validateSemantics } from "@/spec/semantic";
import { goalText } from "@/spec/describe";
import doolhof from "@/spec/examples/doolhof.json";
import coinRush from "@/spec/examples/coin-rush.json";

/** Tiles reachable from `start` over solid floor (4-neighbour). */
function reachable(floor: Uint8Array, width: number, height: number, start: number): Set<number> {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.pop()!;
    const x = cur % width;
    const y = Math.floor(cur / width);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx!;
      const ny = y + dy!;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const n = ny * width + nx;
      if (floor[n] === 1 && !seen.has(n)) { seen.add(n); queue.push(n); }
    }
  }
  return seen;
}

describe("Ontsnappen (reach_exit)", () => {
  it("every arena size and seed gives a maze where all four spawns reach the exit", () => {
    for (let width = 8; width <= 24; width++) {
      for (let height = 8; height <= 24; height += 3) {
        for (let seed = 1; seed <= 6; seed++) {
          const { floor, exit } = mazeFloor(width, height, makeRng(seed * 977 + width));
          expect(floor[exit]).toBe(1);
          const fromExit = reachable(floor, width, height, exit);
          for (const p of spawnPoints(width, height)) {
            const s = Math.floor(p.y) * width + Math.floor(p.x);
            expect(fromExit.has(s), `${width}x${height} seed ${seed} spawn ${p.x},${p.y}`).toBe(true);
          }
        }
      }
    }
  });

  it("is deterministic and leaves other games untouched", () => {
    const spec = parseGameSpec(doolhof);
    expect(spec.ok).toBe(true);
    if (!spec.ok) return;
    const a = createWorld(spec.spec);
    const b = createWorld(spec.spec);
    expect(Array.from(a.floor)).toEqual(Array.from(b.floor));
    expect(a.exitTile).toBe(b.exitTile);
    const coin = parseGameSpec(coinRush);
    if (!coin.ok) throw new Error("coin-rush must parse");
    expect(createWorld(coin.spec).exitTile).toBe(-1);
  });

  it("the example passes the Studio's validation and the bot playtest, and bots reach the exit", () => {
    const spec = locallyValidSpec(doolhof);
    expect(spec).not.toBeNull();
    const report = playtest(spec!);
    expect(report.issues).toEqual([]);
    expect(report.rounds.filter((r) => r.reason === "reached_exit").length).toBeGreaterThanOrEqual(9);
    expect(goalText(spec!)).toMatch(/uitgang|exit/u);
  }, 60_000);

  it("floor events and weak ice are refused in an escape game", () => {
    const base = parseGameSpec(doolhof);
    if (!base.ok) throw new Error("doolhof must parse");
    const withCollapse = { ...base.spec, events: [{ trigger: { every: 15 }, warningSec: 2, action: { kind: "floor.collapse" as const, pattern: "random" as const, fraction: 0.1 } }] };
    expect(validateSemantics(withCollapse).map((i) => i.code)).toContain("EXIT_MAZE_FLOOR_FIXED");
    const withIce = { ...base.spec, arena: { ...base.spec.arena, weakIce: { tiles: 5, crossings: 3 } } };
    expect(validateSemantics(withIce).map((i) => i.code)).toContain("EXIT_MAZE_FLOOR_FIXED");
  });
});

describe("Ontsnappen: requests", () => {
  it("a maze with an exit is no longer refused before generation; a key still is", async () => {
    const { unsupportedRequest } = await import("@/pipeline/scope");
    expect(unsupportedRequest("Maak een doolhof waar ik de uitgang bereik.", "create")).toBeNull();
    expect(unsupportedRequest("Verzamel de sleutel en ren naar de uitgang", "create")).not.toBeNull();
  });
});

describe("Ontsnappen: the game plan route (local AI)", () => {
  it("maze and exit ideas get the escape goal; getting away from drones does not", async () => {
    const { planFacts } = await import("@/ai/luvo/game-plan");
    expect(planFacts("Maak een doolhof waar ik de uitgang moet vinden.").goal).toBe("escape");
    expect(planFacts("Make a maze game where I reach the exit.").goal).toBe("escape");
    expect(planFacts("Ontsnap uit een doolhof boven de lava.").goal).toBe("escape");
    expect(planFacts("Ontsnap aan de drones en overleef 45 seconden.").goal).toBe("survive");
  });

  it("an escape plan compiles to a valid, playable maze game", async () => {
    const { compilePlan, planFacts } = await import("@/ai/luvo/game-plan");
    for (const [idea, hazard] of [["Maak een doolhof waar ik binnen 60 seconden de uitgang moet vinden.", "none"], ["Ontsnap uit een doolhof en ontwijk een rollend rotsblok, met twee bots.", "roamer"]] as const) {
      for (let k = 0; k < 4; k++) {
        const r = compilePlan({ title: "Doolhof", theme: "lava", goal: "escape", hazard, enemies: "none", floor: "collapse", boosts: false }, planFacts(idea), { rnd: (n) => (k * 7) % n });
        expect(r.spec.winCondition.type).toBe("reach_exit");
        expect(r.spec.events).toEqual([]);
        const spec = locallyValidSpec(r.spec);
        expect(spec, idea).not.toBeNull();
        expect(playtest(spec!).issues, idea).toEqual([]);
      }
    }
  }, 120_000);
});
