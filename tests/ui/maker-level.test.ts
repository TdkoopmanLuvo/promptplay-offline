import { describe, expect, it } from "vitest";
import { makerLevel, missingText, REQUIREMENTS, type MakerStats } from "@/ui/maker-level";

const s = (o: Partial<MakerStats> = {}): MakerStats => ({ games: 0, plays: 0, returning: 0, followClicks: 0, inSpeellijst: false, ...o });

describe("maker levels", () => {
  it("starts at Start and asks for a first game", () => {
    const r = makerLevel(s());
    expect(r.level).toBe("start");
    expect(r.next).toBe("brons");
    expect(r.missing.map((m) => m.key)).toEqual(["games", "plays"]);
    expect(r.progress).toBe(0);
  });

  it("climbs level by level with real fans", () => {
    expect(makerLevel(s({ games: 1, plays: 10 })).level).toBe("brons");
    expect(makerLevel(s({ games: 1, plays: 100, returning: 10 })).level).toBe("zilver");
    expect(makerLevel(s({ games: 1, plays: 500, returning: 50, followClicks: 25 })).level).toBe("goud");
    const top = makerLevel(s({ games: 2, plays: 2000, returning: 200, followClicks: 100, inSpeellijst: true }));
    expect(top).toEqual({ level: "label", next: null, missing: [], progress: 1 });
  });

  it("never skips a level: big numbers without a game stay at Start", () => {
    expect(makerLevel(s({ plays: 5000, returning: 999, followClicks: 999, inSpeellijst: true })).level).toBe("start");
    // Gold numbers but never in De Speellijst: Gold, not Label-ready.
    const r = makerLevel(s({ games: 1, plays: 3000, returning: 300, followClicks: 200 }));
    expect(r.level).toBe("goud");
    expect(r.missing).toEqual([{ key: "inSpeellijst", have: 0, need: 1 }]);
    expect(r.progress).toBe(0.75);
  });

  it("shows how far along the way is", () => {
    const r = makerLevel(s({ games: 1, plays: 60, returning: 5 }));
    expect(r.level).toBe("brons");
    expect(r.progress).toBe(0.55);
    expect(r.missing.map(missingText)).toEqual(["nog 40× gespeeld (60/100)", "nog 5× gespeeld door fans die terugkomen (5/10)"]);
  });

  it("asks more at every level", () => {
    const plays = (["brons", "zilver", "goud", "label"] as const).map((l) => REQUIREMENTS[l].find((q) => q.key === "plays")!.need);
    expect(plays).toEqual([...plays].sort((a, b) => a - b));
  });
});
