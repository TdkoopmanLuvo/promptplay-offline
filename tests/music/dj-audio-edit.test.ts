import { describe, expect, it } from "vitest";
import { djPlanFromWords, parseDjEdit } from "@/music/dj";
import { buildAudioMix, chooseTracks, fileMeta, houseMeta, layoutMix, MIX_RATE, renderAudioMix, type AudioTrackMeta } from "@/music/dj-audio";
import { applyAudioEdit, type DjState } from "@/music/dj-audio-edit";
import { audioMixTimeline } from "@/music/dj-audio-video";
import { HOUSE_TRACKS, masterSong } from "@/music/dj-catalog";
import { clipFrame } from "@/music/clip";

const pool = HOUSE_TRACKS.map((t) => houseMeta(t.id, t.name, masterSong(t)));
const metas = new Map(pool.map((m) => [m.id, m]));

function stateFor(idea: string): DjState {
  const { plan } = djPlanFromWords(idea);
  return { plan, rows: chooseTracks(plan, pool), choices: [], tempo: 0, bassDb: 0 };
}
function mixOf(st: DjState) {
  const m = buildAudioMix(st.rows.map((r) => metas.get(r.id)!), st.plan)!;
  if (st.tempo) m.tempo = st.tempo;
  if (st.bassDb) m.bassDb = st.bassDb;
  return m;
}
function edit(st: DjState, words: string) {
  const mix = mixOf(st);
  return applyAudioEdit(st, parseDjEdit(words).ops, pool, mix, layoutMix(mix, metas).seconds);
}

describe("editing an audio mix in words", () => {
  it("changes only what was asked, and says what changed", () => {
    const st = stateFor("energieke dance mix van 4 nummers");
    const longer = edit(st, "maak de overgang langer");
    expect(longer.changes.length).toBeGreaterThan(0);
    expect(longer.state.rows).toEqual(st.rows);
    expect(longer.state.choices.some((c) => c?.bars === 16)).toBe(true);

    const bass = edit(st, "gebruik minder bas");
    expect(bass.state.bassDb).toBeLessThan(0);
    expect(bass.state.rows).toEqual(st.rows);

    const faster = edit(st, "maak het sneller");
    expect(faster.state.tempo).toBeCloseTo(0.04);
    const layout = layoutMix(mixOf(faster.state), metas);
    expect(layout.grid[0]!.bpm).toBeCloseTo(metas.get(st.rows[0]!.id)!.bpm * 1.04);

    const replaced = edit(st, "vervang nummer 2");
    // The new track 2 can still be beat-matched with both neighbours when the old one could.
    const near = (a: string, b: string) => Math.abs(Math.log(metas.get(a)!.bpm / metas.get(b)!.bpm)) <= Math.log(1.1);
    if (near(st.rows[0]!.id, st.rows[1]!.id) && near(st.rows[1]!.id, st.rows[2]!.id)) {
      expect(near(replaced.state.rows[0]!.id, replaced.state.rows[1]!.id) && near(replaced.state.rows[1]!.id, replaced.state.rows[2]!.id)).toBe(true);
    }
    expect(replaced.state.rows[1]!.id).not.toBe(st.rows[1]!.id);
    expect(replaced.state.rows[0]).toEqual(st.rows[0]);
    expect(replaced.state.rows[2]).toEqual(st.rows[2]);

    const removed = edit(st, "haal nummer 3 weg");
    expect(removed.state.rows).toHaveLength(st.rows.length - 1);

    const calmer = edit(st, "bouw rustiger op");
    if (st.plan.start !== "calm") expect(calmer.state.plan.start).not.toBe(st.plan.start);
    else expect(calmer.notes.length + calmer.changes.length).toBeGreaterThan(0);

    const longerMix = edit(st, "maak de mix langer");
    expect(longerMix.state.plan.seconds).toBeGreaterThan(layoutMix(mixOf(st), metas).seconds);
  });

  it("says plainly what cannot be done on recordings", () => {
    const st = stateFor("dance mix van 3 nummers");
    const r = edit(st, "minder drums");
    expect(r.changes).toEqual([]);
    expect(r.notes.join(" ")).toMatch(/niet apart/);
  });
});

describe("mix length", () => {
  it("a mix asked for 10 minutes with 8 tracks comes out close to 10 minutes", () => {
    const { plan } = djPlanFromWords("Een lange mix van 8 nummers van ongeveer 10 minuten, van rustig naar energiek");
    const rows = chooseTracks(plan, pool);
    const secs = layoutMix(buildAudioMix(rows.map((r) => metas.get(r.id)!), plan)!, metas).seconds;
    expect(plan.seconds).toBe(600);
    expect(secs).toBeGreaterThan(540);
    expect(secs).toBeLessThan(690);
  });
});

describe("music video on an audio mix", () => {
  it("finds kicks, bass and parts in the mix's own sound", async () => {
    // Two short real-audio test tracks (kick on every beat) mixed with the audio DJ.
    const R = MIX_RATE;
    const track = (bpm: number) => {
      const x = new Float32Array(R * 40);
      for (let k = 0; 0.05 + k * 60 / bpm < 40; k++) {
        const t0 = Math.floor((0.05 + k * 60 / bpm) * R);
        for (let i = 0; i < 0.15 * R && t0 + i < x.length; i++) x[t0 + i]! += 0.7 * Math.sin(2 * Math.PI * (50 + 100 * Math.exp(-i / R * 30)) * i / R) * Math.exp(-i / R * 14);
      }
      return x;
    };
    const a = track(120), b = track(124);
    const ms = new Map<string, AudioTrackMeta>([
      ["a", fileMeta("a", "A", 40, { bpm: 120, firstBeat: 0.05, confidence: 1 }, -14)],
      ["b", fileMeta("b", "B", 40, { bpm: 124, firstBeat: 0.05, confidence: 1 }, -14)],
    ]);
    const mix = buildAudioMix([...ms.values()], { transition: "blend", lastTransition: null, transitionBars: null, seconds: null })!;
    const res = await renderAudioMix(mix, ms, async (id) => (id === "a" ? a : b));
    const tl = audioMixTimeline(res.pcm, res.rate, res.layout);
    const kicks = tl.hits.filter((h) => h.voice === "kick");
    // About one kick per beat over the whole mix.
    expect(kicks.length).toBeGreaterThan(res.seconds * 1.6);
    expect(tl.hits.some((h) => h.voice === "bass")).toBe(true);
    expect(tl.hits.some((h) => h.voice === "crash")).toBe(true);
    expect(tl.sections.map((s) => s.label)).toEqual(expect.arrayContaining(["A", "B"]));
    // The picture pulses on a kick.
    const k = kicks[5]!;
    expect(clipFrame(tl, k.t + 0.01).kick).toBeGreaterThan(clipFrame(tl, k.t + 0.25).kick);
  });
});
