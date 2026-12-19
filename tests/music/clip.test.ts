import { describe, expect, it } from "vitest";
import { CLIP_FORMATS, CLIP_THEMES, CLIP_VISUALS, ClipSchema, clipFileName, clipFrame, clipFromRequest, clipTimeline, wantsVideo, type Clip } from "@/music/clip";
import { drawClipFrame } from "@/music/clip-draw";
import { parseEdit, applyEdit } from "@/music/request";
import { musicFromDescription } from "@/music/settings";
import { arrangement, parseSong, type Song } from "@/music/song";

const song = (style: Song["music"]["style"] = "dance", form: Song["form"] = "classic"): Song => ({ v: 1, music: musicFromDescription(style, "clip"), form });

/** A 2D context that records calls, enough to run the drawing code without a browser. */
function fakeCtx() {
  const calls: string[] = [];
  const gradient = { addColorStop: () => {} };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (key === "createLinearGradient" || key === "createRadialGradient") return () => gradient;
      if (key === "measureText") return (t: string) => ({ width: t.length * 20 });
      return (...args: unknown[]) => { calls.push(`${key}(${args.length})`); };
    },
    set(target, key: string, value) { target[key] = value; return true; },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe("music video plan", () => {
  it("one request gives a full video plan; explicit words win, otherwise the song decides", () => {
    expect(clipFromRequest("vrolijke dance met een neon video voor tiktok", song())).toMatchObject({ theme: "neon", format: "9:16" });
    expect(clipFromRequest("een youtube video met sterren en golven", song())).toMatchObject({ theme: "space", visual: "waves", format: "16:9" });
    expect(clipFromRequest("vierkante clip met confetti", song("funk"))).toMatchObject({ format: "1:1", visual: "particles" });
    expect(clipFromRequest("", song("metal"))).toMatchObject({ theme: "mono", visual: "particles", format: "9:16" });
    expect(clipFromRequest("", song("ballad"))).toMatchObject({ visual: "waves" });
    for (const s of ["dance", "funk", "ballad", "metal"] as const) expect(ClipSchema.safeParse(clipFromRequest("x", song(s))).success).toBe(true);
    expect(wantsVideo("maak er een video bij")).toBe(true);
    expect(wantsVideo("voor mijn TikTok")).toBe(true);
    expect(wantsVideo("een rustig nummer")).toBe(false);
  });

  it("the title is the maker's own short text; the file name carries none of it", () => {
    expect(ClipSchema.safeParse({ theme: "neon", visual: "bars", format: "9:16", title: "x".repeat(41), showParts: false }).success).toBe(false);
    expect(ClipSchema.safeParse({ theme: "neon", visual: "bars", format: "9:16", title: "", showParts: false, url: "http://x" }).success).toBe(false);
    expect(clipFileName(song(), 31.4, "mp4")).toBe(`promptplay-muziekvideo-dance-${song().music.bpm}bpm-31s.mp4`);
  });

  it("video edits in words change only the video look", () => {
    const s = song();
    const clip = clipFromRequest("", s);
    const r = applyEdit(s, parseEdit("andere kleuren in de video").ops, clip);
    expect(r.theme).not.toBe(clip.theme);
    expect(r.visual).toBe(clip.visual);
    expect(r.song).toEqual(s);
    expect(applyEdit(s, parseEdit("gebruik cirkels").ops, clip)).toMatchObject({ visual: "rings", changes: ["Video-vormen: Balken → Cirkels"] });
  });
});

describe("beat-synced animation", () => {
  it("knows every kick from the song's own notes", () => {
    const s = song("dance");
    const tl = clipTimeline(s);
    expect(tl.hits.length).toBeGreaterThan(100);
    for (let i = 1; i < tl.hits.length; i++) expect(tl.hits[i]!.t).toBeGreaterThanOrEqual(tl.hits[i - 1]!.t);
    expect(tl.sections.map((x) => x.kind)).toEqual(arrangement(s).map((x) => x.kind));
    const kicks = tl.hits.filter((h) => h.voice === "kick");
    const kick = kicks.find((h, i) => h.t > 10 && (kicks[i + 1]?.t ?? Infinity) - h.t > 0.4)!;
    const on = clipFrame(tl, kick.t), later = clipFrame(tl, kick.t + 0.3);
    expect(on.kick).toBeGreaterThan(0.5);
    expect(later.kick).toBeLessThan(on.kick * 0.25);
    // Same input, same frame (same video on every device).
    expect(clipFrame(tl, 12.345)).toEqual(clipFrame(clipTimeline(s), 12.345));
  });

  it("the picture follows the structure: chorus brightest, a fading end goes dark", () => {
    const s = song("dance", "classic");
    const tl = clipTimeline(s);
    const at = (kind: string) => { const sec = tl.sections.find((x) => x.kind === kind)!; return clipFrame(tl, sec.start + 0.5).glow; };
    expect(at("chorus")).toBeGreaterThan(at("verse"));
    expect(at("verse")).toBeGreaterThan(at("break"));
    const faded = applyEdit(s, parseEdit("laat het einde uitsterven").ops).song;
    const ft = clipTimeline(faded);
    const last = ft.sections.at(-2)!;
    expect(last.feel).toBe("fade");
    expect(clipFrame(ft, last.end - 0.1).glow).toBeLessThan(clipFrame(ft, last.start + 0.1).glow * 0.4);
    expect(clipFrame(ft, ft.seconds + 5).progress).toBe(1);
    // No drums: no kick pulses at all.
    const quiet = parseSong({ ...s, mix: { drums: 0, bass: 2, chords: 2, melody: 2 } })!;
    expect(clipTimeline(quiet).hits.some((h) => h.voice === "kick")).toBe(false);
  });

  it("draws every theme, shape and format, with and without text and photo", () => {
    const s = song("funk");
    const tl = clipTimeline(s);
    for (const theme of CLIP_THEMES) for (const visual of CLIP_VISUALS) for (const format of CLIP_FORMATS) {
      const clip: Clip = { theme, visual, format, title: "Zomer 2026 met een heel lange titel hier", showParts: true };
      const { ctx, calls } = fakeCtx();
      for (const t of [0, 1.5, 5, 20]) drawClipFrame(ctx, clip, clipFrame(tl, t), s.music.seed, { source: {} as CanvasImageSource, width: 1000, height: 600 });
      expect(calls.filter((c) => c.startsWith("fillRect")).length).toBeGreaterThan(4);
      expect(calls.some((c) => c.startsWith("drawImage"))).toBe(true);
      expect(calls.some((c) => c.startsWith("fillText"))).toBe(true);
    }
    const { ctx, calls } = fakeCtx();
    drawClipFrame(ctx, { theme: "neon", visual: "bars", format: "9:16", title: "", showParts: false }, clipFrame(tl, 3), s.music.seed);
    expect(calls.some((c) => c.startsWith("fillText"))).toBe(false);
    expect(calls.some((c) => c.startsWith("drawImage"))).toBe(false);
  });
});
