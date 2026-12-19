import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { musicFromDescription } from "@/music/settings";
import { songSeconds, type Song } from "@/music/song";
import { beatForVideo, beatStartFor, clampSync, coverCrop, danceCount, defaultSyncMs, extensionFor, FRAME, pickMime, videoFileName } from "@/music/video";

const song: Song = { v: 1, music: musicFromDescription("dance", "test"), form: "hook", parts: [{ kind: "chorus", bars: 4 }] };

describe("dance video", () => {
  it("fits the beat to 15, 30 or 60 seconds, dropping the maker's own parts", () => {
    for (const s of [15, 30, 60] as const) {
      const v = beatForVideo(song, s);
      expect(v.parts).toBeUndefined();
      expect(Math.abs(songSeconds(v) - s)).toBeLessThanOrEqual(3);
    }
  });

  it("crops any camera frame to a centred 9:16 frame", () => {
    expect(coverCrop(1920, 1080)).toEqual({ sx: 656, sy: 0, sw: 608, sh: 1080 }); // landscape camera
    expect(coverCrop(1080, 1920)).toEqual({ sx: 0, sy: 0, sw: 1080, sh: 1920 }); // portrait camera
    expect(coverCrop(1080, 1080)).toEqual({ sx: 236, sy: 0, sw: 608, sh: 1080 });
    expect(coverCrop(0, 0).sw).toBe(0);
    expect(FRAME.width / FRAME.height).toBeCloseTo(9 / 16);
  });

  it("records MP4 when the browser can, otherwise WebM, and says so in the file name", () => {
    expect(pickMime((t) => t === "video/mp4;codecs=avc1,mp4a" || t === "video/webm")).toBe("video/mp4;codecs=avc1,mp4a");
    expect(pickMime((t) => t.startsWith("video/webm"))).toBe("video/webm;codecs=vp9,opus");
    expect(pickMime(() => false)).toBeNull();
    expect(pickMime(() => { throw new Error("old browser"); })).toBeNull();
    expect(extensionFor("video/mp4;codecs=avc1")).toBe("mp4");
    expect(videoFileName({ music: song.music }, 30, "video/webm")).toBe(`promptplay-dans-dance-${song.music.bpm}bpm-30s.webm`);
    expect(videoFileName({ music: song.music }, 15, "video/mp4;codecs=avc1", true)).toBe(`promptplay-dans-dance-${song.music.bpm}bpm-mix-15s.mp4`);
  });

  it("counts 1–8 on the beat for dancers", () => {
    expect(danceCount(-0.1, 120)).toBeNull();
    expect(danceCount(0, 120)).toBe(1);
    expect(danceCount(0.5, 120)).toBe(2);
    expect(danceCount(3.99, 120)).toBe(8);
    expect(danceCount(4, 120)).toBe(1);
  });

  it("estimates and limits the music/picture correction", () => {
    expect(defaultSyncMs({ outputLatency: 0.02, baseLatency: 0.01 })).toBe(110);
    expect(defaultSyncMs({})).toBe(80);
    expect(clampSync(999)).toBe(400);
    expect(clampSync(-999)).toBe(-200);
    expect(clampSync(-3)).toBe(0);
    // Re-render: the beat starts later or, for an earlier correction, partly skipped.
    expect(beatStartFor(0, 10, 0.25, 100)).toEqual({ when: 10.35, offset: 0 });
    const early = beatStartFor(1, 10, 0.25, -100);
    expect(early.when).toBe(10);
    expect(early.offset).toBeCloseTo(0.85);
  });

  it("the page has no upload, no trackers and no streaming-service audio", () => {
    const page = readFileSync(join(import.meta.dirname, "../../src/ui/DanceVideo.tsx"), "utf8");
    expect(page).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|spotify\.com|music\.apple\.com|itunes|analytics|gtag/i);
    // Camera and microphone start only from a tap handler.
    expect(page.match(/getUserMedia\(/g)).toHaveLength(1);
    expect(page).toMatch(/onClick=\{\(\) => void startCamera\(\)\}/);
    // Saving is a plain download and sharing is the device's own share sheet: no upload, no TikTok API.
    expect(page).toMatch(/data-testid="dv-save"/);
    expect(page).toMatch(/navigator\.share\(\{ files: \[file\] \}\)/);
    expect(page).not.toMatch(/tiktok\.com|open\.tiktokapis|snssdk/i);
    // The mix (own tracks) is read from this device only.
    const mix = readFileSync(join(import.meta.dirname, "../../src/music/mix-render.ts"), "utf8");
    expect(mix).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|https?:\/\//);
  });
});
