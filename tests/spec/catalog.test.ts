import { describe, expect, it } from "vitest";
import {
  ABILITY_KINDS,
  ACTION_KINDS,
  MODIFY_TARGETS,
  TRIGGER_KINDS,
  CATALOG,
  HAZARD_KINDS,
  PICKUP_KINDS,
  WIN_KINDS,
  getMechanic,
  mechanicId,
} from "@/mechanics/catalog";
import { RUNTIME_LIMITS, SCHEMA_ACTION_KINDS, SCHEMA_TRIGGER_KINDS, SCHEMA_WIN_KINDS } from "@/spec/schema";

describe("mechanic catalog", () => {
  it("has unique ids of the form category:kind", () => {
    const ids = CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of CATALOG) expect(e.id).toBe(`${e.category}:${e.kind}`);
  });

  it("every schema mechanic has a catalog entry with safety metadata", () => {
    const groups = [
      ["action", ACTION_KINDS],
      ["hazard", HAZARD_KINDS],
      ["pickup", PICKUP_KINDS],
      ["ability", ABILITY_KINDS],
      ["win", WIN_KINDS],
      ["modifier", MODIFY_TARGETS],
      ["trigger", TRIGGER_KINDS],
    ] as const;
    for (const [category, kinds] of groups) {
      for (const kind of kinds) {
        const m = getMechanic(mechanicId(category, kind));
        expect(m, `${category}:${kind}`).toBeDefined();
        expect(m!.safety).toBeDefined();
      }
    }
  });

  it("schema implements exactly the catalog's action and win kinds", () => {
    expect([...SCHEMA_ACTION_KINDS].sort()).toEqual([...ACTION_KINDS].sort());
    expect([...SCHEMA_WIN_KINDS].sort()).toEqual([...WIN_KINDS].sort());
    expect([...SCHEMA_TRIGGER_KINDS].sort()).toEqual([...TRIGGER_KINDS].sort());
    expect(Object.keys(RUNTIME_LIMITS).sort()).toEqual([...MODIFY_TARGETS].sort());
  });

  it("no catalog entry in v0.1 carries monetisation, reward randomness, external comms or open social", () => {
    for (const e of CATALOG) {
      expect(e.safety.monetization, e.id).toBe("none");
      expect(e.safety.randomReward, e.id).toBe("none");
      expect(e.safety.externalCommunication, e.id).toBe("none");
      expect(["none", "local_same_device"]).toContain(e.safety.social.interaction);
      // Only the player attack is "abstract" combat; nothing is cartoon/fantasy/realistic violence.
      expect(["none", "peril", "abstract"]).toContain(e.safety.violence);
      if (e.safety.violence === "abstract") expect(["attack", "modifier"]).toContain(e.category);
    }
  });
});
