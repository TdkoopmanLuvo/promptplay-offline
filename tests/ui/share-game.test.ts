import { describe, expect, it } from "vitest";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { locallyValidSpec } from "@/pipeline/local-check";
import { gameFromCode, shareCode } from "@/ui/share-game";

describe("shared games", () => {
  it("round trips a playable game without an AI request", async () => {
    const spec = locallyValidSpec(EXAMPLE_SPECS["coin-rush"]);
    expect(spec).not.toBeNull();
    const code = await shareCode(spec!);
    expect(code.length).toBeLessThan(16000);
    expect(await gameFromCode(code)).toEqual(spec);
  });
  it("rejects bad and oversized links", async () => {
    expect(await gameFromCode("bad")).toBeNull();
    expect(await gameFromCode("x".repeat(16001))).toBeNull();
  });
  it("rejects changed rules that fail local validation", async () => {
    const spec = locallyValidSpec(EXAMPLE_SPECS["coin-rush"]);
    expect(spec).not.toBeNull();
    await expect(shareCode({ ...spec!, players: { ...spec!.players, lives: -100 } })).rejects.toThrow();
  });
});
