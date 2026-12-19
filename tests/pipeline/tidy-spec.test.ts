import { describe, expect, it } from "vitest";
import { clampPickupRate, dropStraySubjects, fitControllers } from "@/pipeline/tidy-spec";

const ev = (action: Record<string, unknown>) => ({ at: 10, action });

describe("dropStraySubjects", () => {
  it("removes a subject from targets that never take one", () => {
    const spec = { events: [ev({ kind: "modify", target: "player.moveSpeed", subject: "all", op: "multiply", value: 1.2 }), ev({ kind: "modify", target: "attack.damage", subject: "normal", op: "add", value: 1 })] };
    const out = dropStraySubjects(spec) as { events: { action: Record<string, unknown> }[] };
    expect(out.events[0]?.action).toEqual({ kind: "modify", target: "player.moveSpeed", op: "multiply", value: 1.2 });
    expect(out.events[1]?.action).not.toHaveProperty("subject");
  });

  it("keeps subjects where they mean something, and leaves other specs untouched", () => {
    const spec = { events: [ev({ kind: "modify", target: "hazard.speed", subject: "all", op: "multiply", value: 1.5 }), ev({ kind: "modify", target: "enemy.speed", subject: "normal", op: "add", value: 1 })] };
    expect(dropStraySubjects(spec)).toBe(spec);
    expect(dropStraySubjects({ meta: {} })).toEqual({ meta: {} });
    expect(dropStraySubjects(null)).toBe(null);
  });
});

describe("fitControllers", () => {
  it("fits controllers to the player count, humans first, bots filling up", () => {
    const fit = (count: number, controllers: string[]) => (fitControllers({ players: { count, controllers } }) as { players: { controllers: string[] } }).players.controllers;
    expect(fit(2, ["bot", "bot", "human"])).toEqual(["human", "bot"]);
    expect(fit(3, ["human"])).toEqual(["human", "bot", "bot"]);
    const ok = { players: { count: 2, controllers: ["human", "bot"] } };
    expect(fitControllers(ok)).toBe(ok);
  });
});

describe("clampPickupRate", () => {
  it("moves a pickup rate outside 2–30 s to the nearest allowed value and leaves valid rates alone", () => {
    const out = clampPickupRate({ pickups: [{ kind: "coin", spawnEverySec: 0.5 }, { kind: "coin", spawnEverySec: 45 }] }) as { pickups: { spawnEverySec: number }[] };
    expect(out.pickups.map((p) => p.spawnEverySec)).toEqual([2, 30]);
    const ok = { pickups: [{ kind: "coin", spawnEverySec: 3 }] };
    expect(clampPickupRate(ok)).toBe(ok);
  });
});
