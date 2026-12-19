import { describe, expect, it } from "vitest";
import { explainKeywords, explainMerge, musicFacts, songForRequest } from "@/music/plan";
import {
  applyEdit, durationSeconds, EDIT_CHOICES, EDIT_PARTS, findNotices, opsFromChoice, parseEdit, scopeParts, understandRequest, type EditOp,
} from "@/music/request";
import { musicFromDescription, STYLE_INFO } from "@/music/settings";
import {
  arrangement, decodeSong, encodeSong, maxSeconds, mixOf, parseSong, songBarEvents, songBars, songParts, songSeconds, withDuration, type Song,
} from "@/music/song";

const base = (style: Song["music"]["style"] = "dance", form: Song["form"] = "classic"): Song => ({ v: 1, music: musicFromDescription(style, "test"), form });
const allEvents = (song: Song) => { const out = []; for (let b = 0; ; b++) { const e = songBarEvents(song, b); if (e === null) break; out.push(e); } return out; };

/** Which song choices differ between two songs. */
function changed(a: Song, b: Song): string[] {
  const out: string[] = [];
  for (const k of ["style", "bpm", "seed", "root", "energy", "color"] as const) if (a.music[k] !== b.music[k]) out.push(k);
  if (a.form !== b.form) out.push("form");
  if ((a.length ?? "full") !== (b.length ?? "full")) out.push("length");
  if (JSON.stringify(a.parts ?? null) !== JSON.stringify(b.parts ?? null)) out.push("parts");
  const ma = mixOf(a), mb = mixOf(b);
  for (const g of ["drums", "bass", "chords", "melody"] as const) if (ma[g] !== mb[g]) out.push(`mix.${g}`);
  return out;
}
const edit = (song: Song, text: string) => {
  const p = parseEdit(text);
  return { parsed: p, ...applyEdit(song, p.ops) };
};

describe("understanding a new request", () => {
  it("reads genre, mood, tempo, instruments, structure and an exact duration", () => {
    const text = "Vrolijke zomerse dance van 45 seconden met veel bas, zachte drums en een grote drop";
    const x = explainKeywords(text);
    expect(x.plan).toMatchObject({ style: "dance", mood: "bright", form: "build_drop" });
    const extras = understandRequest(text);
    expect(extras.levels).toEqual({ bass: 4, drums: 1 });
    expect(extras.seconds).toBe(45);
    const { song } = songForRequest(x, text);
    expect(mixOf(song)).toMatchObject({ bass: 4, drums: 1, chords: 2, melody: 2 });
    expect(Math.abs(songSeconds(song) - 45)).toBeLessThan(5);
    expect(x.origins.instruments).toBe("words");
    expect(x.origins.length).toBe("words");
  });

  it("the AI's plan keeps the instrument and duration words on top", () => {
    const text = "rustige track zonder drums van 2 minuten";
    const x = explainMerge({ style: "dance", energy: "wild", mood: "dark", tempo: "fast", form: "build_drop" }, text);
    expect(x.plan.energy).toBe("calm");
    const { song } = songForRequest(x, text);
    expect(mixOf(song).drums).toBe(0);
    expect(Math.abs(songSeconds(song) - 120)).toBeLessThan(8);
    expect(allEvents(song).flat().some((e) => ["kick", "snare", "hat"].includes(e.voice))).toBe(false);
  });

  it("words about one instrument don't set the mood of the whole song", () => {
    expect(musicFacts("dance met zachte drums").energy).toBeNull();
    expect(musicFacts("rustige beat met harde bas").energy).toBe("calm");
    expect(musicFacts("rustige track zonder drums").energy).toBe("calm");
  });

  it("reads durations in words and numbers", () => {
    expect(durationSeconds("30 sec")).toBe(30);
    expect(durationSeconds("een liedje van 45 seconden")).toBe(45);
    expect(durationSeconds("anderhalve minuut")).toBe(90);
    expect(durationSeconds("2 min 30 sec")).toBe(150);
    expect(durationSeconds("twee minuten")).toBe(120);
    expect(durationSeconds("1,5 minuut")).toBe(90);
    expect(durationSeconds("een vrolijk nummer")).toBeNull();
    expect(durationSeconds("120 bpm")).toBeNull();
  });

  it("maps genres we don't have to the nearest style and says so", () => {
    // Styles that used to be approximated now exist.
    expect(musicFacts("chille lo-fi beat").style).toBe("lofi");
    expect(musicFacts("hiphop beat").style).toBe("hiphop");
    expect(musicFacts("een rock nummer").style).toBe("rock");
    expect(musicFacts("8-bit muziek voor een arcade game").style).toBe("chiptune");
    const n = understandRequest("een jazz nummer").notices;
    expect(n).toEqual([{ kind: "approx", message: expect.stringContaining("Lo-fi komt het dichtst bij") }]);
    // A supported style named next to it wins.
    expect(musicFacts("dance met een jazz gevoel").style).toBe("dance");
  });

  it("says plainly what it cannot make", () => {
    const has = (text: string, part: string) => expect(findNotices(text).map((n) => n.message).join(" ")).toContain(part);
    has("een liedje met zang over de zomer", "Zang, rap en songteksten");
    has("schrijf een songtekst", "Zang, rap en songteksten");
    has("dance met een saxofoon", "saxofoon zit er niet in");
    has("dance met een viool", "Geen echte viool: de stijl Orkestraal");
    has("een beat zoals Avicii", "geen kopie of imitatie");
    has("remix van een bekend nummer", "geen kopie of imitatie");
    has("een video van een dansende kat", "Echte AI-video");
    has("realistische video met mensen", "Echte AI-video");
    has("rustige piano", "Geen echte piano");
    // Not a copy: "zoals in een film" is a description, not an artist.
    expect(findNotices("spannend zoals in een film")).toEqual([]);
    expect(findNotices("vrolijke dance met veel bas en een neon video")).toEqual([]);
    // Too long: clamped and said.
    expect(understandRequest("een nummer van 10 minuten").notices.map((n) => n.message).join(" ")).toContain("hoogstens 4 minuten");
  });
});

describe("reading an edit", () => {
  it("maps plain words to one small operation each", () => {
    const ops = (t: string) => parseEdit(t).ops;
    expect(ops("maak het rustiger")).toEqual([{ op: "energy", dir: -1 }]);
    expect(ops("meer bas")).toEqual([{ op: "level", group: "bass", change: 1 }]);
    expect(ops("veel meer bas")).toEqual([{ op: "level", group: "bass", change: 2 }]);
    expect(ops("zonder drums")).toEqual([{ op: "level", group: "drums", change: "off" }]);
    expect(ops("meer bas en minder drums")).toEqual([{ op: "level", group: "bass", change: 1 }, { op: "level", group: "drums", change: -1 }]);
    expect(ops("sneller")).toEqual([{ op: "tempo", dir: 1 }]);
    expect(ops("zet het op 128 bpm")).toEqual([{ op: "bpm", bpm: 128 }]);
    expect(ops("maak het vrolijker")).toEqual([{ op: "mood", to: "bright" }]);
    expect(ops("maak er metal van")).toEqual([{ op: "style", to: "metal" }]);
    expect(ops("maak het 30 seconden")).toEqual([{ op: "duration", seconds: 30 }]);
    expect(ops("korter")).toEqual([{ op: "length", dir: -1 }]);
    expect(ops("een andere melodie")).toEqual([{ op: "melody" }]);
    expect(ops("maak het einde rustiger")).toEqual([{ op: "feel", scope: "end", feel: "soft" }]);
    expect(ops("laat het uitsterven")).toEqual([{ op: "feel", scope: "end", feel: "fade" }]);
    expect(ops("maak het refrein groter")).toEqual([{ op: "feel", scope: "chorus", feel: "big" }]);
    expect(ops("het begin langer")).toEqual([{ op: "partLength", scope: "start", dir: 1 }]);
    // A number of seconds about one part is not the whole song's length.
    expect(ops("maak het einde 10 seconden langer")).toEqual([{ op: "partLength", scope: "end", dir: 1 }]);
    // A scope carries over to the next clause.
    expect(ops("het einde: rustiger en langer")).toEqual([{ op: "feel", scope: "end", feel: "soft" }, { op: "partLength", scope: "end", dir: 1 }]);
    expect(ops("neon kleuren in de video")).toEqual([{ op: "theme", to: "neon" }]);
    expect(ops("gebruik golven")).toEqual([{ op: "visual", to: "waves" }]);
  });

  it("asks one question only when the change is unclear", () => {
    const end = parseEdit("verander alleen het einde");
    expect(end.ops).toEqual([]);
    expect(end.question?.text).toBe("Wat wil je aan het einde veranderen?");
    expect(end.question?.options.map((o) => o.label)).toEqual(["Rustiger einde", "Groter einde", "Laat het uitsterven", "Langer einde", "Korter einde"]);
    // Every option is itself an edit the rules read.
    for (const o of end.question!.options) expect(parseEdit(o.instruction).ops.length, o.instruction).toBe(1);
    expect(parseEdit("iets met de bas").question?.options.map((o) => o.label)).toEqual(["Meer bas", "Minder bas", "Zonder bas"]);
    expect(parseEdit("rustiger maar ook drukker").question?.text).toBe("Rustiger of drukker?");
    // Clear edits never ask.
    expect(parseEdit("meer bas").question).toBeNull();
    // Nothing readable: no ops, no question (the page then asks the local AI).
    expect(parseEdit("doe eens gek joh")).toEqual({ ops: [], notices: [], question: null });
  });

  it("an unsupported edit says so and changes nothing", () => {
    const song = base();
    const r = edit(song, "voeg zang toe");
    expect(r.parsed.ops).toEqual([]);
    expect(r.parsed.notices[0]!.kind).toBe("unsupported");
    expect(changed(song, r.song)).toEqual([]);
    const tempoEnd = parseEdit("maak het einde sneller");
    expect(tempoEnd.notices.map((n) => n.message).join(" ")).toContain("geldt voor het hele nummer");
  });
});

describe("applying an edit changes only what was asked", () => {
  it("rustiger: energy and tempo, never style, melody, key, structure or instruments", () => {
    const song = base("dance");
    const r = edit(song, "maak het rustiger");
    expect(changed(song, r.song).sort()).toEqual(["bpm", "energy"]);
    expect(r.song.music.energy).toBe(song.music.energy - 1);
    expect(r.song.music.bpm).toBeLessThan(song.music.bpm);
    expect(r.changes).toEqual([`Energie: normaal → rustig`, `Tempo: ${song.music.bpm} → ${r.song.music.bpm} BPM`]);
  });

  it("meer bas: only the bass level, and only bass notes get louder", () => {
    const song = base("funk");
    const r = edit(song, "meer bas");
    expect(changed(song, r.song)).toEqual(["mix.bass"]);
    expect(r.changes).toEqual(["Bas: normaal → luid"]);
    const before = allEvents(song).flat(), after = allEvents(r.song).flat();
    expect(after).toHaveLength(before.length);
    after.forEach((e, i) => {
      if (e.voice === "bass") expect(e.vel).toBeGreaterThan(before[i]!.vel);
      else expect(e).toEqual(before[i]);
    });
  });

  it("verander alleen het einde → rustiger einde: the rest of the song plays exactly the same", () => {
    const song = base("dance", "classic");
    const q = parseEdit("verander alleen het einde").question!;
    const r = edit(song, q.options.find((o) => o.label === "Rustiger einde")!.instruction);
    expect(changed(song, r.song)).toEqual(["parts"]);
    const sections = arrangement(r.song);
    const target = new Set(scopeParts(r.song, "end"));
    sections.forEach((s, i) => expect(s.feel ?? null).toBe(target.has(i) ? "soft" : null));
    // Same parts and lengths as before, so the same bars line up.
    expect(songParts(r.song).map((p) => [p.kind, p.bars])).toEqual(songParts(song).map((p) => [p.kind, p.bars]));
    const firstChanged = sections[Math.min(...target)]!.startBar;
    for (let b = 0; b < songBars(song); b++) {
      const a = songBarEvents(song, b)!, z = songBarEvents(r.song, b)!;
      if (b < firstChanged) expect(z).toEqual(a);
      else {
        const sum = (ev: typeof a) => ev.reduce((n, e) => n + e.vel, 0);
        expect(sum(z)).toBeLessThan(sum(a) + 1e-9);
      }
    }
  });

  it("uitsterven fades the last part bar by bar", () => {
    const song = base("dance", "build_drop");
    const r = edit(song, "laat het einde uitsterven");
    const last = arrangement(r.song).at(-2)!;
    expect(last.feel).toBe("fade");
    const loud = (b: number) => songBarEvents(r.song, b)!.reduce((n, e) => n + e.vel, 0);
    expect(loud(last.startBar + last.bars - 1)).toBeLessThan(loud(last.startBar) * 0.5);
  });

  it("several edits in a row keep every earlier choice", () => {
    let song = base("dance");
    for (const t of ["meer bas", "maak het einde groter", "zonder drums"]) song = edit(song, t).song;
    expect(mixOf(song)).toMatchObject({ bass: 3, drums: 0 });
    expect(arrangement(song).some((s) => s.feel === "big")).toBe(true);
    const next = edit(song, "sneller").song;
    expect(changed(song, next)).toEqual(["bpm"]);
    // Style change keeps structure, levels and melody seed.
    const funk = edit(song, "maak er funk van").song;
    expect(changed(song, funk).filter((k) => k !== "bpm")).toEqual(["style"]);
  });

  it("explains limits instead of silently doing nothing", () => {
    const slow: Song = { ...base("ballad"), music: { ...base("ballad").music, energy: 0, bpm: STYLE_INFO.ballad.range[0] } };
    const r = edit(slow, "rustiger");
    expect(changed(slow, r.song)).toEqual([]);
    expect(r.notes[0]).toContain("Rustiger kan niet");
    const loud = parseSong({ ...base(), mix: { drums: 2, bass: 4, chords: 2, melody: 2 } })!;
    expect(edit(loud, "meer bas").notes).toEqual(["Bas staat al op extra luid."]);
    expect(edit(base("dance"), "zet het op 200 bpm").notes[0]).toContain("past niet bij Dance");
    const allOff = parseSong({ ...base(), mix: { drums: 0, bass: 0, chords: 0, melody: 2 } })!;
    expect(edit(allOff, "zonder melodie").notes).toEqual(["Dan is er niets meer te horen; dat doen we niet."]);
    expect(edit(base("dance", "short_loop"), "maak het refrein groter").song).toBeTruthy();
    const noChorus = parseSong({ ...base(), parts: [{ kind: "intro", bars: 2 }, { kind: "verse", bars: 8 }, { kind: "outro", bars: 1 }] })!;
    expect(edit(noChorus, "maak het refrein groter").notes[0]).toContain("geen refrein");
  });

  it("every choice the local AI may make becomes a valid song", () => {
    const song = base("metal");
    for (const c of EDIT_CHOICES) for (const p of EDIT_PARTS) {
      const ops: EditOp[] = opsFromChoice(c, p);
      if (c === "unclear") { expect(ops).toEqual([]); continue; }
      const r = applyEdit(song, ops);
      expect(parseSong(r.song), `${c}/${p}`).not.toBeNull();
      expect(r.changes.length + r.notes.length, `${c}/${p}`).toBeGreaterThan(0);
    }
  });
});

describe("song codes, durations and levels", () => {
  it("share codes keep instrument levels and part feels; old codes still open", () => {
    let song = base("funk");
    song = edit(song, "meer bas en zonder drums").song;
    song = edit(song, "laat het einde uitsterven").song;
    const code = encodeSong(song);
    expect(code).toMatch(/~P.*f.*~M0322$/u);
    expect(decodeSong(code)).toEqual(song);
    const old = encodeSong(base("funk"));
    expect(decodeSong(old)).toEqual(base("funk"));
    expect(decodeSong(`${old}~M9999`)).toBeNull();
    expect(decodeSong(`${old}~Pc8x`)).toBeNull();
  });

  it("any duration from 10 s to 4 min fits the tempo", () => {
    const song = base("dance");
    for (const s of [12, 15, 30, 45, 60, 90, 150, 240]) {
      const d = withDuration(song, s);
      const want = Math.min(s, maxSeconds(song.music.bpm));
      expect(Math.abs(songSeconds(d) - want), `${s}s`).toBeLessThanOrEqual(Math.max(4, want * 0.06));
      expect(d.music).toEqual(song.music);
    }
    expect(withDuration(song, 30).length).toBe("30");
    const fast = { ...base("metal"), music: { ...base("metal").music, bpm: 168 } };
    expect(songSeconds(withDuration(fast, 600))).toBeLessThanOrEqual(maxSeconds(168) + 2);
  });

  it("level 0 removes a group, other groups are untouched", () => {
    const song = parseSong({ ...base("dance"), mix: { drums: 2, bass: 2, chords: 0, melody: 2 } })!;
    const voices = new Set(allEvents(song).flat().map((e) => e.voice));
    for (const v of ["pad", "stab", "guitar"]) expect(voices.has(v as never)).toBe(false);
    expect(voices.has("lead")).toBe(true);
    expect(voices.has("kick")).toBe(true);
  });
});

describe("instrument levels for one part (since 30 Nov: only that part changes)", () => {
  it("changes the level in that part only", () => {
    const p = parseEdit("zet de drums wat zachter in het refrein");
    expect(p.ops).toEqual([{ op: "partLevel", scope: "chorus", group: "drums", change: -1 }]);
    expect(p.question).toBeNull();
  });
  it("still changes the level for the whole song", () => {
    expect(parseEdit("meer bas").ops).toEqual([{ op: "level", group: "bass", change: 1 }]);
    expect(parseEdit("minder drums").ops).toEqual([{ op: "level", group: "drums", change: -1 }]);
  });
});

describe("length after 'nummer van' is not a copy request (iPhone run, 28 Nov)", () => {
  it("says nothing about copies for a length", () => {
    expect(findNotices("Een vrolijk dance-nummer van ongeveer een minuut met veel energie")).toEqual([]);
    expect(findNotices("een liedje van 30 seconden")).toEqual([]);
    expect(findNotices("een nummer van twee minuten")).toEqual([]);
  });
  it("still refuses someone else's song", () => {
    expect(findNotices("een nummer van Avicii").map((n) => n.kind)).toContain("unsupported");
    expect(findNotices("een cover van Bohemian Rhapsody").map((n) => n.kind)).toContain("unsupported");
  });
});
