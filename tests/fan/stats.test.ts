import { describe, expect, it } from "vitest";
import { kerncijfers, lastWeeks } from "@/server/fan/stats";
import type { FanMeta } from "@/server/fan/store";
import type { AccessRequest } from "@/server/alpha/accounts";

const AT = Date.UTC(2026, 11, 6, 12); // Sunday 6 Dec 2026: week 2026-W49
const game = (g: Partial<FanMeta>): FanMeta => ({ id: "x", owner: "a", created: AT, title: "t", artist: "A", files: {}, plays: 0, clicks: {}, returning: 0, ...g } as FanMeta);

describe("kerncijfers", () => {
  it("counts makers, games, plays and clicks without anything per person", () => {
    const k = kerncijfers([
      game({ id: "g1", owner: "a", files: { normal: { bytes: 1 } } as FanMeta["files"], plays: 100, listed: true, returning: 7, clicks: { spotify: 9, instagram: 3, song: 2, make: 4 }, weeks: { "2026-W49": 60, "2026-W48": 40 } }),
      game({ id: "g2", owner: "a", role: "dance", plays: 50, clicks: { tiktok: 5, dance: 1 }, weeks: { "2026-W49": 50 }, created: AT - 7 * 86_400_000 }),
      game({ id: "g3", owner: "b", role: "photo", plays: 0 }),
    ], AT);
    expect(k.makers).toBe(2);
    expect(k.games).toEqual({ total: 3, playable: 2, listed: 1, music: 1, photo: 1, dance: 1 });
    expect(k.plays).toBe(150);
    expect(k.returning).toBe(7);
    expect(k.followClicks).toBe(9 + 3 + 2 + 5 + 1);
    expect(k.musicClicks).toBe(11);
    expect(k.makeClicks).toBe(4);
    expect(k.clicksPer100Plays).toBe(13.3);
    expect(k.byLink.spotify).toBe(9);
    expect(k.weeks.at(-1)).toEqual({ week: "2026-W49", plays: 110, newGames: 2 });
    expect(k.weeks.at(-2)).toEqual({ week: "2026-W48", plays: 40, newGames: 1 });
    expect(k.weeks).toHaveLength(8);
    expect(k.access).toBeNull();
    expect(JSON.stringify(k)).not.toContain("\"a\"");
  });

  it("counts access requests by status", () => {
    const r = (status: AccessRequest["status"]): AccessRequest => ({ id: status, email: "x@example.invalid", status, createdAt: 0, decidedAt: null, notified: false, repeats: 0 });
    const k = kerncijfers([], AT, [r("pending"), r("approved"), r("approved"), r("rejected")]);
    expect(k.access).toEqual({ requests: 4, pending: 1, approved: 2 });
    expect(k.clicksPer100Plays).toBe(0);
    expect(JSON.stringify(k)).not.toContain("example.invalid");
  });

  it("lists the last weeks oldest first", () => {
    expect(lastWeeks(AT, 3)).toEqual(["2026-W47", "2026-W48", "2026-W49"]);
  });
});
