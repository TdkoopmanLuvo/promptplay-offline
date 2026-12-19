import { expect, it } from "vitest";
import { CHANGE_IDEAS } from "@/ui/change-ideas";
import { speedEditDirection } from "@/ai/luvo/speed-edit";
import { durationEditEnvelope, durationEditSeconds } from "@/ai/luvo/duration-edit";
import { pickupAddEdit } from "@/pipeline/pickup-rate";
import { gameEditFor } from "@/pipeline/game-edits";
import { unsupportedRequest } from "@/pipeline/scope";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { parseGameSpec } from "@/spec/schema";

it("suggests no change that is refused before generating", () => {
  for (const idea of CHANGE_IDEAS) expect(unsupportedRequest(idea, "modify"), idea).toBeNull();
});

it("builds every suggestion exactly, without the model", () => {
  expect(CHANGE_IDEAS).toHaveLength(4);
  expect(speedEditDirection(CHANGE_IDEAS[0])).toBe("faster");
  expect(pickupAddEdit(CHANGE_IDEAS[1])).toEqual(expect.arrayContaining(["speed", "shield"]));
  expect(durationEditSeconds(CHANGE_IDEAS[2])).toBe(90);
  expect(gameEditFor(CHANGE_IDEAS[3])).toBe("moving_coins");
});

it("the play-time suggestion changes a 60-second game", () => {
  const p = parseGameSpec(EXAMPLE_SPECS["coin-rush"]);
  if (!p.ok) throw new Error("example invalid");
  expect(durationEditEnvelope(p.spec, 90)).not.toBeNull();
});

it("no longer suggests the changes that rarely worked with the live models", () => {
  expect(CHANGE_IDEAS).not.toContain("Make it harder");
  expect(CHANGE_IDEAS).not.toContain("Add falling blocks");
  expect(CHANGE_IDEAS).not.toContain("Give players two lives");
});
