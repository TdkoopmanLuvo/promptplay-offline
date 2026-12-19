import { describe, expect, it } from "vitest";
import { GENERATION_SYSTEM_PROMPT } from "@/ai/prompts";
import {
  ABILITY_KINDS,
  ACTION_KINDS,
  ENEMY_BEHAVIORS,
  ENEMY_TARGETS,
  ENEMY_TIERS,
  HAZARD_KINDS,
  MODIFY_TARGETS,
  PICKUP_KINDS,
  TRIGGER_KINDS,
  WIN_KINDS,
} from "@/mechanics/catalog";
import { INITIAL_FLOORS, THEMES } from "@/spec/schema";

/**
 * The generation prompt is the AI's only description of the vocabulary
 * (src/ai/prompts.ts). Every catalog value must be documented there, or the
 * model cannot use it — and new mechanics would silently be unreachable.
 */
describe("generation system prompt documents the full vocabulary", () => {
  const vocab: [string, readonly string[]][] = [
    ["action kinds", ACTION_KINDS],
    ["hazards", HAZARD_KINDS],
    ["pickups", PICKUP_KINDS],
    ["abilities", ABILITY_KINDS],
    ["win conditions", WIN_KINDS],
    ["modify targets", MODIFY_TARGETS],
    ["enemy tiers", ENEMY_TIERS],
    ["enemy behaviors", ENEMY_BEHAVIORS],
    ["enemy targets", ENEMY_TARGETS],
    ["triggers", TRIGGER_KINDS],
    ["themes", THEMES],
    ["initial floors", INITIAL_FLOORS],
  ];
  it.each(vocab)("%s", (_name, values) => {
    const missing = values.filter((v) => !GENERATION_SYSTEM_PROMPT.includes(`"${v}"`));
    expect(missing).toEqual([]);
  });

  it("keeps the existing playability guidelines (recorded before Milestone 6A)", () => {
    for (const g of [
      "Give players a fair start: first floor event at ≥8s, warningSec ≥2 for anything that removes floor.",
      "chasers about 40–70% of it",
      '"Harder" means: shorter intervals, less safe floor, more/faster hazards, fewer lives',
    ]) {
      expect(GENERATION_SYSTEM_PROMPT).toContain(g);
    }
  });

  it("explains the beginner check so repairs know what to change (Milestone 6A)", () => {
    expect(GENERATION_SYSTEM_PROMPT).toContain("TOO_HARD_FOR_BEGINNERS");
    expect(GENERATION_SYSTEM_PROMPT).toContain("never combine 1 life with enemies or hazards that chase or target players");
  });

  it("is frozen: no per-request data, so it can be prompt-cached", () => {
    expect(GENERATION_SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });
});
