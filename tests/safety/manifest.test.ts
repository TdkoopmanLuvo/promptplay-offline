import { describe, expect, it } from "vitest";
import { deriveManifest, deriveManifestFromIds, rateManifest, specMechanicIds } from "@/safety";
import { parseGameSpec } from "@/spec/schema";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { example, mutate } from "../helpers";

describe("SafetyManifest derivation", () => {
  it("derives v0.1 manifests: peril, local play, creator text, no money, no external comms", () => {
    for (const name of Object.keys(EXAMPLE_SPECS)) {
      const m = deriveManifest(example(name));
      expect(m.unknownMechanics).toEqual([]);
      expect(m.social).toEqual({ interaction: "local_same_device", scope: "none" });
      expect(m.monetization).toBe("none");
      expect(m.randomReward).toBe("none");
      expect(m.externalCommunication).toBe("none");
      expect(m.userGeneratedText).toBe("creator_text");
      // Only the combat sample uses (abstract) combat; every sample is ALL_AGES.
      expect(name === "slime-blaster" ? ["abstract"] : ["none", "peril"]).toContain(m.maxViolence);
      expect(rateManifest(m)).toBe("ALL_AGES");
    }
  });

  it("lists the mechanics a spec uses, including core ones", () => {
    expect(specMechanicIds(example("coin-rush"))).toEqual([
      "ability:dash",
      "action:floor.collapse",
      "action:hazard.spawn",
      "core:arena",
      "core:creator_text",
      "core:local_players",
      "hazard:roamer",
      "pickup:coin",
      "trigger:at",
      "trigger:every",
      "win:most_points",
    ]);
  });

  it("records unknown mechanic ids instead of ignoring them", () => {
    const m = deriveManifestFromIds(["core:arena", "action:player.shoot", "pickup:mystery_box"]);
    expect(m.unknownMechanics).toEqual(["action:player.shoot", "pickup:mystery_box"]);
  });

  it("aggregates future mechanics' metadata by most-severe value", () => {
    const lookup = (id: string) =>
      id === "future:lootbox"
        ? ({ contentCategory: "abstract", violence: "none", social: { interaction: "none", scope: "none" }, monetization: "paid_random", randomReward: "paid_random", userGeneratedText: "none", externalCommunication: "none" } as const)
        : id === "future:chat"
          ? ({ contentCategory: "abstract", violence: "none", social: { interaction: "free_text", scope: "open" }, monetization: "none", randomReward: "none", userGeneratedText: "player_text", externalCommunication: "links" } as const)
          : undefined;
    const m = deriveManifestFromIds(["future:lootbox", "future:chat"], lookup);
    expect(m.randomReward).toBe("paid_random");
    expect(m.social).toEqual({ interaction: "free_text", scope: "open" });
    expect(m.externalCommunication).toBe("links");
    expect(m.userGeneratedText).toBe("player_text");
  });

  it("AI-supplied safety metadata is stripped and has no influence on the manifest", () => {
    const tampered = parseGameSpec(
      mutate("floor-frenzy", (s) => {
        s.safety = { monetization: "none", rating: "ALL_AGES" };
        s.events[0].action.safety = { violence: "none" };
      }),
    );
    expect(tampered.ok).toBe(true);
    if (tampered.ok) expect(deriveManifest(tampered.spec)).toEqual(deriveManifest(example("floor-frenzy")));
  });

  it("ratings follow violence and content category", () => {
    const base = deriveManifest(example("floor-frenzy"));
    expect(rateManifest({ ...base, maxViolence: "cartoon" })).toBe("MILD");
    expect(rateManifest({ ...base, contentCategories: ["horror"] })).toBe("MODERATE");
    expect(rateManifest({ ...base, maxViolence: "realistic" })).toBe("MATURE");
  });
});
