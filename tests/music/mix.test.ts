import { describe, expect, it } from "vitest";
import { BEAT_LEAD_S, checkFile, cleanName, clampGain, clampShift, latencyShiftMs, mixSeconds, MIX_LIMITS, newTrack, placement, schedule } from "@/music/mix";

describe("mixer", () => {
  it("places tracks on bars of the beat, with a fine shift", () => {
    expect(placement({ startBar: 0, shiftMs: 0 }, 2)).toEqual({ at: BEAT_LEAD_S, skip: 0 });
    expect(placement({ startBar: 4, shiftMs: -100 }, 2).at).toBeCloseTo(BEAT_LEAD_S + 8 - 0.1);
    // Starting before the mix: the first part of the track is skipped.
    const p = placement({ startBar: 0, shiftMs: -200 }, 2);
    expect(p.at).toBe(0);
    expect(p.skip).toBeCloseTo(0.15);
  });

  it("keeps values inside their limits", () => {
    expect(clampShift(900)).toBe(500);
    expect(clampShift(-900)).toBe(-500);
    expect(clampGain(3)).toBe(1.5);
    expect(clampGain(-1)).toBe(0);
    expect(latencyShiftMs({ outputLatency: 0.04, baseLatency: 0.01 })).toBe(-50);
    expect(latencyShiftMs({})).toBe(0);
    expect(cleanName("Mijn <zang>.m4a")).toBe("Mijn zang");
    expect(newTrack("x.wav", "file").name).toBe("x");
  });

  it("is as long as the beat, or as a track that runs on, but never past the limit", () => {
    const t = { ...newTrack("a", "file"), startBar: 10 };
    expect(mixSeconds(30, [{ track: t, duration: 5 }], 2)).toBeCloseTo(30);
    expect(mixSeconds(30, [{ track: t, duration: 20 }], 2)).toBeCloseTo(BEAT_LEAD_S + 20 + 20);
    expect(mixSeconds(30, [{ track: { ...t, muted: true }, duration: 999 }], 2)).toBe(30);
    expect(mixSeconds(30, [{ track: t, duration: 999 }], 2)).toBe(MIX_LIMITS.seconds + 5);
  });

  it("schedules only audible tracks", () => {
    const a = newTrack("a", "file"), b = { ...newTrack("b", "recording"), muted: true }, c = { ...newTrack("c", "file"), gain: 0 };
    const plan = schedule({ beatGain: 0.8, tracks: [a, b, c] }, 2);
    expect(plan.beat.gain).toBe(0.8);
    expect(plan.tracks.map((x) => x.id)).toEqual([a.id]);
  });

  it("accepts only own audio files of a sensible size", () => {
    expect(checkFile({ name: "zang.m4a", type: "audio/mp4", size: 1000 })).toBeNull();
    expect(checkFile({ name: "beat.wav", type: "", size: 1000 })).toBeNull();
    expect(checkFile({ name: "film.mov", type: "video/quicktime", size: 1000 })).not.toBeNull();
    expect(checkFile({ name: "x.mp3", type: "audio/mpeg", size: MIX_LIMITS.fileBytes + 1 })).not.toBeNull();
    expect(checkFile({ name: "x.txt", type: "", size: 10 })).not.toBeNull();
  });
});

describe("mixer boundaries", () => {
  it("has no way to load audio from a link or a music service, and does not talk to the server", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const mixer = readFileSync(join(import.meta.dirname, "../../src/ui/MusicMixer.tsx"), "utf8");
    expect(mixer).not.toMatch(/fetch\(|XMLHttpRequest|spotify\.com\/|music\.apple\.com|itunes|type="url"/i);
    expect(mixer).toMatch(/accept="audio\/\*"/);
  });
});
