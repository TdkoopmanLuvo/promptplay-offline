"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { planSource } from "./plan-source";
import { COMMON_DJ_EDITS, djNotices, DjPlanSchema, djPlanFromWords, parseDjEdit, TRANSITION_LABEL, TRANSITIONS, type DjEditOp, type DjOrigins, type DjPlan, type TransitionKind } from "@/music/dj";
import { applyAudioEdit, bassDbFromLevel, type DjState } from "@/music/dj-audio-edit";
import { audioMixTimeline } from "@/music/dj-audio-video";
import { clipFromRequest, type Clip } from "@/music/clip";
import { HOUSE_TRACKS, masterSong } from "@/music/dj-catalog";
import { MusicClip, type ClipMedia } from "./MusicClip";
import { PREVIEW_NOTE, previewLeft } from "@/music/preview";
import {
  AUDIO_TRANSITION_LABEL, buildAudioMix, chooseTracks, houseMeta, layoutMix, MIX_RATE, renderAudioMix, transitionFor, wavBytes,
  type AudioMix, type AudioTrackMeta, type MixResult,
} from "@/music/dj-audio";
import { analyseFile, decodeMono, fetchManifest, HOUSE_META, loadMaster, type Manifest } from "@/music/dj-audio-load";
import { loadSongs, type SavedSong } from "@/music/library";
import { renderSongBuffer } from "@/music/render";
import { MUSIC_STYLES, STYLE_INFO } from "@/music/settings";
import type { Notice } from "@/music/request";
import { mmss } from "@/music/song";
import { exampleFromHash } from "./start-examples";
import { WAITS } from "./error-help";

/**
 * The AI-DJ page, on real audio.
 *
 * 1. The maker describes a mix. The local AI fills in a plan (style, mood, energy at the start and the
 *    end, transition); words in the idea always win; without AI, fixed rules make the plan.
 * 2. Fixed rules choose audio tracks for that plan from the PromptPlay masters (and the maker's own
 *    files, when added) and explain why. The maker can reorder, replace, remove and add tracks and
 *    change each transition.
 * 3. The browser mixes the audio: beat grid, time-stretch to one tempo during transitions, EQ bass
 *    swap on a bar line, equal loudness, limiter. The result is one WAV file to play and download.
 * Only the idea text goes to the server (for the plan); the maker's own files never leave the device.
 */

const EXAMPLES = [
  "Een energieke mix voor een zonnige autorit, met een rustige opbouw en een stevige finale",
  "Retro game-avond: chiptune en synthwave, vier nummers",
  "Rustige lo-fi mix om bij te studeren",
  "Donkere techno voor een nachtrit van 3 nummers",
];
const AI_BUDGET_MS = 50_000;
const ORIGIN_LABEL = { ai: "Lokale AI", words: "Jouw woorden", rule: "Vaste regel" } as const;
const CHOICE_LABEL: Record<keyof DjOrigins, string> = { style: "Stijl", mood: "Sfeer", start: "Energie begin", end: "Energie einde", transition: "Overgang" };
const ENERGY_WORD = { calm: "Rustig", normal: "Normaal", wild: "Energiek" } as const;
const planValue = (plan: DjPlan, k: keyof DjOrigins): string => ({
  style: plan.style === "mixed" ? "Gemengd" : STYLE_INFO[plan.style].label,
  mood: plan.mood === "mixed" ? "Gemengd" : plan.mood === "bright" ? "Vrolijk" : "Donker",
  start: ENERGY_WORD[plan.start],
  end: ENERGY_WORD[plan.end],
  transition: TRANSITION_LABEL[plan.transition] + (plan.lastTransition ? `; naar het einde: ${TRANSITION_LABEL[plan.lastTransition].toLowerCase()}` : ""),
}[k]);
const ENERGY_LABEL = ["rustig", "normaal", "energiek"] as const;

interface OwnFile { meta: AudioTrackMeta; bytes?: ArrayBuffer; pcm?: Float32Array }
interface Row { id: string; reasons: string[]; pinned?: boolean }
interface TransitionChoice { kind: TransitionKind; bars: number | null }

declare global { interface Window { __promptplayAudioDj?: Readonly<{ last: () => unknown }> } }

export function AudioDj() {
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [manifest, setManifest] = useState<Manifest | null | undefined>(undefined);
  const [plan, setPlan] = useState<DjPlan | null>(null);
  const [origins, setOrigins] = useState<DjOrigins | null>(null);
  const [source, setSource] = useState("");
  const [notices, setNotices] = useState<Notice[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [choices, setChoices] = useState<(TransitionChoice | undefined)[]>([]);
  /** Whole-mix settings from "Pas aan met woorden": tempo shift and the level of the low tones. */
  const [tempo, setTempo] = useState(0);
  const [bassDb, setBassDb] = useState(0);
  const [editText, setEditText] = useState("");
  const [editResult, setEditResult] = useState<{ changes: string[]; notes: string[] } | null>(null);
  const [question, setQuestion] = useState<{ text: string; options: { label: string; instruction: string }[] } | null>(null);
  const [history, setHistory] = useState<DjState[]>([]);
  const [clip, setClip] = useState<Clip | null>(null);
  const [showVideo, setShowVideo] = useState(false);
  const [playingAudio, setPlayingAudio] = useState(false);
  const [files, setFiles] = useState<OwnFile[]>([]);
  const [rights, setRights] = useState(false);
  const [fileError, setFileError] = useState("");
  const [addId, setAddId] = useState("");
  const [rendering, setRendering] = useState<{ stage: string; p: number } | null>(null);
  const [result, setResult] = useState<{ url: string; name: string; mix: MixResult; key: string; formats: string[] } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const cancel = useRef(false);
  const audio = useRef<HTMLAudioElement | null>(null);

  const [saved, setSaved] = useState<SavedSong[]>([]);
  const [mineId, setMineId] = useState("");
  // The masters list loads once; a plan that comes back before it waits for it (see start()).
  const manifestReady = useRef<Promise<Manifest | null> | null>(null);
  useEffect(() => {
    manifestReady.current = fetchManifest().then((m) => { setManifest(m); return m; });
    setSaved(loadSongs());
    // An example from the start guide (#voorbeeld=dj): filled in; the maker presses "Kies nummers".
    const ex = exampleFromHash(window.location.hash, ["dj"]);
    if (ex) { setIdea(ex.prompt); window.history.replaceState(window.history.state, "", window.location.pathname); }
  }, []);
  useEffect(() => () => { cancel.current = true; pending.current?.abort(); }, []);

  const available = useMemo(() => new Set((manifest?.tracks ?? []).map((t) => t.id)), [manifest]);
  const pool = useMemo(() => [...[...HOUSE_META.values()].filter((m) => available.has(m.id)), ...files.map((f) => f.meta)], [available, files]);
  const metas = useMemo(() => new Map(pool.map((m) => [m.id, m])), [pool]);
  const filesRef = useRef(files);
  filesRef.current = files;
  const picked = rows.map((r) => metas.get(r.id)).filter((m): m is AudioTrackMeta => Boolean(m));
  const mix: AudioMix | null = useMemo(() => {
    if (!plan || picked.length === 0) return null;
    const m = buildAudioMix(picked, { ...plan, transitionBars: plan.transitionBars });
    if (!m) return null;
    // The maker's own choice per transition (the safe kind still wins when beat-matching is impossible).
    m.transitions = m.transitions.map((t, i) => {
      const c = choices[i];
      if (!c) return t;
      const x = transitionFor(picked[i]!, picked[i + 1]!, c.kind, c.bars);
      x.bars = Math.min(x.bars, 16, Math.floor(picked[i + 1]!.bars / 2));
      return x;
    });
    if (tempo) m.tempo = tempo;
    if (bassDb) m.bassDb = bassDb;
    return m;
  }, [plan, rows, choices, metas, tempo, bassDb]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = mix ? JSON.stringify(mix) : "";
  const layout = useMemo(() => { try { return mix ? layoutMix(mix, metas) : null; } catch { return null; } }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (result && result.key !== key) { URL.revokeObjectURL(result.url); setResult(null); } }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  async function start(p: DjPlan, o: DjOrigins, how: string, found: Notice[]) {
    // Use the collection as it is now (not as it was when the button was pressed): wait for the masters list.
    const m = await (manifestReady.current ?? Promise.resolve(null));
    const ids = new Set((m?.tracks ?? []).map((t) => t.id));
    const poolNow = [...[...HOUSE_META.values()].filter((x) => ids.has(x.id)), ...filesRef.current.map((f) => f.meta)];
    if (poolNow.length === 0) { setError("Er zijn op deze server nog geen PromptPlay-audiobestanden en je hebt geen eigen bestand toegevoegd."); return; }
    const picks = chooseTracks(p, poolNow);
    setPlan(p); setOrigins(o); setSource(how); setNotices(found);
    setRows(picks); setChoices([]);
    setTempo(0); setBassDb(bassDbFromLevel(p.levels.bass)); setHistory([]); setEditResult(null); setQuestion(null);
    const first = HOUSE_TRACKS.find((t) => t.id === picks[0]?.id);
    setClip((c) => ({ ...clipFromRequest(idea, first ? masterSong(first) : HOUSE_TRACKS[0]!.song), title: c?.title ?? "" }));
  }

  // ── Pas aan met woorden: the same word rules as before, applied to the audio mix ──
  const djState = (): DjState | null => (plan ? { plan, rows, choices, tempo, bassDb } : null);
  function setDjState(x: DjState) { setPlan(x.plan); setRows(x.rows); setChoices(x.choices); setTempo(x.tempo); setBassDb(x.bassDb); }
  function applyOps(ops: DjEditOp[], extra: string[] = []) {
    const cur = djState();
    if (!cur) return;
    const r = applyAudioEdit(cur, ops, pool, mix, layout?.seconds ?? 0);
    setQuestion(null);
    setEditResult({ changes: r.changes, notes: [...extra, ...r.notes] });
    if (r.changes.length) { setHistory((h) => [...h.slice(-19), cur]); setDjState(r.state); }
  }
  function edit(text = editText) {
    const x = text.trim();
    if (!x || !plan) return;
    const p = parseDjEdit(x);
    if (p.ops.length) applyOps(p.ops, p.unsupported);
    else if (p.question) { setEditResult(null); setQuestion(p.question); }
    else { setQuestion(null); setEditResult({ changes: [], notes: p.unsupported }); }
  }
  function undo() {
    const prev = history.at(-1);
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setDjState(prev);
    setEditResult({ changes: ["Vorige versie terug"], notes: [] });
  }

  async function makePlan(text = idea) {
    const t = text.trim();
    if (!t) return;
    setError("");
    pending.current?.abort();
    const ctrl = new AbortController();
    pending.current = ctrl;
    setBusy(true);
    const timer = setTimeout(() => ctrl.abort(), AI_BUDGET_MS);
    try {
      const res = await fetch("/api/dj-plan", { method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idea: t }) });
      const data = await res.json().catch(() => null) as { ok?: boolean; source?: string; plan?: unknown; origins?: DjOrigins; message?: string; note?: string } | null;
      if (pending.current !== ctrl) return;
      if (data?.ok === false) { setError(data.message ?? "Dit idee kunnen we niet gebruiken."); return; }
      const parsed = DjPlanSchema.safeParse(data?.plan);
      if (data?.ok && parsed.success && data.origins) { await start(parsed.data, data.origins, planSource(data.source, data.note), djNotices(t)); return; }
      throw new Error("bad_reply");
    } catch {
      if (pending.current !== ctrl) return;
      const x = djPlanFromWords(t);
      await start(x.plan, x.origins, "Vaste regels kozen het plan (de AI deed er te lang over of was niet bereikbaar)", djNotices(t));
    } finally {
      clearTimeout(timer);
      if (pending.current === ctrl) { pending.current = null; setBusy(false); }
    }
  }
  function planNow() {
    pending.current?.abort(); pending.current = null; setBusy(false);
    const x = djPlanFromWords(idea || "mix");
    void start(x.plan, x.origins, "Vaste regels kozen het plan (zonder AI)", djNotices(idea));
  }

  // ── Editing the track list ──
  const move = (i: number, d: -1 | 1) => setRows((r) => { const n = [...r]; const j = i + d; if (j < 0 || j >= n.length) return r; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  const remove = (i: number) => setRows((r) => (r.length <= 1 ? r : r.filter((_, k) => k !== i)));
  function replace(i: number) {
    if (!plan) return;
    const used = new Set(rows.map((r) => r.id));
    const prev = i > 0 ? metas.get(rows[i - 1]!.id) ?? null : null;
    const rest = pool.filter((m) => !used.has(m.id));
    const best = chooseTracks({ ...plan, tracks: 2 }, prev ? [prev, ...rest] : rest)[prev ? 1 : 0];
    if (best) setRows((r) => r.map((x, k) => (k === i ? { id: best.id, reasons: [...best.reasons, "vervangen op jouw verzoek"], pinned: true } : x)));
  }
  function add(id: string) {
    if (!id || rows.length >= 8 || rows.some((r) => r.id === id)) return;
    setRows((r) => [...r, { id, reasons: ["door jou toegevoegd"], pinned: true }]);
    if (!plan) { const x = djPlanFromWords("mix"); setPlan(x.plan); setOrigins(x.origins); setSource("Zelf samengesteld"); }
  }
  async function addFile(list: FileList | null) {
    setFileError("");
    const f = list?.[0];
    if (!f) return;
    if (!rights) { setFileError("Vink eerst aan dat je de rechten op dit bestand hebt."); return; }
    if (files.length >= 4) { setFileError("Maximaal 4 eigen bestanden per mix."); return; }
    try {
      const id = `f${Date.now().toString(36)}`;
      const own = await analyseFile(id, f);
      setFiles((x) => [...x, own]);
      setRows((r) => (r.length < 8 ? [...r, { id, reasons: [own.meta.beat ? `jouw bestand, ${Math.round(own.meta.bpm)} BPM gemeten` : "jouw bestand, geen duidelijke beat gemeten: overgangen zonder beatmatch"] }] : r));
      if (!plan) { const x = djPlanFromWords("mix"); setPlan(x.plan); setOrigins(x.origins); setSource("Zelf samengesteld"); }
    } catch (e) {
      const m = (e as Error).message;
      setFileError(m === "too_large" ? "Dit bestand is te groot (maximaal 60 MB)." : m === "too_short" ? "Dit bestand is korter dan 8 seconden." : "Dit bestand kan deze browser niet lezen. Probeer MP3, M4A, WAV of OGG zonder kopieerbeveiliging.");
    }
  }

  /** One of the maker's saved songs (Muziek maken), recorded to audio on this device first. */
  async function addSaved(id: string) {
    const sv = saved.find((x) => x.id === id);
    if (!sv || files.length >= 4) return;
    setFileError("");
    try {
      const buf = await renderSongBuffer(sv.song, MIX_RATE);
      const pcm = buf.getChannelData(0).slice();
      const meta = { ...houseMeta(`m${sv.id}`.slice(0, 40), sv.name, sv.song), source: "mine" as const, seconds: pcm.length / MIX_RATE };
      setFiles((x) => [...x, { meta, pcm }]);
      setRows((r) => (r.length < 8 ? [...r, { id: meta.id, reasons: ["jouw opgeslagen nummer, op dit apparaat opgenomen als audio"] }] : r));
      if (!plan) { const x = djPlanFromWords("mix"); setPlan(x.plan); setOrigins(x.origins); setSource("Zelf samengesteld"); }
    } catch { setFileError("Dit nummer opnemen lukte niet in deze browser."); }
  }

  async function render() {
    if (!mix) return;
    cancel.current = false;
    setError("");
    setRendering({ stage: "Nummers laden", p: 0 });
    const own = new Map(files.map((f) => [f.meta.id, f]));
    const metasNow = new Map(metas);
    const formatsUsed = new Set<string>();
    try {
      // Load every PromptPlay master once (checks the beat grid against the audio), then mix.
      let n = 0;
      for (const s of mix.segments) {
        if (own.has(s.track)) continue;
        const r = await loadMaster(s.track, manifest?.version ?? "1");
        metasNow.set(s.track, r.meta);
        formatsUsed.add(r.format);
        n++;
        setRendering({ stage: `Nummers laden (${n})`, p: 0 });
      }
      const load = async (id: string) => {
        const f = own.get(id);
        if (f?.pcm) return f.pcm;
        if (f?.bytes) return decodeMono(f.bytes);
        const r = await loadMaster(id, manifest?.version ?? "1");
        return r.data;
      };
      const t0 = performance.now();
      const res = await renderAudioMix(mix, metasNow, load, (p) => setRendering({ stage: "Mixen", p }), () => cancel.current);
      const blob = new Blob([wavBytes(res.pcm, res.rate) as BlobPart], { type: "audio/wav" });
      const name = `promptplay-dj-mix-${Math.round(res.seconds)}s.wav`;
      const summary = {
        seconds: res.seconds, peak: res.peak, renderMs: Math.round(performance.now() - t0), formats: [...formatsUsed],
        tracks: res.layout.segments.map((s) => ({ id: s.track.id, name: s.track.name, bpm: s.track.bpm, startSec: s.startSec, endSec: s.endSec, stretch: s.stretch, gain: s.gain, firstBeat: s.track.firstBeat })),
        transitions: res.layout.transitions.map((t) => ({ kind: t.kind, bars: t.bars, atSec: t.atSec })),
        loudness: res.loudness,
      };
      try { Object.defineProperty(window, "__promptplayAudioDj", { value: Object.freeze({ last: () => summary }), configurable: true }); } catch { /* checks only */ }
      setResult((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(blob), name, mix: res, key, formats: [...formatsUsed] }; });
    } catch (e) {
      if ((e as Error).message !== "cancelled") setError("De mix maken lukte niet: een audiobestand kon niet worden geladen of gelezen.");
    } finally { setRendering(null); }
  }

  // ── Music video on the finished mix: the picture follows the mix's own sound ──
  const timeline = useMemo(() => (result ? audioMixTimeline(result.mix.pcm, result.mix.rate, result.mix.layout) : null), [result]);
  const media: ClipMedia | null = useMemo(() => {
    if (!result || !timeline) return null;
    const r = result.mix;
    return {
      key: result.key, seconds: r.seconds, seed: r.layout.segments.reduce((n, sg) => (n * 31 + Math.round(sg.track.bpm) + sg.track.id.length) >>> 0, 7),
      timeline,
      render: async () => {
        // The recorder expects bar 0 at 0.05 s into the buffer (as for songs).
        const lead = Math.round(0.05 * r.rate);
        const Ctx = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
        const buf = new Ctx(1, 1, r.rate).createBuffer(1, r.pcm.length + lead, r.rate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < r.pcm.length; i++) d[lead + i] = r.pcm[i]! / 32768;
        return buf;
      },
      fileName: (secs, ext) => `promptplay-dj-mix-${Math.round(secs)}s.${ext}`,
      now: () => (audio.current && !audio.current.paused ? audio.current.currentTime : null),
      stop: () => { audio.current?.pause(); },
      hint: "De video duurt even lang als de mix. Voor een korte video: vraag om een korte mix, of zeg ‘maak de mix korter’.",
    };
  }, [result, timeline]);

  // Online only a preview: from where playback (re)starts, it pauses after PREVIEW_SEC seconds.
  const previewFrom = useRef(0);
  const onPreviewTime = () => { const a = audio.current; if (a && !a.paused && previewLeft(previewFrom.current, a.currentTime) <= 0) a.pause(); };
  const seek = (sec: number) => { const a = audio.current; if (a) { a.currentTime = sec; void a.play().catch(() => {}); } };
  const total = layout?.seconds ?? 0;
  const label = (m: AudioTrackMeta) => (m.source === "house" ? "PromptPlay-master" : m.source === "mine" ? "Jouw nummer (op dit apparaat)" : "Jouw bestand (blijft op dit apparaat)");

  return (
    <main className="page music-maker dj-page">
      <p><Link href="/music">← Muziek maken</Link> · <Link href="/start" prefetch={false}>Startgids</Link></p>
      <h1>AI-DJ</h1>
      <p className="muted">Beschrijf een mix. De lokale AI maakt een plan; PromptPlay kiest daar echte audiotracks bij en mixt ze in je browser op de maat, met tempo-aanpassing en een bas-wissel in de overgangen. Je krijgt één audiobestand.</p>
      <details className="mm-note">
        <summary>Wat is AI en wat niet?</summary>
        <p>De AI (een klein taalmodel op de PromptPlay-server, zonder externe dienst) kiest alleen het plan: stijl, sfeer, energie aan het begin en eind, en het soort overgang. Welke nummers, de volgorde, waar de overgangen vallen en het mixen zelf zijn vaste, uitlegbare regels en signaalbewerking in je browser.</p>
        <p>De PromptPlay-nummers zijn echte audiobestanden, maar ze zijn niet door AI gegenereerd: PromptPlay&apos;s eigen componist (vaste regels) schreef de noten en een synthesizer maakte het geluid. Geen samples, geen zang, geen muziek van anderen.</p>
      </details>
      {manifest === null && <p className="mm-note" role="status">Op deze server staan nog geen PromptPlay-audiobestanden. Je kunt wel je eigen audiobestanden mixen.</p>}

      <section className="mm-card">
        <label htmlFor="dj-idea">Jouw idee</label>
        <textarea id="dj-idea" rows={3} maxLength={300} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder={EXAMPLES[0]} />
        <div className="ideas inline">{EXAMPLES.map((x) => <button key={x} type="button" className="secondary" onClick={() => { setIdea(x); void makePlan(x); }}>{x}</button>)}</div>
        <div className="row">
          <button type="button" onClick={() => void makePlan()} disabled={busy || !idea.trim()} data-testid="dj-make">{busy ? "AI maakt het plan…" : "Kies nummers"}</button>
          {busy && <span className="muted small">{WAITS.dj}</span>}
          {busy && <button type="button" className="secondary" onClick={planNow}>Niet wachten</button>}
        </div>
        {error && <p role="alert">{error}</p>}
      </section>

      {plan && origins && (
        <section className="mm-card" data-testid="dj-plan">
          <h2>Plan</h2>
          <p className="mm-note" data-testid="dj-source">{source}</p>
          <table className="small"><tbody>
            {(Object.keys(CHOICE_LABEL) as (keyof DjOrigins)[]).map((k) => <tr key={k}><td>{CHOICE_LABEL[k]}</td><td>{planValue(plan, k)}</td><td className="muted">{ORIGIN_LABEL[origins[k]]}</td></tr>)}
          </tbody></table>
          {notices.map((n) => <p key={n.message} className="mm-note">{n.message}</p>)}
        </section>
      )}

      {rows.length > 0 && (
        <section className="mm-card" data-testid="dj-tracks">
          <h2>Nummers ({rows.length})</h2>
          <ol className="dj-tracks">
            {rows.map((r, i) => {
              const m = metas.get(r.id);
              if (!m) return null;
              return (
                <li key={r.id} data-track={r.id}>
                  <strong>{m.name}</strong> <span className="mm-note">{label(m)} · {m.style ? STYLE_INFO[m.style].label : "eigen stijl"} · {m.beat ? `${Math.round(m.bpm)} BPM` : "geen vaste beat"}{m.energy !== null ? ` · ${ENERGY_LABEL[m.energy]}` : ""} · {mmss(m.seconds)}</span>
                  {r.reasons.length > 0 && <div className="mm-note">Waarom: {r.reasons.join("; ")}</div>}
                  <div className="row">
                    <button type="button" className="secondary" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`${m.name} omhoog`}>↑</button>
                    <button type="button" className="secondary" onClick={() => move(i, 1)} disabled={i === rows.length - 1} aria-label={`${m.name} omlaag`}>↓</button>
                    <button type="button" className="secondary" onClick={() => replace(i)}>Vervang</button>
                    <button type="button" className="secondary" onClick={() => remove(i)} disabled={rows.length <= 1}>Verwijder</button>
                  </div>
                  {i < rows.length - 1 && mix?.transitions[i] && (
                    <div className="dj-transition small" data-testid={`dj-transition-${i}`}>
                      <span>Overgang naar {metas.get(rows[i + 1]!.id)?.name}: <strong>{AUDIO_TRANSITION_LABEL[mix.transitions[i]!.kind]}</strong>{mix.transitions[i]!.bars > 0 ? `, ${mix.transitions[i]!.bars} maten` : ""}{layout ? ` bij ${mmss(layout.transitions[i]!.atSec)}` : ""}</span>
                      {mix.transitions[i]!.note && <div className="muted">{mix.transitions[i]!.note}</div>}
                      <div className="row">
                        <select aria-label="Soort overgang" value={choices[i]?.kind ?? (i === rows.length - 2 && plan?.lastTransition ? plan.lastTransition : plan?.transition ?? "blend")} onChange={(e) => setChoices((c) => { const n = [...c]; n[i] = { kind: e.target.value as TransitionKind, bars: n[i]?.bars ?? null }; return n; })}>
                          {TRANSITIONS.map((k) => <option key={k} value={k}>{TRANSITION_LABEL[k]}</option>)}
                        </select>
                        <select aria-label="Lengte overgang" value={choices[i]?.bars ?? ""} onChange={(e) => setChoices((c) => { const n = [...c]; n[i] = { kind: n[i]?.kind ?? plan?.transition ?? "blend", bars: e.target.value ? Number(e.target.value) : null }; return n; })}>
                          <option value="">Standaard lengte</option>
                          {[2, 4, 8, 16].map((b) => <option key={b} value={b}>{b} maten</option>)}
                        </select>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="row">
            <select aria-label="Nummer toevoegen" value={addId} onChange={(e) => setAddId(e.target.value)}>
              <option value="">PromptPlay-nummer toevoegen…</option>
              {MUSIC_STYLES.map((st) => {
                const list = pool.filter((m) => m.source === "house" && m.style === st && !rows.some((r) => r.id === m.id));
                return list.length ? <optgroup key={st} label={STYLE_INFO[st].label}>{list.map((m) => <option key={m.id} value={m.id}>{m.name} ({Math.round(m.bpm)} BPM)</option>)}</optgroup> : null;
              })}
            </select>
            <button type="button" className="secondary" onClick={() => { add(addId); setAddId(""); }} disabled={!addId || rows.length >= 8}>Voeg toe</button>
          </div>
          <p className="mm-note">Totale lengte: {mmss(total)}. Tempo&apos;s: {layout ? [...new Set(layout.segments.map((s) => Math.round(s.track.bpm)))].join(" → ") : "-"} BPM.</p>
        </section>
      )}

      <section className="mm-card">
        <h2>Eigen audiobestand</h2>
        <p className="mm-note">Alleen muziek waarvan jij de rechten hebt: zelf gemaakt, of met een licentie die mixen toestaat. Het bestand wordt op dit apparaat geanalyseerd en gemixt en nooit geüpload of bewaard. Muziek van streamingdiensten kan niet (die is beveiligd en niet van jou).</p>
        <label className="row small"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} data-testid="dj-rights" /> Ik heb de rechten om dit bestand te gebruiken en te mixen.</label>
        <input type="file" accept="audio/*" disabled={!rights} onChange={(e) => { void addFile(e.target.files); e.target.value = ""; }} data-testid="dj-file" aria-label="Kies een audiobestand" />
        {saved.length > 0 && (
          <div className="row">
            <select aria-label="Opgeslagen nummer toevoegen" value={mineId} onChange={(e) => setMineId(e.target.value)}>
              <option value="">Mijn opgeslagen nummer (Muziek maken)…</option>
              {saved.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            <button type="button" className="secondary" disabled={!mineId} onClick={() => { void addSaved(mineId); setMineId(""); }}>Voeg toe</button>
          </div>
        )}
        {fileError && <p role="alert">{fileError}</p>}
      </section>

      {rows.length > 0 && plan && (
        <section className="mm-card" data-testid="dj-edit">
          <h2>Pas aan met woorden</h2>
          <form onSubmit={(e) => { e.preventDefault(); edit(); }}>
            <div className="row">
              <input type="text" maxLength={200} value={editText} onChange={(e) => setEditText(e.target.value)} placeholder="bijv. maak de overgang langer, minder bas, vervang nummer 2" aria-label="Wat wil je aan de mix veranderen?" data-testid="dj-edit-input" />
              <button type="submit" disabled={!editText.trim()} data-testid="dj-edit-apply">Pas aan</button>
            </div>
          </form>
          <div className="ideas inline">
            {COMMON_DJ_EDITS.map(([label, instruction]) => <button key={label} type="button" className="secondary" onClick={() => { setEditText(instruction); edit(instruction); }}>{label}</button>)}
          </div>
          {question && (
            <div data-testid="dj-question">
              <p>{question.text}</p>
              <div className="ideas inline">{question.options.map((o) => <button key={o.label} type="button" className="secondary" onClick={() => { setEditText(o.instruction); edit(o.instruction); }}>{o.label}</button>)}</div>
            </div>
          )}
          {editResult && (
            <div role="status" data-testid="dj-edit-result">
              {editResult.changes.length ? <ul>{editResult.changes.map((c, i) => <li key={i}>{c}</li>)}</ul> : <p className="mm-note">Er is niets veranderd.</p>}
              {editResult.notes.map((n, i) => <p key={i} className="mm-note">{n}</p>)}
              {editResult.changes.length > 0 && <p className="mm-note">De rest van de mix bleef hetzelfde. Klik op ‘Maak de mix’ om het te horen.</p>}
            </div>
          )}
          {history.length > 0 && <button type="button" className="secondary" onClick={undo} data-testid="dj-undo">Ongedaan maken</button>}
          {(tempo !== 0 || bassDb !== 0) && <p className="mm-note" data-testid="dj-mix-settings">Hele mix: {tempo ? `tempo ${tempo > 0 ? "+" : ""}${Math.round(tempo * 100)} %` : "tempo normaal"} · {bassDb ? `lage tonen ${bassDb > 0 ? "+" : ""}${bassDb} dB` : "lage tonen normaal"}</p>}
          <p className="mm-note">De woorden lezen vaste regels, geen AI. Je kunt veranderen: overgangen (langer, korter, crossfade, geleidelijk, hard), de opbouw en het einde (rustiger, steviger), de lage tonen, het tempo van de hele mix, de lengte, en nummers vervangen, weghalen of toevoegen. Drums, akkoorden of melodie apart kan niet: in een opname zitten die samen.</p>
        </section>
      )}

      {mix && (
        <section className="mm-card" data-testid="dj-result">
          <h2>Mix</h2>
          <div className="row">
            <button type="button" onClick={() => void render()} disabled={!!rendering} data-testid="dj-render">{result ? "Opnieuw mixen" : "Maak de mix"}</button>
            {rendering && <button type="button" className="secondary" onClick={() => { cancel.current = true; }}>Stop</button>}
          </div>
          {rendering && <p role="status" data-testid="dj-progress">{rendering.stage}{rendering.stage === "Mixen" ? ` ${Math.round(rendering.p * 100)} %` : "…"}</p>}
          {result && (
            <>
              <audio ref={audio} controls src={result.url} preload="auto" data-testid="dj-audio" style={{ width: "100%" }} onPlay={() => { previewFrom.current = audio.current?.currentTime ?? 0; setPlayingAudio(true); }} onSeeked={() => { previewFrom.current = audio.current?.currentTime ?? 0; }} onTimeUpdate={onPreviewTime} onPause={() => setPlayingAudio(false)} onEnded={() => setPlayingAudio(false)} />
              <p className="mm-note" data-testid="dj-preview-note">{PREVIEW_NOTE}</p>
              <p className="row"><a href={result.url} download={result.name} data-testid="dj-download">Download {result.name}</a> <span className="mm-note">{mmss(result.mix.seconds)}, WAV 32 kHz mono</span></p>
              <ol className="small" data-testid="dj-markers">
                {result.mix.layout.segments.map((s) => (
                  <li key={s.index}>
                    <button type="button" className="link-btn" onClick={() => seek(s.startSec)}>{mmss(s.startSec)}</button> {s.track.name}
                    {s.stretch > 0.002 ? <span className="muted"> · tempo tijdelijk {Math.round(s.stretch * 1000) / 10} % aangepast</span> : null}
                    {s.index > 0 && <span className="muted"> · in: {AUDIO_TRANSITION_LABEL[result.mix.layout.transitions[s.index - 1]!.kind].toLowerCase()}</span>}
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      )}

      {result && media && clip && (
        <section className="mm-card" data-testid="dj-video">
          <h2>Muziekvideo op de mix</h2>
          {showVideo
            ? <MusicClip media={media} clip={clip} onClip={setClip} playing={playingAudio} onPlay={() => { const a = audio.current; if (!a) return; if (a.paused) { a.currentTime = 0; void a.play().catch(() => {}); } else a.pause(); }} />
            : <button type="button" onClick={() => setShowVideo(true)} data-testid="dj-open-video">Maak een video op deze mix</button>}
          <p className="mm-note">Het beeld reageert op het geluid van de mix zelf (kick, snare, bas en melodie, gevonden in de audio). Gemaakt op dit apparaat; er wordt niets geüpload.</p>
        </section>
      )}

      <section className="mm-card">
        <h2>Wat de AI-DJ (nog) niet doet</h2>
        <ul>
          <li>Geen muziek van streamingdiensten, de radio of hitlijsten: alleen PromptPlay-nummers, jouw opgeslagen nummers en audiobestanden waarvan jij de rechten hebt.</li>
          <li>Geen zang. De PromptPlay-nummers zijn instrumentaal en gemaakt met een synthesizer, niet door AI gegenereerd.</li>
          <li>Eigen bestanden met tempowisselingen of zonder duidelijke beat worden niet op de maat gemixt (wel met een lange crossfade). De toonsoort van eigen bestanden kent de DJ niet.</li>
          <li>Luisteren kan pas als de hele mix klaar is (op een laptop een paar seconden per minuut mix).</li>
        </ul>
      </section>
    </main>
  );
}
