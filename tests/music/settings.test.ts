import { describe, expect, it } from "vitest";
import { decodeMusic, encodeMusic, MUSIC_STYLES, musicFromDescription, parseMusic, STYLE_INFO } from "@/music/settings";

describe("music settings", () => {
  it("turns a style and mood into the same settings every time", () => {
    const a = musicFromDescription("funk", "Vrolijk en snel!");
    expect(musicFromDescription("funk", "vrolijk   en snel")).toEqual(a);
    expect(a).toMatchObject({ style: "funk", energy: 2, color: "bright" });
    expect(parseMusic(a)).toEqual(a);
  });

  it("reads energy and mood words in Dutch and English", () => {
    for (const style of MUSIC_STYLES) {
      const [min, base, max] = STYLE_INFO[style].bpm;
      const calm = musicFromDescription(style, "rustig en dromerig");
      const wild = musicFromDescription(style, "super wild and fast");
      expect(calm.energy).toBe(0);
      expect(wild.energy).toBe(2);
      expect(calm.bpm).toBeLessThan(wild.bpm);
      for (const m of [calm, wild, musicFromDescription(style)]) {
        expect(m.bpm).toBeGreaterThanOrEqual(min);
        expect(m.bpm).toBeLessThanOrEqual(max);
      }
      expect(musicFromDescription(style).bpm).toBe(["ballad", "ambient", "lofi"].includes(style) ? min + 2 : base);
      expect(musicFromDescription(style, "donker en eng").color).toBe("dark");
      expect(musicFromDescription(style, "happy summer").color).toBe("bright");
    }
  });

  it("never keeps the mood text itself", () => {
    const m = musicFromDescription("dance", "feestje bij Sanne thuis");
    expect(JSON.stringify(m)).not.toMatch(/sanne|feest/i);
    expect(encodeMusic(m)).not.toMatch(/sanne|feest/i);
  });

  it("gives a different melody seed for another variation", () => {
    expect(musicFromDescription("metal", "", 1).seed).not.toBe(musicFromDescription("metal", "", 0).seed);
  });

  it("round trips a compact share code and rejects anything else", () => {
    for (const style of MUSIC_STYLES) {
      const m = musicFromDescription(style, "spannend");
      expect(decodeMusic(encodeMusic(m))).toEqual(m);
    }
    expect(decodeMusic(null)).toBeNull();
    expect(decodeMusic("")).toBeNull();
    expect(decodeMusic("polka.120.1.1b.0")).toBeNull();
    expect(decodeMusic("ballad.150.1.1b.0")).toBeNull(); // tempo outside the style range
    expect(decodeMusic("funk.104.1.1b.12")).toBeNull();
    expect(decodeMusic("funk.104.1.1b.3<script>")).toBeNull();
    expect(parseMusic({ ...musicFromDescription("funk"), extra: "x" })).not.toHaveProperty("extra");
    expect(parseMusic({ v: 2 })).toBeNull();
  });
});
