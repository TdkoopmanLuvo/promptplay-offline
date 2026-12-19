import { describe, expect, it } from "vitest";
import { clipFrame } from "@/music/clip";
import {
  applyDjEdit, buildMix, describeMix, djFacts, djNotices, DjPlanSchema, djPlanFromWords, energyArc, fitTranspose, keysFit, mergeDjPlan,
  mixEvents, mixLayout, mixTimeline, parseDjEdit, parseDjMix, transitionGain, type DjMix, type DjPlan,
} from "@/music/dj";
import { HOUSE_TRACKS, type DjTrack } from "@/music/dj-catalog";
import { musicFromDescription } from "@/music/settings";
import { mixOf, parseSong } from "@/music/song";

const EXAMPLE = "Maak een energieke mix voor een zonnige autorit, met een rustige opbouw en een stevige overgang naar het einde.";
const tracks = new Map(HOUSE_TRACKS.map((t) => [t.id, t]));
const build = (idea: string, catalog: DjTrack[] = HOUSE_TRACKS) => { const { plan } = djPlanFromWords(idea); const b = buildMix(plan, catalog)!; return { plan, ...b }; };
const trackOf = (id: string) => tracks.get(id)!;

describe("the plan from an idea", () => {
  it("reads the example: sunny, calm start, energetic end, a hard switch into the last song", () => {
    const { plan, origins } = djPlanFromWords(EXAMPLE);
    expect(plan).toMatchObject({ mood: "bright", start: "calm", end: "wild", transition: "blend", lastTransition: "cut", tracks: 4, style: "mixed" });
    expect(origins).toMatchObject({ mood: "words", start: "words", end: "words", transition: "rule", style: "rule" });
  });

  it("reads counts, lengths, transition words and instruments; the AI fills the rest; words win", () => {
    expect(djFacts("donkere mix voor een nachtrit van 3 nummers met crossfades")).toMatchObject({ mood: "dark", tracks: 3, transition: "crossfade" });
    expect(djFacts("korte feestmix van 1 minuut met 2 nummers")).toMatchObject({ tracks: 2, seconds: 60, end: "wild" });
    expect(djFacts("rustige mix om bij te studeren")).toMatchObject({ start: "calm", end: "calm" });
    expect(djFacts("mix met lange overgangen en minder bas").transitionBars).toBe(16);
    expect(djFacts("funk mix met veel bas").levels).toEqual({ bass: 4 });
    expect(djFacts("een mix van mijn eigen nummers").preferMine).toBe(true);
    const m = mergeDjPlan({ style: "metal", mood: "dark", start: "wild", end: "wild", transition: "cut" }, "een zonnige mix met een rustige opbouw");
    expect(m.plan).toMatchObject({ style: "metal", mood: "bright", start: "calm", transition: "cut" });
    expect(m.origins).toMatchObject({ style: "ai", mood: "words", start: "words", end: "ai" });
    expect(DjPlanSchema.safeParse(m.plan).success).toBe(true);
  });

  it("says what it cannot do", () => {
    expect(djNotices("mix met de top 40 van Spotify").map((n) => n.message).join(" ")).toContain("streamingdiensten");
    expect(djNotices("mix zoals Avicii").map((n) => n.message).join(" ")).toContain("geen kopie of imitatie");
    expect(djNotices(EXAMPLE)).toEqual([]);
  });
});

describe("choosing songs for the idea", () => {
  it("the example: four different songs from calm to energetic, sunny, with explanations", () => {
    const { mix, picks } = build(EXAMPLE);
    expect(mix.segments).toHaveLength(4);
    expect(new Set(mix.segments.map((s) => s.track)).size).toBe(4);
    expect(energyArc({ start: "calm", end: "wild", tracks: 4 })).toEqual([0, 1, 1, 2]);
    expect(mix.segments.map((s) => s.energy)).toEqual([0, 1, 1, 2]);
    for (const s of mix.segments) expect(trackOf(s.track).song.music.color).toBe("bright");
    for (const p of picks) expect(p.reasons.length).toBeGreaterThan(0);
    expect(picks.every((p) => p.track.source === "house")).toBe(true);
    expect(mix.transitions.map((t) => t.kind)).toEqual(["blend", "blend", "cut"]);
  });

  it("tempo steps stay small and keys fit after transposing", () => {
    for (const idea of [EXAMPLE, "donkere nachtmix van 5 nummers", "metal en dance feest", "rustige mix om bij te studeren"]) {
      const { mix } = build(idea);
      for (let i = 1; i < mix.segments.length; i++) {
        const a = mix.segments[i - 1]!, b = mix.segments[i]!;
        expect(Math.max(a.bpm / b.bpm, b.bpm / a.bpm), idea).toBeLessThanOrEqual(1.085);
        const ka = trackOf(a.track).song.music, kb = trackOf(b.track).song.music;
        expect(keysFit({ root: (ka.root + a.transpose + 12) % 12, color: ka.color }, { root: (kb.root + b.transpose + 12) % 12, color: kb.color }), idea).toBe(true);
      }
    }
    expect(keysFit({ root: 0, color: "bright" }, { root: 9, color: "dark" })).toBe(true);
    expect(fitTranspose({ root: 0, color: "bright" }, { root: 1, color: "bright" })).toBe(-1);
  });

  it("a dark, calm idea chooses dark and calm songs; a style is honoured", () => {
    const dark = build("rustige donkere mix van 3 nummers voor de nacht");
    for (const s of dark.mix.segments) expect(trackOf(s.track).song.music.color).toBe("dark");
    expect(dark.mix.segments.every((s) => s.energy === 0)).toBe(true);
    const funk = build("funk mix van 3 nummers");
    expect(funk.mix.segments.every((s) => trackOf(s.track).song.music.style === "funk")).toBe(true);
  });

  it("the maker's own saved songs are used when asked, and labelled as theirs", () => {
    const song = parseSong({ v: 1, music: { ...musicFromDescription("dance", "mijn"), energy: 1, color: "bright", bpm: 122 }, form: "classic" })!;
    const mine: DjTrack = { id: "m-1", name: "Mijn zomerbeat", source: "mine", song };
    const { picks } = build("een zonnige mix van mijn eigen nummers", [...HOUSE_TRACKS, mine]);
    expect(picks.some((p) => p.track.id === "m-1" && p.reasons.includes("jouw eigen nummer"))).toBe(true);
  });

  it("is deterministic and respects the maximum length", () => {
    expect(build(EXAMPLE).mix).toEqual(build(EXAMPLE).mix);
    const long = build("mix van 8 nummers van 10 minuten");
    expect(mixLayout(long.mix, tracks).seconds).toBeLessThanOrEqual(602);
    const short = build("korte feestmix van 1 minuut met 2 nummers");
    expect(mixLayout(short.mix, tracks).seconds).toBeLessThan(75);
  });
});

describe("transitions", () => {
  const { mix } = build(EXAMPLE);
  const layout = mixLayout(mix, tracks);

  it("two songs overlap exactly the transition's bars, on the same bars at the same moment", () => {
    for (let i = 0; i < mix.transitions.length; i++) {
      const t = mix.transitions[i]!;
      const both = layout.bars.filter((b) => b.layers.some((l) => l.seg === i) && b.layers.some((l) => l.seg === i + 1));
      expect(both).toHaveLength(t.bars);
    }
    // Every bar starts where the one before ended: one continuous grid of bars.
    for (let b = 1; b < layout.bars.length; b++) expect(layout.bars[b]!.start).toBeCloseTo(layout.bars[b - 1]!.start + 240 / layout.bars[b - 1]!.bpm, 9);
  });

  it("the tempo ramps bar by bar from one song to the next", () => {
    const i = mix.transitions.findIndex((t) => t.bars > 0 && mix.segments[mix.transitions.indexOf(t)]!.bpm !== mix.segments[mix.transitions.indexOf(t) + 1]!.bpm);
    if (i < 0) return;
    const a = mix.segments[i]!.bpm, b = mix.segments[i + 1]!.bpm;
    const ramp = layout.bars.filter((bar) => bar.layers.some((l) => l.seg === i + 1 && l.role === "in")).map((bar) => bar.bpm);
    for (const x of ramp) expect(x).toBeGreaterThan(Math.min(a, b) - 1e-9), expect(x).toBeLessThan(Math.max(a, b) + 1e-9);
    const sorted = [...ramp].sort((p, q) => (a < b ? p - q : q - p));
    expect(ramp).toEqual(sorted);
  });

  it("crossfade keeps the power; blend swaps the bass halfway and never plays two bass lines", () => {
    for (const p of [0, 0.25, 0.5, 0.75, 0.99]) {
      expect(transitionGain("crossfade", "out", "melody", p) ** 2 + transitionGain("crossfade", "in", "melody", p) ** 2).toBeCloseTo(1, 6);
      expect(transitionGain("blend", "out", "bass", p) + transitionGain("blend", "in", "bass", p)).toBe(1);
    }
    expect(transitionGain("blend", "in", "drums", 0.25)).toBeGreaterThan(transitionGain("blend", "in", "melody", 0.25));
    expect(transitionGain("blend", "out", "melody", 0.6)).toBe(0);
  });

  it("the notes of the mix: both songs sound in a blend; a hard switch lands on a crash", () => {
    const ev = mixEvents(layout);
    const t0 = mix.transitions[0]!;
    const start = layout.bars[layout.segStarts[1]!]!.start, end = layout.bars[layout.segStarts[1]! + t0.bars]!.start;
    const inside = ev.filter((e) => e.time >= start && e.time < end);
    expect(new Set(inside.map((e) => e.seg))).toEqual(new Set([0, 1]));
    const bassOverlap = inside.filter((e) => e.event.voice === "bass");
    const mid = start + (end - start) / 2;
    expect(bassOverlap.filter((e) => e.time < mid - 0.01).every((e) => e.seg === 0)).toBe(true);
    expect(bassOverlap.filter((e) => e.time > mid + 0.01).every((e) => e.seg === 1)).toBe(true);
    const cutAt = layout.bars[layout.segStarts[3]!]!.start + 0.05;
    expect(ev.some((e) => e.seg === 3 && e.event.voice === "crash" && Math.abs(e.time - cutAt) < 1e-6)).toBe(true);
    // No gaps: notes all through the mix.
    for (let s = 0; s < layout.bars.at(-1)!.start - 2; s += 2) expect(ev.some((e) => e.time >= s && e.time < s + 2), `notes at ${s}s`).toBe(true);
  });

  it("describes each song and transition with times, tempo and key", () => {
    const d = describeMix(mix, tracks);
    expect(d.segments.map((s) => s.name)).toEqual(mix.segments.map((s) => trackOf(s.track).name));
    expect(d.transitions[2]).toMatch(/^3 → 4 bij \d:\d\d: Harde wissel op de maat; tempo/);
    expect(d.transitions[0]).toMatch(/Geleidelijk .* over \d+ maten/);
  });
});

describe("targeted changes to the mix", () => {
  const base = build(EXAMPLE);
  const apply = (text: string, m = base) => { const p = parseDjEdit(text); return { parsed: p, ...applyDjEdit(m.mix, m.picks, p.ops, m.plan, HOUSE_TRACKS) }; };
  const same = (a: DjMix, b: DjMix, except: (keyof DjMix)[]) => { for (const k of ["segments", "transitions", "levels"] as const) if (!except.includes(k)) expect(b[k], k).toEqual(a[k]); };

  it("maak de overgang langer: only transition lengths change", () => {
    const r = apply("maak de overgang langer");
    same(base.mix, r.mix, ["transitions"]);
    r.mix.transitions.forEach((t, i) => {
      const old = base.mix.transitions[i]!;
      if (old.kind === "cut") expect(t).toEqual({ kind: "crossfade", bars: 2 });
      else if (t.bars === old.bars) expect(r.notes.join(" ")).toContain(`Overgang ${i + 1} → ${i + 2} kan niet langer`);
      else expect(t.bars).toBeGreaterThan(old.bars);
    });
    expect(r.changes.length).toBeGreaterThan(0);
    expect(r.changes[0]).toMatch(/^Overgang \d → \d: \d+ → \d+ maten/);
    const one = apply("maak overgang 2 korter");
    expect(one.mix.transitions.filter((t, i) => JSON.stringify(t) !== JSON.stringify(base.mix.transitions[i]))).toHaveLength(1);
  });

  it("bouw rustiger op: only the first half gets calmer", () => {
    const r = apply("bouw rustiger op");
    same(base.mix, r.mix, ["segments"]);
    r.mix.segments.forEach((s, i) => {
      const o = base.mix.segments[i]!;
      expect(s.track).toBe(o.track);
      if (i >= 2) expect(s).toEqual(o);
      else expect(s.energy < o.energy || s.bpm < o.bpm).toBe(true);
    });
  });

  it("gebruik minder bas: only the bass level of the whole mix", () => {
    const r = apply("gebruik minder bas");
    same(base.mix, r.mix, ["levels"]);
    expect(r.mix.levels).toEqual({ bass: 1 });
    const layout = mixLayout(r.mix, tracks);
    expect(layout.songs.every((s) => mixOf(s).bass === 1)).toBe(true);
  });

  it("replace, remove, add and transition kind each touch one place", () => {
    const rep = apply("vervang nummer 2");
    expect(rep.mix.segments[1]!.track).not.toBe(base.mix.segments[1]!.track);
    expect([rep.mix.segments[0], rep.mix.segments[2], rep.mix.segments[3]]).toEqual([base.mix.segments[0], base.mix.segments[2], base.mix.segments[3]]);
    expect(rep.picks[1]!.track.id).toBe(rep.mix.segments[1]!.track);
    const rem = apply("haal nummer 3 weg");
    expect(rem.mix.segments.map((s) => s.track)).toEqual([0, 1, 3].map((i) => base.mix.segments[i]!.track));
    expect(rem.mix.transitions).toHaveLength(2);
    const add = apply("voeg een nummer toe");
    expect(add.mix.segments).toHaveLength(5);
    expect(add.mix.segments.slice(0, 3)).toEqual(base.mix.segments.slice(0, 3));
    const kind = apply("gebruik een crossfade als overgang");
    expect(kind.mix.transitions.every((t) => t.kind === "crossfade")).toBe(true);
    same(base.mix, kind.mix, ["transitions"]);
    expect(apply("maak het einde steviger").mix.segments.slice(0, 2)).toEqual(base.mix.segments.slice(0, 2));
  });

  it("asks when unclear, explains limits, and never breaks the mix", () => {
    expect(parseDjEdit("verander de overgang").question?.text).toBe("Wat wil je aan de overgang veranderen?");
    expect(parseDjEdit("doe iets leuks").question?.options.length).toBeGreaterThan(3);
    expect(parseDjEdit("zet er Spotify hits in").unsupported[0]).toContain("streamingdiensten");
    let m = base;
    for (let k = 0; k < 6; k++) { const r = apply("maak de overgang langer", m); m = { ...m, mix: r.mix, picks: r.picks }; }
    const r = apply("maak de overgang langer", m);
    expect(r.changes).toEqual([]);
    expect(r.notes.join(" ")).toMatch(/kan niet langer/);
    const two = build("korte feestmix van 1 minuut met 2 nummers");
    expect(applyDjEdit(two.mix, two.picks, parseDjEdit("haal nummer 1 weg").ops, two.plan, HOUSE_TRACKS).notes[0]).toContain("minstens 2");
    for (const text of ["maak de overgang langer", "bouw rustiger op", "gebruik minder bas", "vervang nummer 2", "haal het laatste nummer weg", "sneller", "korter", "langer", "maak het einde steviger", "zonder drums"]) {
      expect(parseDjMix(apply(text).mix), text).not.toBeNull();
    }
  });
});

describe("video on the whole mix", () => {
  it("the timeline covers the whole mix, labels the songs and follows every kick", () => {
    const { mix } = build(EXAMPLE);
    const layout = mixLayout(mix, tracks);
    const names = mix.segments.map((s) => trackOf(s.track).name);
    const tl = mixTimeline(layout, names);
    expect(tl.seconds).toBeCloseTo(layout.seconds, 6);
    expect(new Set(tl.sections.map((s) => s.label))).toEqual(new Set(names));
    expect(tl.sections[0]!.start).toBe(0);
    expect(tl.sections.at(-1)!.end).toBeCloseTo(layout.seconds - 2, 6);
    expect(tl.hits.at(-1)!.t).toBeGreaterThan(layout.seconds - 12);
    const kick = tl.hits.find((h) => h.voice === "kick" && h.t > layout.segTimes[2]! && h.vel > 0.6)!;
    expect(clipFrame(tl, kick.t).kick).toBeGreaterThan(0.4);
    expect(clipFrame(tl, layout.segTimes[3]! + 1).label).toBe(names[3]);
  });

  it("the plan for a short mix stays short (the video is recorded in real time)", () => {
    const { plan } = djPlanFromWords("korte feestmix van 1 minuut met 2 nummers");
    expect(plan satisfies DjPlan).toMatchObject({ tracks: 2, seconds: 60 });
  });
});
