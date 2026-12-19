import { describe, expect, it } from "vitest";
import { explainKeywords, musicFacts, songForRequest } from "@/music/plan";
import { applyEdit, leadFromText, opsFromChoice, parseEdit, requestStructure, scopeParts } from "@/music/request";
import { decodeMusic, encodeMusic, musicFromDescription } from "@/music/settings";
import { arrangement, decodeSong, encodeSong, mixOf, parseSong, partMix, songBarEvents, songBars, type Song } from "@/music/song";

const base = (style: Song["music"]["style"] = "dance", form: Song["form"] = "classic"): Song => ({ v: 1, music: musicFromDescription(style, "test"), form });
const edit = (song: Song, text: string) => applyEdit(song, parseEdit(text).ops);
/** Bars whose notes differ between two songs of the same length. */
function changedBars(a: Song, b: Song): number[] {
  const out: number[] = [];
  for (let bar = 0; bar < songBars(a); bar++) if (JSON.stringify(songBarEvents(a, bar)) !== JSON.stringify(songBarEvents(b, bar))) out.push(bar);
  return out;
}
const barsOf = (song: Song, idx: number[]) => idx.flatMap((i) => { const s = arrangement(song)[i]!; return Array.from({ length: s.bars }, (_, k) => s.startBar + k); });

describe("an instrument in one part only", () => {
  it("“meer bas in het refrein” changes only the bass of the choruses; every other bar is identical", () => {
    const song = base("funk");
    const parsed = parseEdit("meer bas in het refrein");
    expect(parsed.ops).toEqual([{ op: "partLevel", scope: "chorus", group: "bass", change: 1 }]);
    const r = applyEdit(song, parsed.ops);
    expect(r.changes[0]).toMatch(/^Bas in het refrein: normaal → luid \(refrein en refrein; de rest bleef gelijk\)$/u);
    expect(mixOf(r.song)).toEqual(mixOf(song)); // the song's own levels stay
    const choruses = scopeParts(r.song, "chorus");
    const target = new Set(barsOf(r.song, choruses));
    const diff = changedBars(song, r.song);
    expect(diff.length).toBeGreaterThan(0);
    for (const b of diff) expect(target.has(b)).toBe(true);
    // In those bars only bass notes changed, and they got louder.
    for (const b of diff) {
      const a = songBarEvents(song, b)!, z = songBarEvents(r.song, b)!;
      expect(z).toHaveLength(a.length);
      z.forEach((e, i) => (e.voice === "bass" ? expect(e.vel).toBeGreaterThan(a[i]!.vel) : expect(e).toEqual(a[i])));
    }
  });

  it("“zonder drums in het begin” silences the drums there and nowhere else", () => {
    const song = base("dance");
    const r = edit(song, "zonder drums in het begin");
    const start = scopeParts(r.song, "start");
    for (const i of start) expect(arrangement(r.song)[i]!.mix?.drums).toBe(0);
    for (const b of changedBars(song, r.song)) expect(start.some((i) => { const s = arrangement(r.song)[i]!; return b >= s.startBar && b < s.startBar + s.bars; })).toBe(true);
  });

  it("a whole-song level change also moves the parts that have their own levels", () => {
    let song = edit(base("dance"), "minder bas in het refrein").song;
    song = edit(song, "meer bas").song;
    const chorus = arrangement(song)[scopeParts(song, "chorus")[0]!]!;
    expect(mixOf(song).bass).toBe(3);
    expect(partMix(song, chorus).bass).toBe(2);
  });

  it("the AI's pick of an instrument for a part becomes the same part-only change", () => {
    expect(opsFromChoice("more_bass", "chorus")).toEqual([{ op: "partLevel", scope: "chorus", group: "bass", change: 1 }]);
    expect(opsFromChoice("more_bass", "whole")).toEqual([{ op: "level", group: "bass", change: 1 }]);
    expect(opsFromChoice("melody_bells", "whole")).toEqual([{ op: "lead", to: "bell" }]);
  });

  it("part levels survive a share link", () => {
    const song = edit(base("techno"), "zachte drums in het einde").song;
    expect(decodeSong(encodeSong(song))).toEqual(song);
  });

  it("“minder bas” on a loud bass reads as a step down, not up (label fix)", () => {
    const loud = parseSong({ ...base(), mix: { drums: 2, bass: 4, chords: 2, melody: 2 } })!;
    expect(edit(loud, "minder bas").changes).toEqual(["Bas: extra luid → luid"]);
  });
});

describe("the melody's sound", () => {
  it("reads sounds from words and says they are synthesizers", () => {
    expect(leadFromText("met klokjes")).toBe("bell");
    expect(leadFromText("laat de melodie op een fluit lijken")).toBe("flute");
    expect(leadFromText("pianoachtig")).toBe("keys");
    expect(leadFromText("meer toetsen")).toBeNull(); // "toetsen" are the chords (an instrument level)
    expect(leadFromText("gewone klank")).toBe("style");
    const p = parseEdit("speel de melodie met een fluit");
    expect(p.ops).toEqual([{ op: "lead", to: "flute" }]);
    expect(p.notices[0]).toMatchObject({ kind: "approx" });
    expect(p.notices[0]!.message).toMatch(/Geen echte fluit/u);
  });

  it("changes only the sound: every note stays the same", () => {
    const song = base("ballad");
    const r = edit(song, "met klokjes");
    expect(r.song.music.lead).toBe("bell");
    expect({ ...r.song.music, lead: undefined }).toEqual({ ...song.music, lead: undefined });
    expect(changedBars(song, r.song)).toEqual([]);
    expect(r.changes).toEqual(["Klank van de melodie: de klank van de stijl → synth-klokjes"]);
    expect(decodeMusic(encodeMusic(r.song.music))).toEqual(r.song.music);
    expect(decodeSong(encodeSong(r.song))).toEqual(r.song);
  });
});

describe("structure in a new request", () => {
  const text = "Een vrolijk dance-nummer met een rustig begin en een groot refrein";

  it("a calm start does not make the whole song calm", () => {
    expect(musicFacts(text)).toMatchObject({ style: "dance", energy: null, mood: "bright" });
    // A text that IS the calm piece stays calm.
    expect(musicFacts("Een rustige intro voor mijn eerste nummer").energy).toBe("calm");
  });

  it("reads the parts and applies them on top of the plan", () => {
    expect(requestStructure(text).ops).toEqual([{ op: "feel", scope: "start", feel: "soft" }, { op: "feel", scope: "chorus", feel: "big" }]);
    const x = explainKeywords(text);
    expect(x.origins.parts).toBe("words");
    const { song } = songForRequest(x, text);
    const parts = arrangement(song);
    for (const i of scopeParts(song, "start")) expect(parts[i]!.feel).toBe("soft");
    for (const i of scopeParts(song, "chorus")) expect(parts[i]!.feel).toBe("big");
    expect(parts.filter((p) => p.feel).length).toBe(scopeParts(song, "start").length + scopeParts(song, "chorus").length);
  });

  it("instruments named for one part are not applied to the whole song", () => {
    const t = "Hiphop met veel bas in het refrein en klokjes";
    const x = explainKeywords(t);
    const { song } = songForRequest(x, t);
    expect(mixOf(song).bass).toBe(2);
    for (const i of scopeParts(song, "chorus")) expect(arrangement(song)[i]!.mix?.bass).toBe(4);
    expect(song.music.lead).toBe("bell");
    expect(x.origins.sound).toBe("words");
  });

  it("a part-only tempo is explained, not silently ignored", () => {
    const t = "Rock met een sneller refrein";
    const { notices } = songForRequest(explainKeywords(t), t);
    expect(notices.map((n) => n.message).join(" ")).toMatch(/tempo geldt voor het hele nummer/iu);
  });
});

describe("game music follows the game's own moments", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  it("builds up before timed game events and nowhere else", async () => {
    const { gameCueTimes, soundtrackPlan, soundtrackBars, gameBarEvents, CUE_SECONDS, startBarsFor } = await import("@/music/soundtrack");
    const m = musicFromDescription("synthwave", "neon race");
    const cues = gameCueTimes([{ trigger: { every: 20 }, warningSec: 2 }, { trigger: { scoreReaches: 5 }, warningSec: 0 }], 60);
    expect(cues).toEqual([22, 42]);
    const round = { countdownSec: 3, playSec: 60, timed: true };
    const plain = soundtrackPlan(m, round, 8, false);
    const plan = soundtrackPlan(m, round, 8, false, cues);
    expect(plain.cueBars).toEqual([]);
    expect(plan.cueBars.length).toBeGreaterThan(0);
    const bs = (4 * 60) / m.bpm;
    for (const b of plan.cueBars) {
      expect(b).toBeGreaterThanOrEqual(startBarsFor(m));
      // Each build-up bar ends within CUE_SECONDS before a moment.
      expect(cues.some((c) => (b + 1) * bs > c - CUE_SECONDS - bs && b * bs < c)).toBe(true);
    }
    const a = soundtrackBars(m, plain, false), z = soundtrackBars(m, plan, false);
    for (let bar = 0; bar < plan.countIn + plan.playBars; bar++) {
      const play = bar - plan.countIn;
      if (plan.cueBars.includes(play)) {
        expect(z(bar)!.some((e) => e.voice === "lead")).toBe(false);
        expect(z(bar)!.filter((e) => e.voice === "snare").length).toBeGreaterThan(a(bar)!.filter((e) => e.voice === "snare").length);
      } else expect(z(bar)).toEqual(a(bar));
    }
    // The same moment gives the same notes every time (deterministic).
    expect(gameBarEvents(m, 12, { rush: false, finale: false, cue: true })).toEqual(gameBarEvents(m, 12, { rush: false, finale: false, cue: true }));
  });
});
