import { describe, expect, it } from "vitest";
import { previewTesters, qaSetup } from "@/server/alpha/sponsor-preview";
import neonEscape from "@/spec/examples/neon-escape.json";
import { locallyValidSpec } from "@/pipeline/local-check";
import { SPONSOR_SECONDS, TEST_SPONSOR, calmSetup } from "@/ui/SponsorPreview";

describe("sponsor-pilot preview", () => {
  it("is closed to everyone unless tester ids are listed", () => {
    expect(previewTesters({})).toEqual([]);
    expect(previewTesters({ PROMPTPLAY_SPONSOR_PREVIEW_TESTERS: "" })).toEqual([]);
    expect(previewTesters({ PROMPTPLAY_SPONSOR_PREVIEW_TESTERS: " owner-demo , sponsor-qa,," })).toEqual(["owner-demo", "sponsor-qa"]);
  });
  it("keeps the message short and clearly fictional", () => {
    expect(SPONSOR_SECONDS).toBeLessThanOrEqual(5);
    expect(TEST_SPONSOR.line.length).toBeLessThan(120);
  });

  it("only honours the calm QA setup with the CI flag", () => {
    expect(qaSetup("calm", {})).toBeNull();
    expect(qaSetup("calm", { PROMPTPLAY_SPONSOR_PREVIEW_QA: "0" })).toBeNull();
    expect(qaSetup("other", { PROMPTPLAY_SPONSOR_PREVIEW_QA: "1" })).toBeNull();
    expect(qaSetup("calm", { PROMPTPLAY_SPONSOR_PREVIEW_QA: "1" })).toBe("calm");
  });
  it("calm setup removes only the drones; timer, lives and rules stay the same", () => {
    const calm = calmSetup(neonEscape);
    expect(locallyValidSpec(calm)).not.toBeNull();
    expect(calm.events).toEqual([]);
    expect(calm.enemies.every((e) => e.count === 0)).toBe(true);
    for (const k of ["arena", "players", "pickups", "hazards", "winCondition", "round", "seed"] as const) expect(calm[k]).toEqual(neonEscape[k]);
  });
});
