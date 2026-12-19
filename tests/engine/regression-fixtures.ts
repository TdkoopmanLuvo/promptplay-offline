import { specWith } from "../helpers";

/** Specs whose simulation fingerprints are frozen to prove backward compatibility. */
export const REGRESSION_SPECS = {
  "floor-frenzy": () => specWith("floor-frenzy", () => {}),
  "coin-rush": () => specWith("coin-rush", () => {}),
  "sweeper-survival": () => specWith("sweeper-survival", () => {}),
  "spawn-and-speed": () =>
    specWith("coin-rush", (s) => {
      s.events = [
        { trigger: { every: 8 }, warningSec: 1, action: { kind: "hazard.spawn", hazard: "roamer", count: 1 } },
        { trigger: { every: 12 }, warningSec: 2, action: { kind: "players.speed", multiplier: 1.5, durationSec: 4 } },
        { trigger: { at: 20 }, warningSec: 2, action: { kind: "arena.shrink", tiles: 1 } },
      ];
      s.hazards = [{ kind: "falling_block", speed: 3, count: 2 }];
    }),
  "reshuffle-islands": () =>
    specWith("floor-frenzy", (s) => {
      s.events = [
        { trigger: { every: 10 }, warningSec: 2, action: { kind: "floor.reshuffle", pattern: "islands", safeFraction: 0.5 } },
        { trigger: { every: 15 }, warningSec: 0, action: { kind: "floor.restore", fraction: 0.5 } },
      ];
      s.hazards = [{ kind: "sweeper", speed: 2, count: 1 }];
    }),
  "m4-modifiers": () =>
    specWith("coin-rush", (s) => {
      s.events = [
        { trigger: { every: 10 }, warningSec: 1, action: { kind: "modify", target: "hazard.speed", subject: "roamer", op: "multiply", value: 1.3 } },
        { trigger: { everyPoints: 2 }, warningSec: 0, action: { kind: "modify", target: "pickup.spawnEverySec", subject: "coin", op: "multiply", value: 0.8 } },
        { trigger: { at: 15 }, warningSec: 2, action: { kind: "modify", target: "player.moveSpeed", op: "add", value: 1 } },
      ];
    }),
  "m4-state-triggers": () =>
    specWith("floor-frenzy", (s) => {
      s.players.lives = 2;
      s.hazards = [{ kind: "roamer", speed: 2, count: 1 }, { kind: "sweeper", speed: 1, count: 1 }];
      s.events = [
        { trigger: { every: 20 }, warningSec: 3, action: { kind: "floor.reshuffle", pattern: "random", safeFraction: 0.5 } },
        { trigger: { playersLeft: 2 }, warningSec: 1, action: { kind: "modify", target: "hazard.speed", subject: "all", op: "add", value: 1 } },
        { trigger: { onLifeLost: true }, warningSec: 0, action: { kind: "modify", target: "hazard.speed", subject: "sweeper", op: "multiply", value: 0.9 } },
      ];
    }),
  "collapse-stripes": () =>
    specWith("sweeper-survival", (s) => {
      s.players.controllers = ["bot", "bot"];
      s.events = [{ trigger: { every: 9 }, warningSec: 2, action: { kind: "floor.collapse", pattern: "stripes", fraction: 0.2 } }];
    }),
};
