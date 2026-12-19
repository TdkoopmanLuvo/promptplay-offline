import { describe, expect, it } from "vitest";
import { planSource } from "@/ui/plan-source";

describe("planSource", () => {
  it("names the AI only when the AI chose", () => {
    expect(planSource("ai", undefined)).toBe("De lokale AI koos het plan");
    expect(planSource("keywords", "ai_failed")).toBe("Vaste regels kozen het plan (de AI gaf geen bruikbaar antwoord)");
    expect(planSource("keywords", "ai_busy")).toMatch(/^Vaste regels .*bezig/);
    expect(planSource("keywords", undefined)).toBe("Vaste regels kozen het plan");
    expect(planSource(undefined, "something")).toBe("Vaste regels kozen het plan");
  });
});
