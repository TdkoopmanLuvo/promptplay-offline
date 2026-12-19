import { describe, expect, it } from "vitest";
import { barFrames, guessBpm, MAX_BARS, planArtistPack } from "@/music/artist-stems";
import { engineMarkers } from "@/music/engine-export";
import { withLang } from "@/i18n/server";

/** An artist's own song as the adaptive soundtrack (3 Dec 2026). */
const rate = 48_000;
const bar = barFrames(120, rate); // 2 s

describe("artist stems", () => {
  it("three versions become three layers of the same whole bars", () => {
    const p = planArtistPack({ calm: 16 * bar + 500, normal: 16 * bar + 100, intense: 16 * bar + 900 }, 120, rate);
    expect(p).toMatchObject({ ok: true, bars: 16, frames: 16 * bar, sources: { calm: "calm", normal: "normal", intense: "intense" }, notes: [] });
  });

  it("one full mix is used for all three layers, and says so", () => {
    const p = planArtistPack({ normal: 8 * bar }, 120, rate);
    expect(p.ok && p.sources).toEqual({ calm: "normal", normal: "normal", intense: "normal" });
    expect(p.ok && p.notes.join(" ")).toMatch(/same mix|dezelfde mix/);
  });

  it("missing versions fall back to the full mix", () => {
    const p = planArtistPack({ normal: 8 * bar, intense: 8 * bar }, 120, rate);
    expect(p.ok && p.sources.calm).toBe("normal");
    expect(p.ok && p.sources.intense).toBe("intense");
  });

  it("uneven lengths are cut to the shortest, long songs to the bar limit", () => {
    const uneven = planArtistPack({ normal: 20 * bar, calm: 12 * bar + 10 }, 120, rate);
    expect(uneven.ok && uneven.bars).toBe(12);
    expect(uneven.ok && uneven.notes.length).toBeGreaterThan(0);
    const long = planArtistPack({ normal: 200 * bar }, 120, rate);
    expect(long.ok && long.bars).toBe(MAX_BARS);
  });

  it("refuses a missing tempo, no files, or files too short for two bars", () => {
    expect(planArtistPack({ normal: 8 * bar }, NaN, rate).ok).toBe(false);
    expect(planArtistPack({ normal: 8 * bar }, 300, rate).ok).toBe(false);
    expect(planArtistPack({}, 120, rate).ok).toBe(false);
    expect(planArtistPack({ normal: bar }, 120, rate).ok).toBe(false);
  });

  it("guesses the tempo of a loop that is a whole number of bars", () => {
    expect(guessBpm(16 * bar, rate)).toBe(120);
    expect(guessBpm(8 * barFrames(96, rate), rate)).toBe(96);
  });

  it("the engine export carries the artist's rights instead of the AI trial terms", () => {
    const layer = [new Float32Array(4 * bar)];
    const m = engineMarkers({ layers: [layer, layer, layer], sampleRate: rate, bpm: 120, bars: 4, label: "Own", rights: "The artist's own recording." });
    expect(m.rights).toBe("The artist's own recording.");
  });

  it("messages exist in Dutch and English", () => {
    const en = withLang("en", () => planArtistPack({}, 120, rate));
    const nl = withLang("nl", () => planArtistPack({}, 120, rate));
    expect(!en.ok && en.message).toMatch(/full mix/);
    expect(!nl.ok && nl.message).toMatch(/volledige mix/);
  });
});
