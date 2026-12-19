import { describe, expect, it } from "vitest";
import { unsupportedRequest } from "@/pipeline/scope";
import { START_EXAMPLES } from "@/ui/start-examples";
import { CHANGE_IDEAS } from "@/ui/change-ideas";

/**
 * Retest preparation for a tester (3 Dec 2026). His first prompt was refused before generation, but the
 * refusal only named platforms, ladders and gravity, not the water and the growing/pushing he also asked
 * for. Every part he asked that PromptPlay cannot do must be named, so he knows what to leave out.
 */
const P1 =
  "One screen game. Items drop from top of screen. There are platforms on which characters can jump on top of, and to where the items will stop dropping too. Some items give points, others give some effects, like more speed, more size. There is water on bottom of screen. If character drops there, it is slow to move and need to get up from there. Bigger the size, slower, but bigger pushes smaller sized one.";

describe("a tester's first prompt names everything that cannot be made", () => {
  it("platforms, water and growing/pushing are all named, before generation", () => {
    const stop = unsupportedRequest(P1, "create");
    expect(stop).not.toBeNull();
    expect(stop!.message).toMatch(/platform/);
    expect(stop!.message).toMatch(/zwaartekracht/);
    expect(stop!.message).toMatch(/water/);
    expect(stop!.message).toMatch(/groter worden of elkaar wegduwen/);
  });

  it("water and growing are refused on their own too", () => {
    expect(unsupportedRequest("There is water at the bottom of the screen. Players who fall in must swim slowly back out.", "create")?.unsupported).toContain("water waarin je zwemt of langzamer wordt");
    expect(unsupportedRequest("Spelers worden groter als ze snoep eten en duwen kleinere spelers weg.", "create")?.unsupported).toContain("groter worden of elkaar wegduwen");
    expect(unsupportedRequest("Laat de speler langzamer bewegen in het water", "modify")?.unsupported).toContain("water waarin je zwemt of langzamer wordt");
  });

  it("ordinary ideas are not caught by the new limits", () => {
    for (const ok of [
      "Een muntenrace met meer munten en langzamere vijanden",
      "Een ijsbaan waar je schaatst en munten verzamelt",
      "Ontwijk vallende blokken op een lavavloer",
      "Een kat die op daken springt en vissen verzamelt",
      "Laat de munten bewegen",
      ...START_EXAMPLES.flatMap((e) => [e.prompt, ...e.then]),
      ...CHANGE_IDEAS,
    ]) {
      const stop = unsupportedRequest(ok, "create");
      expect(stop?.unsupported ?? []).not.toContain("water waarin je zwemt of langzamer wordt");
      expect(stop?.unsupported ?? []).not.toContain("groter worden of elkaar wegduwen");
    }
  });
});
