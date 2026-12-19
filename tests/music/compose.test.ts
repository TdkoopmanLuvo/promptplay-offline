import { describe, expect, it } from "vitest";
import { barEvents, outroEvents, stingEvents, type NoteEvent } from "@/music/compose";
import { MUSIC_STYLES, musicFromDescription } from "@/music/settings";

const voices = (events: NoteEvent[]) => new Set(events.map((e) => e.voice));
const melody = (m: ReturnType<typeof musicFromDescription>) =>
  Array.from({ length: 8 }, (_, bar) => barEvents(m, "main", bar).filter((e) => e.voice === "lead").map((e) => `${bar}:${e.step}:${e.midi[0]}`)).flat();

describe("composer", () => {
  it("is deterministic: every device computes the same notes", () => {
    const m = musicFromDescription("dance", "vrolijk");
    for (let bar = -2; bar < 16; bar++) {
      for (const section of ["intro", "main", "rush"] as const) expect(barEvents(m, section, bar)).toEqual(barEvents({ ...m }, section, bar));
    }
  });

  it("gives every style drums, bass, chords and a melody within valid ranges", () => {
    for (const style of MUSIC_STYLES) {
      for (const mood of ["", "rustig", "wild", "donker", "vrolijk"]) {
        const m = musicFromDescription(style, mood);
        const all: NoteEvent[] = [];
        for (let bar = 0; bar < 8; bar++) all.push(...barEvents(m, "main", bar));
        const v = voices(all);
        // Ambient has no beat unless the music is wild.
        const beat = style !== "ambient" || m.energy === 2;
        expect(v.has("kick")).toBe(beat);
        if (beat) expect(v.has("snare") || v.has("ghost")).toBe(true);
        expect(v.has("bass")).toBe(true);
        expect(v.has("lead")).toBe(true);
        expect(v.has("pad") || v.has("stab") || v.has("guitar")).toBe(true);
        for (const e of all) {
          expect(e.step).toBeGreaterThanOrEqual(0);
          expect(e.step).toBeLessThan(16);
          expect(e.vel).toBeGreaterThan(0);
          expect(e.vel).toBeLessThanOrEqual(1);
          expect(e.len).toBeGreaterThan(0);
          for (const n of e.midi) { expect(n).toBeGreaterThanOrEqual(24); expect(n).toBeLessThanOrEqual(108); }
        }
      }
    }
  });

  it("makes a different melody for a different seed or style", () => {
    const a = musicFromDescription("funk", "");
    const b = musicFromDescription("funk", "", 1);
    expect(melody(a)).not.toEqual(melody(b));
    expect(melody(musicFromDescription("ballad"))).not.toEqual(melody(musicFromDescription("metal")));
  });

  it("changes audibly at the start, during a speed-up and at the end", () => {
    for (const style of MUSIC_STYLES) {
      const m = musicFromDescription(style);
      const intro = barEvents(m, "intro", -1);
      const first = barEvents(m, "main", 0);
      const soft = style === "ambient" || style === "orchestral";
      if (!soft) expect(intro.filter((e) => e.voice === "snare").length).toBeGreaterThanOrEqual(6); // roll into the start
      else expect(intro.some((e) => e.voice === "pad")).toBe(true); // calm styles start with a held chord
      if (style !== "lofi" && style !== "ambient") expect(first.some((e) => e.voice === "crash" && e.step === 0)).toBe(true); // start hit
      expect(intro.some((e) => e.voice === "lead")).toBe(false);
      const main = barEvents(m, "main", 1);
      const rush = barEvents(m, "rush", 1);
      expect(rush.length).toBeGreaterThan(main.length);
      const top = (es: NoteEvent[]) => Math.max(...es.filter((e) => e.voice === "lead").flatMap((e) => e.midi), 0);
      const anyLeadBar = [0, 1, 2, 3].find((bar) => barEvents(m, "main", bar).some((e) => e.voice === "lead"))!;
      expect(top(barEvents(m, "rush", anyLeadBar))).toBe(top(barEvents(m, "main", anyLeadBar)) + 12);
      expect(stingEvents(m, 3)).toHaveLength(3);
      expect(outroEvents(m).some((e) => e.voice === "pad" && e.len >= 16)).toBe(true);
    }
  });
});
