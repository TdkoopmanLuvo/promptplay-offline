import { describe, expect, it } from "vitest";
import { EXAMPLE_SPECS } from "@/spec/examples";
import type { GameSpec } from "@/spec/schema";
import { closeRoomForTest, createRoom, joinRoom, onlineSpec, SERIES_TARGET } from "@/server/multiplayer/rooms";
import { recordBest, roomStandings } from "@/ui/room-ambition";

describe("playing the quick-start games together (13 Dec 2026)", () => {
  it("a coin game with enemies and crumbling edges goes online as a coin race on the same arena", () => {
    const original = EXAMPLE_SPECS["coin-rush"] as GameSpec;
    const online = onlineSpec(original);
    expect(online?.simplified).toBe(true);
    expect(online!.spec.enemies).toHaveLength(0);
    expect(online!.spec.events).toHaveLength(0);
    expect(online!.spec.hazards).toHaveLength(0);
    expect(online!.spec.pickups.every((p) => p.kind === "coin")).toBe(true);
    expect(online!.spec.winCondition).toMatchObject({ type: "most_points", source: "pickups" });
    expect(online!.spec.arena).toEqual(original.arena);
    expect(online!.spec.meta.title).toBe(original.meta.title);
  });

  it("a game without coins still cannot go online; a room tells members it was simplified", () => {
    expect(onlineSpec(EXAMPLE_SPECS["floor-frenzy"])).toBeNull();
    const room = createRoom(EXAMPLE_SPECS["coin-rush"]);
    try {
      const guest = joinRoom(room.roomId);
      expect(guest.state).toMatchObject({ simplified: true, title: (EXAMPLE_SPECS["coin-rush"] as GameSpec).meta.title, series: { target: SERIES_TARGET, number: 1, champion: null } });
    } finally { closeRoomForTest(room.roomId); }
  });
});

describe("something to play for", () => {
  it("tells you where you stand and how many coins you need", () => {
    expect(roomStandings([5, 3], 0)).toEqual({ place: 1, text: "Je staat eerste, 2 munten voor. Houd vol!" });
    expect(roomStandings([5, 4, 1], 2)).toEqual({ place: 3, text: "Je staat 3e. Nog 4 munten tot de eerste plek." });
    expect(roomStandings([2, 2], 1)?.text).toMatch(/Gelijk/);
    expect(roomStandings([2], 0)).toBeNull();
    expect(roomStandings([0, 0], 0)?.text).toBe("Nog niemand heeft een munt. Pak de eerste!");
    expect(roomStandings([0, 3], 0, true)?.text).toBe("Je eindigde 2e, 3 munten achter de eerste plek.");
    expect(roomStandings([4, 3], 0, true)?.text).toBe("Je eindigde eerste, 1 munt voor.");
  });

  it("keeps a record per game on this device, counted once per round", () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    expect(recordBest("Coin Rush", 1, 7, storage)).toEqual({ best: 7, isNew: true });
    expect(recordBest("Coin Rush", 1, 7, storage)).toEqual({ best: 7, isNew: true });
    expect(recordBest("Coin Rush", 2, 5, storage)).toEqual({ best: 7, isNew: false });
    expect(recordBest("Coin Rush", 3, 9, storage)).toEqual({ best: 9, isNew: true });
  });
});
