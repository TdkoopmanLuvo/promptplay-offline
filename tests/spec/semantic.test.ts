import { describe, expect, it } from "vitest";
import { validateSemantics } from "@/spec/semantic";
import { specWith } from "../helpers";

const codes = (name: string, fn: (s: any) => void) => validateSemantics(specWith(name, fn)).map((i) => i.code);

describe("GameSpec semantic validation", () => {
  it("controllers must match player count", () => {
    expect(codes("floor-frenzy", (s) => (s.players.controllers = ["human"]))).toContain("CONTROLLER_COUNT_MISMATCH");
  });
  it("last_alive needs two players", () => {
    expect(
      codes("floor-frenzy", (s) => {
        s.players.count = 1;
        s.players.controllers = ["human"];
      }),
    ).toContain("LAST_ALIVE_NEEDS_TWO_PLAYERS");
  });
  it("warning must be shorter than the repeat interval", () => {
    expect(
      codes("floor-frenzy", (s) => {
        s.events[0].trigger.every = 4;
        s.events[0].warningSec = 5;
      }),
    ).toContain("WARNING_TOO_LONG");
  });
  it("win timer must not exceed round length", () => {
    expect(codes("coin-rush", (s) => (s.winCondition.seconds = 90))).toContain("WIN_TIMER_EXCEEDS_ROUND");
  });
  it("points from pickups requires coins", () => {
    expect(codes("coin-rush", (s) => (s.pickups = [{ kind: "shield", spawnEverySec: 5, max: 1 }]))).toContain(
      "POINTS_WITHOUT_COINS",
    );
  });
  it("duplicate hazard kinds are rejected", () => {
    expect(codes("coin-rush", (s) => s.hazards.push({ kind: "roamer", speed: 3, count: 1 }))).toContain(
      "DUPLICATE_HAZARD_KIND",
    );
  });
  it("warns when no human plays", () => {
    expect(codes("floor-frenzy", (s) => (s.players.controllers = ["bot", "bot", "bot", "bot"]))).toContain(
      "NO_HUMAN_PLAYER",
    );
  });
});
