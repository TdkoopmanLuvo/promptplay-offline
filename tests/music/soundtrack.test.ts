import { describe, expect, it } from "vitest";
import { barEvents, chordDegree, degreeToMidi } from "@/music/compose";
import { decodeMusic, encodeMusic, MUSIC_STYLES, musicFromDescription } from "@/music/settings";
import {
  cycleOf, endScreenEvents, gameBarEvents, gameMusicFromRules, gameMusicText, gamePhase, OUTRO_BARS, soundtrackBars, soundtrackPlan, START_BARS, startBarsFor,
} from "@/music/soundtrack";

const DRUMS = new Set(["kick", "snare", "ghost", "hat", "openhat", "crash"]);

describe("game soundtrack", () => {
  it("follows the round: calm start, a 32-bar cycle, no end to run out of", () => {
    expect(gamePhase(0).phase).toBe("start");
    expect(gamePhase(START_BARS).phase).toBe("groove_a");
    expect(gamePhase(START_BARS + 8).phase).toBe("groove_b");
    expect(gamePhase(START_BARS + 16).phase).toBe("break");
    expect(gamePhase(START_BARS + 20).phase).toBe("build");
    expect(gamePhase(START_BARS + 24).phase).toBe("peak");
    expect(gamePhase(START_BARS + 32)).toEqual(gamePhase(START_BARS));
    expect(gamePhase(START_BARS + 32 * 50 + 17)).toEqual(gamePhase(START_BARS + 17));
    for (const style of MUSIC_STYLES) {
      const m = musicFromDescription(style);
      // A 10-minute round: every bar of play has notes (seamless, never silent).
      const bars = Math.ceil(600 / ((16 * 15) / m.bpm));
      for (let bar = 0; bar < bars; bar++) expect(gameBarEvents(m, bar).length, `${style} bar ${bar}`).toBeGreaterThan(0);
    }
  });

  it("the calm start lasts about 12 seconds whatever the tempo (4 to 8 bars)", () => {
    for (const style of MUSIC_STYLES) {
      const m = musicFromDescription(style);
      const S = startBarsFor(m), bar = (16 * 15) / m.bpm;
      expect(S).toBeGreaterThanOrEqual(4); expect(S).toBeLessThanOrEqual(START_BARS);
      if (S > 4 && S < START_BARS) expect(Math.abs(S * bar - 12)).toBeLessThanOrEqual(bar);
      expect(gamePhase(S - 1, S).phase).toBe("start");
      expect(gamePhase(S, S).phase).toBe("groove_a");
    }
  });

  it("starts calm, varies the melody, and lifts in the finale", () => {
    for (const style of MUSIC_STYLES) {
      const m = musicFromDescription(style);
      for (let bar = 0; bar < 4; bar++) expect(gameBarEvents(m, bar).some((e) => e.voice === "lead")).toBe(false);
      const vel = (bar: number) => gameBarEvents(m, bar).reduce((s, e) => s + e.vel, 0);
      const S = startBarsFor(m);
      expect(vel(0)).toBeLessThan(vel(S));
      const fin = gameBarEvents(m, S + 1, { rush: false, finale: true });
      expect(fin.length).toBeGreaterThan(gameBarEvents(m, S + 1).length);
      // End screen: chords and melody, no drums.
      for (let k = 0; k < 8; k++) expect(endScreenEvents(m, k).some((e) => DRUMS.has(e.voice))).toBe(false);
    }
  });

  it("groove B plays a different melody than groove A", () => {
    let differ = 0;
    for (const style of MUSIC_STYLES) {
      const m = musicFromDescription(style);
      const lead = (bar: number) => JSON.stringify(gameBarEvents(m, bar).filter((e) => e.voice === "lead").map((e) => [e.step, e.midi]));
      const S = startBarsFor(m);
      if ([0, 1, 2, 3, 4, 5, 6, 7].some((k) => lead(S + k) !== lead(S + 8 + k))) differ++;
    }
    expect(differ).toBe(MUSIC_STYLES.length);
  });

  it("makes a fixed soundtrack that covers the whole round, with an end screen when chosen", () => {
    const m = musicFromDescription("chiptune");
    const plan = soundtrackPlan(m, { countdownSec: 3, playSec: 90, timed: true });
    const barSec = (16 * 15) / m.bpm;
    expect(plan.playBars * barSec).toBeGreaterThanOrEqual(90);
    expect(plan.finaleBars).toBeGreaterThan(0);
    const bars = soundtrackBars(m, plan, true);
    let n = 0;
    while (bars(n) !== null) n++;
    expect(n).toBe(plan.countIn + plan.playBars + OUTRO_BARS + plan.endScreenBars);
    const quiet = soundtrackBars(m, plan, false);
    let q = 0;
    while (quiet(q) !== null) q++;
    expect(q).toBe(plan.countIn + plan.playBars + OUTRO_BARS);
    expect(plan.seconds).toBeGreaterThan(93);
    // Without the end screen the file stops after the closing chord: no silent tail.
    const short = soundtrackPlan(m, { countdownSec: 3, playSec: 90, timed: true }, 8, false);
    expect(plan.seconds - short.seconds).toBeCloseTo(8 * barSec, 5);
  });

  it("keeps the end-screen choice in the share code", () => {
    const m = { ...musicFromDescription("orchestral", "episch"), end: "loop" as const };
    expect(encodeMusic(m)).toMatch(/^orchestral\.\d+\.\d+\.[0-2][db]\.\d+\.l$/);
    expect(decodeMusic(encodeMusic(m))).toEqual(m);
    const plain = musicFromDescription("dnb");
    expect(decodeMusic(encodeMusic(plain))).toEqual(plain);
  });

  it("picks music that fits the game from its own text with fixed rules", () => {
    const g = (title: string, theme: string, description = "") => gameMusicFromRules({ title, description, theme, goal: "" }).music.style;
    expect(g("Ridders en draken", "lava")).toBe("orchestral");
    expect(g("Muntjesjacht", "neon")).toBe("chiptune");
    expect(g("Neon race", "candy")).toBe("synthwave");
    expect(g("IJsvlakte", "ice")).toBe("ambient");
    expect(g("Ontwijk alles", "forest")).toBe("orchestral");
    expect(g("Ontwijk alles", "candy")).toBe("chiptune");
    const text = gameMusicText({ title: "Lava Run", description: "Ren weg voor de lava.", theme: "lava", goal: "Stay alive for 60 seconds." });
    expect(text.length).toBeLessThanOrEqual(200);
    expect(text).toContain("Lava Run");
  });
});

describe("a long round does not repeat itself", () => {
  const print = (m: ReturnType<typeof musicFromDescription>, from: number, n: number) =>
    JSON.stringify(Array.from({ length: n }, (_, k) => gameBarEvents(m, from + k).map((e) => [e.step, e.voice, e.midi, Math.round(e.vel * 100)]).sort()));

  it("every 32-bar cycle of a 5-minute round sounds different; exact repeats only after 6 cycles", () => {
    for (const style of MUSIC_STYLES) {
      const m = musicFromDescription(style);
      const S = startBarsFor(m);
      const cycles = Array.from({ length: 6 }, (_, c) => print(m, S + 32 * c, 32));
      expect(new Set(cycles).size, style).toBe(6);
      expect(print(m, S + 32 * 6, 32)).toBe(cycles[0]);
      expect(cycleOf(S + 32 * 2 + 5, S)).toBe(2);
      // No 8-bar phrase is played twice in a row anywhere in a 300-second round.
      const bars = Math.ceil(300 / ((16 * 15) / m.bpm));
      let prev = "";
      for (let b = START_BARS; b + 8 <= bars; b += 8) {
        const p = print(m, b, 8);
        expect(p, `${style} bar ${b}`).not.toBe(prev);
        prev = p;
      }
    }
  });

  it("the other melodies fit the chords as well as the theme does (same progression)", () => {
    for (const style of MUSIC_STYLES) {
      const m = musicFromDescription(style);
      // Share of melody notes on the strong beats that are chord tones (triad or seventh) of that bar.
      const rate = (variant: number) => {
        let hit = 0, n = 0;
        for (let b = START_BARS; b < START_BARS + 32; b++) {
          const pcs = new Set([0, 2, 4, 6].map((k) => degreeToMidi(m, chordDegree(m, b) + k, 60) % 12));
          for (const e of barEvents(m, "main", b, variant)) if (e.voice === "lead" && e.step % 8 === 0) { n++; if (pcs.has(e.midi[0]! % 12)) hit++; }
        }
        return hit / Math.max(1, n);
      };
      const theme = rate(0);
      for (const v of [1, 2, 3, 4]) expect(rate(v), `${style} variant ${v}`).toBeGreaterThanOrEqual(theme - 0.2);
      // And the accompaniment never changes with the melody variant.
      const acc = (v: number) => JSON.stringify(barEvents(m, "main", START_BARS + 3, v).filter((e) => e.voice !== "lead"));
      expect(acc(3)).toBe(acc(0));
    }
  });

  it("phrases end with a fill", () => {
    const m = musicFromDescription("rock");
    const last = gameBarEvents(m, startBarsFor(m) + 7);
    expect(last.filter((e) => e.voice === "snare" && e.step >= 10).length).toBeGreaterThanOrEqual(4);
  });
});

describe("styles sound different", () => {
  /** A fingerprint of what the composer writes for a style: drums, rhythm and instruments. */
  function fingerprint(style: (typeof MUSIC_STYLES)[number]) {
    const m = musicFromDescription(style);
    const es = [0, 1, 2, 3].flatMap((b) => barEvents(m, "main", b));
    const steps = (v: string) => [...new Set(es.filter((e) => e.voice === v).map((e) => e.step))].sort((a, b) => a - b).join(",");
    const voices = [...new Set(es.map((e) => e.voice))].sort().join(",");
    return `${steps("kick")}|${steps("snare")}|${steps("bass")}|${voices}|${m.bpm}`;
  }
  it("gives every style its own rhythm, instruments or tempo", () => {
    const prints = MUSIC_STYLES.map(fingerprint);
    expect(new Set(prints).size).toBe(MUSIC_STYLES.length);
  });
});
