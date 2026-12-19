import { describe, expect, it } from "vitest";
import { arrangement, decodeSong, editPart, encodeSong, LIMITS, parseSong, SONG_FORMS, songBarEvents, songBars, songSeconds, withTempo, type Song } from "@/music/song";
import { explainKeywords, explainMerge, mergeMusicPlan, MUSIC_PLAN_SCHEMA, musicFacts, planFromKeywords, songFromPlan } from "@/music/plan";
import { MUSIC_STYLES, musicFromDescription, STYLE_INFO } from "@/music/settings";

const songOf = (style: (typeof MUSIC_STYLES)[number], form: Song["form"]): Song => ({ v: 1, music: musicFromDescription(style, "test"), form });
const all = (song: Song) => { const out = []; for (let b = 0; ; b++) { const e = songBarEvents(song, b); if (e === null) break; out.push(e); } return out; };

describe("song arrangement", () => {
  it("has a clear structure for every form and ends after the last bar", () => {
    for (const form of SONG_FORMS) {
      const song = songOf("dance", form);
      const parts = arrangement(song).map((s) => s.kind);
      expect(parts[0]).toBe("intro");
      expect(parts.at(-1)).toBe("outro");
      expect(parts).toContain("chorus");
      expect(all(song)).toHaveLength(songBars(song));
      expect(songBarEvents(song, songBars(song))).toBeNull();
    }
    const classic = songOf("funk", "classic");
    expect(arrangement(classic).map((s) => s.kind)).toEqual(["intro", "verse", "build", "chorus", "break", "verse", "build", "chorus", "outro"]);
    expect(songSeconds(classic)).toBeGreaterThan(60);
    expect(songSeconds(songOf("dance", "short_loop"))).toBeLessThan(30);
  });

  it("makes each part sound different: chorus fullest, build rises, break without drums", () => {
    for (const style of MUSIC_STYLES) {
      const song = songOf(style, "classic");
      const at = (kind: string, i = 0) => songBarEvents(song, arrangement(song).find((s) => s.kind === kind)!.startBar + i)!;
      const chorus = at("chorus", 1); const verse = at("verse", 1);
      expect(chorus.length).toBeGreaterThan(verse.length);
      expect(at("chorus")[0] && at("chorus").some((e) => e.voice === "crash")).toBe(true);
      expect(at("build").some((e) => e.voice === "riser")).toBe(true);
      expect(at("build", 1).filter((e) => e.voice === "snare").length).toBeGreaterThanOrEqual(8);
      expect(at("break").some((e) => e.voice === "kick")).toBe(false);
      expect(at("break").some((e) => e.voice === "pad")).toBe(true);
      expect(at("outro").some((e) => e.voice === "pad" && e.len >= 16)).toBe(true);
      expect(at("intro").some((e) => e.voice === "lead")).toBe(false);
    }
  });

  it("is deterministic and shares only settings", () => {
    const song = songOf("metal", "build_drop");
    expect(all(song)).toEqual(all(structuredClone(song)));
    const code = encodeSong(song);
    expect(decodeSong(code)).toEqual(song);
    expect(decodeSong(code + "x")).toBeNull();
    expect(decodeSong("funk.104.1.1b.0~9")).toBeNull();
    expect(parseSong({ ...song, name: "x" })).toBeNull();
  });
});

describe("music plan", () => {
  it("turns a bounded plan into a song with a tempo inside the style range", () => {
    for (const style of MUSIC_STYLES) for (const tempo of ["slow", "medium", "fast"] as const) {
      const song = songFromPlan({ style, energy: "normal", mood: "dark", tempo, form: "classic" }, "abc");
      const [min, , max] = STYLE_INFO[style].bpm;
      expect(song.music.bpm).toBeGreaterThanOrEqual(min);
      expect(song.music.bpm).toBeLessThanOrEqual(max);
      expect(parseSong(song)).toEqual(song);
    }
    const a = songFromPlan({ style: "funk", energy: "wild", mood: "bright", tempo: "fast", form: "short_loop" }, "zon");
    expect(songFromPlan({ style: "funk", energy: "wild", mood: "bright", tempo: "fast", form: "short_loop" }, "zon")).toEqual(a);
    expect(songFromPlan({ style: "funk", energy: "wild", mood: "bright", tempo: "fast", form: "short_loop" }, "zon", 1).music.seed).not.toBe(a.music.seed);
  });

  it("picks a sensible plan from keywords when the AI is not used", () => {
    expect(planFromKeywords("Rustige piano ballad om te slapen")).toMatchObject({ style: "ballad", form: "calm_story", energy: "calm" });
    expect(planFromKeywords("Spannende metal voor een eindbaas")).toMatchObject({ style: "metal", form: "build_drop" });
    expect(planFromKeywords("funky groove")).toMatchObject({ style: "funk" });
    expect(planFromKeywords("iets leuks")).toMatchObject({ style: "dance", form: "classic" });
  });

  it("lets explicit words in the description win over the AI's choice", () => {
    const ai = { style: "funk", energy: "normal", mood: "bright", tempo: "medium", form: "build_drop" } as const;
    expect(mergeMusicPlan(ai, "Rustige muziek om bij te lezen")).toMatchObject({ style: "ballad", energy: "calm", tempo: "slow", form: "calm_story" });
    expect(mergeMusicPlan(ai, "Stoere rockmuziek voor een race")).toMatchObject({ style: "rock", energy: "wild", tempo: "fast" });
    expect(mergeMusicPlan(ai, "Dark mysterious music")).toMatchObject({ style: "funk", mood: "dark" });
    expect(mergeMusicPlan(ai, "iets")).toEqual({ ...ai });
  });

  it("accepts only the bounded plan from the AI", () => {
    const ok = { style: "dance", energy: "calm", mood: "bright", tempo: "slow", form: "classic" };
    expect(MUSIC_PLAN_SCHEMA.safeParse(ok).success).toBe(true);
    for (const bad of [{ ...ok, style: "jazz" }, { ...ok, lyrics: "la la" }, { ...ok, tempo: 200 }]) expect(MUSIC_PLAN_SCHEMA.safeParse(bad).success).toBe(false);
  });
});

describe("songs for videos and dancers", () => {
  it("fits 15, 30 and 60 seconds at every tempo, starting with an intro and ending on the chorus", () => {
    for (const style of MUSIC_STYLES) for (const form of SONG_FORMS) for (const length of ["15", "30", "60"] as const) {
      const [lo, hi] = STYLE_INFO[style].range;
      for (const bpm of [lo, hi]) {
        const song: Song = { ...songOf(style, form), length };
        song.music.bpm = bpm;
        expect(parseSong(song)).toEqual(song);
        expect(Math.abs(songSeconds(song) - Number(length))).toBeLessThanOrEqual(Number(length) === 15 ? 3 : 2.5);
        const parts = arrangement(song).map((p) => p.kind);
        expect(parts[0]).toBe("intro");
        expect(parts.at(-1)).toBe("outro");
        expect(["chorus", "verse"]).toContain(parts.at(-2));
        expect(all(song)).toHaveLength(songBars(song));
      }
    }
  });

  it("has a dance hook that gets to the groove after one bar", () => {
    const hook = songOf("dance", "hook");
    expect(arrangement(hook).map((s) => [s.kind, s.bars])).toEqual([["intro", 1], ["chorus", 8], ["outro", 1]]);
    expect(songBarEvents(hook, 0)!.some((e) => e.voice === "snare")).toBe(true);
    expect(songBarEvents(hook, 1)!.some((e) => e.voice === "kick")).toBe(true);
  });

  it("lets the maker change parts within limits, keeping the melody", () => {
    const song = songOf("funk", "classic");
    const longer = editPart(song, 1, "longer")!;
    expect(arrangement(longer)[1]!.bars).toBe(12);
    expect(longer.music).toEqual(song.music);
    expect(arrangement(editPart(song, 0, "shorter")!)[0]!.bars).toBe(2);
    expect(arrangement(editPart(song, 3, "duplicate")!).map((s) => s.kind).slice(3, 5)).toEqual(["chorus", "chorus"]);
    expect(arrangement(editPart(song, 4, "remove")!).length).toBe(arrangement(song).length - 1);
    expect(arrangement(editPart(song, 1, { kind: "chorus" })!)[1]!.kind).toBe("chorus");
    expect(editPart(song, 99, "longer")).toBeNull();
    let big: Song | null = song;
    for (let i = 0; i < 40 && big; i++) big = editPart(big, 0, "duplicate");
    expect(big).toBeNull(); // too many parts or too long
    const one = { ...song, parts: [{ kind: "chorus" as const, bars: 4 }] };
    expect(editPart(one, 0, "remove")).toBeNull();
    expect(parseSong({ ...song, parts: [{ kind: "chorus", bars: LIMITS.partBars + 1 }] })).toBeNull();
    expect(parseSong({ ...song, parts: [{ kind: "solo", bars: 4 }] })).toBeNull();
  });

  it("sets an exact tempo inside the style's range", () => {
    const song = songOf("dance", "hook");
    expect(withTempo(song, 128).music.bpm).toBe(128);
    expect(withTempo(song, 300).music.bpm).toBe(STYLE_INFO.dance.range[1]);
    expect(withTempo(song, 10).music.bpm).toBe(STYLE_INFO.dance.range[0]);
    expect(withTempo(song, 128).music.seed).toBe(song.music.seed);
  });

  it("shares length and own parts in the code, and nothing else", () => {
    const base = songOf("ballad", "calm_story");
    for (const song of [{ ...base, length: "30" as const }, editPart(base, 2, "duplicate")!, songOf("dance", "hook")]) {
      const code = encodeSong(song);
      expect(decodeSong(code)).toEqual(song);
      expect(code).toMatch(/^[a-z0-9.~]+$/i);
    }
    expect(encodeSong(editPart(base, 0, "longer")!)).toMatch(/~P/);
    expect(decodeSong(`${encodeSong(base)}~L45`)).toBeNull();
    expect(decodeSong(`${encodeSong(base)}~Px9`)).toBeNull();
    expect(decodeSong(`${encodeSong(base)}~Pc99`)).toBeNull();
  });
});

describe("who chose what", () => {
  it("reads length, exact BPM and video words", () => {
    expect(musicFacts("Een dansbare hook voor een TikTok-dans, 120 BPM")).toMatchObject({ style: "dance", form: "hook", bpm: 120 });
    expect(musicFacts("Achtergrondmuziek voor een korte video")).toMatchObject({ form: "classic", length: "30" });
    expect(musicFacts("Een rustige intro voor mijn eerste nummer")).toMatchObject({ energy: "calm", length: "15" });
    expect(musicFacts("1 minuut muziek")).toMatchObject({ length: "60" });
    expect(musicFacts("999 bpm").bpm).toBeNull();
  });

  it("marks each choice as AI, the maker's words or a fixed rule", () => {
    const ai = { style: "funk", energy: "wild", mood: "dark", tempo: "fast", form: "build_drop" } as const;
    const a = explainMerge(ai, "Een rustige intro");
    expect(a.plan).toMatchObject({ style: "ballad", energy: "calm", form: "calm_story" });
    expect(a.origins).toEqual({ style: "words", tempo: "words", energy: "words", mood: "ai", form: "words", length: "words", instruments: "rule", parts: "words", sound: "rule" });
    expect(a.length).toBe("15");
    expect(explainMerge(ai, "iets moois").origins).toEqual({ style: "ai", tempo: "ai", energy: "ai", mood: "ai", form: "ai", length: "rule", instruments: "rule", parts: "rule", sound: "rule" });
    const k = explainKeywords("Dansbare hook, 128 bpm");
    expect(k.origins).toMatchObject({ style: "words", form: "words", tempo: "words", mood: "rule", length: "rule" });
    const song = songFromPlan(k.plan, "x", 0, k.length, k.bpm);
    expect(song.music.bpm).toBe(128);
    expect(song.form).toBe("hook");
  });
});
