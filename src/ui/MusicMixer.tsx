"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { deleteClip, saveClip } from "@/music/clips";
import { loadSongs, type SavedSong } from "@/music/library";
import { checkFile, clampGain, clampShift, latencyShiftMs, MIX_LIMITS, newTrack, schedule, type MixState, type MixTrack } from "@/music/mix";
import { decodeTracks, readStoredMix, renderMix, writeStoredMix, type StoredMix } from "@/music/mix-render";
import { musicPlayer } from "@/music/player";
import { encodeWav, renderSongBuffer } from "@/music/render";
import { barSeconds, decodeSong, encodeSong, mmss, songBars, songLabel, type Song } from "@/music/song";

/**
 * "Mix met eigen opnames" (/music/mix): a beat from Muziek maken plus the maker's own recordings and
 * files. Separate from the music services on purpose: only material the maker made or may use goes in,
 * there is no import from links or services, and nothing leaves the device.
 */

const RIGHTS_KEY = "promptplay.mix.rights";
type AudioCtx = AudioContext;
const Ctx = () => (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
type Session = { type: string };
const audioSession = () => (navigator as unknown as { audioSession?: Session }).audioSession;

type Stored = StoredMix;
const readState = (): Stored | null => readStoredMix();
const writeState = (s: Stored) => writeStoredMix(s);

export function MusicMixer() {
  const [song, setSong] = useState<Song | null>(null);
  const [saved, setSaved] = useState<SavedSong[]>([]);
  const [beat, setBeat] = useState<AudioBuffer | null>(null);
  const [state, setState] = useState<MixState>({ beatGain: 0.8, tracks: [] });
  const [buffers, setBuffers] = useState<Record<string, AudioBuffer>>({});
  const [rights, setRights] = useState(false);
  const [msg, setMsg] = useState("");
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [pos, setPos] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [wav, setWav] = useState<{ url: string; name: string; file: File } | null>(null);
  const ctx = useRef<AudioCtx | null>(null);
  const sources = useRef<AudioBufferSourceNode[]>([]);
  const startedAt = useRef(0);
  const rec = useRef<{ stop: () => void } | null>(null);

  const barSec = song ? barSeconds(song.music) : 2;
  const code = song ? encodeSong(song) : "";

  // Beat from the link, or the last mix on this device; own tracks come back from IndexedDB.
  useEffect(() => {
    musicPlayer().stop(); // the Muziek maken player never plays along with the mixer
    setSaved(loadSongs());
    try { setRights(localStorage.getItem(RIGHTS_KEY) === "1"); } catch { /* ignore */ }
    const fromLink = decodeSong(new URLSearchParams(window.location.hash.slice(1)).get("s"));
    const stored = readState();
    const s = fromLink ?? decodeSong(stored?.code);
    if (s) setSong(s);
    if (stored && (!fromLink || stored.code === encodeSong(fromLink))) setState({ beatGain: stored.beatGain ?? 0.8, tracks: (stored.tracks ?? []).slice(0, MIX_LIMITS.tracks) });
    return () => { stopAll(); rec.current?.stop(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (song) writeState({ code, beatGain: state.beatGain, tracks: state.tracks }); }, [code, state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setWav((w) => { if (w) URL.revokeObjectURL(w.url); return null; }); }, [code, state]);

  // Render the beat once per song (on the device, about a second).
  useEffect(() => {
    if (!song) return;
    let live = true;
    setBeat(null);
    renderSongBuffer(song, 44_100).then((b) => { if (live) setBeat(b); }).catch(() => setMsg("Je browser kon de beat niet maken."));
    return () => { live = false; };
  }, [code]); // eslint-disable-line react-hooks/exhaustive-deps

  // Decode stored tracks once an audio context exists (after the first tap).
  async function ensureBuffers(c: AudioCtx, tracks = state.tracks) {
    const next = await decodeTracks(c, tracks, buffers);
    setBuffers(next);
    return next;
  }
  function audio(): AudioCtx {
    if (!ctx.current) ctx.current = new (Ctx())();
    if (ctx.current.state === "suspended") void ctx.current.resume();
    const session = audioSession();
    if (session && session.type !== "play-and-record") session.type = "playback";
    return ctx.current;
  }

  function stopAll() {
    for (const s of sources.current) { try { s.stop(); } catch { /* already stopped */ } }
    sources.current = [];
    setPlaying(false);
  }
  async function play(withRecording = false): Promise<number | null> {
    if (!beat) return null;
    stopAll();
    const c = audio();
    const bufs = await ensureBuffers(c);
    const t0 = c.currentTime + (withRecording ? 0.4 : 0.15);
    const plan = schedule(state, barSec);
    const start = (buffer: AudioBuffer, at: number, skip: number, gain: number) => {
      const src = c.createBufferSource(); src.buffer = buffer;
      const g = c.createGain(); g.gain.value = gain;
      src.connect(g).connect(c.destination);
      if (skip < buffer.duration) src.start(t0 + at, skip);
      sources.current.push(src);
      return src;
    };
    const main = start(beat, 0, 0, plan.beat.gain);
    for (const t of plan.tracks) { const b = bufs[t.id]; if (b) start(b, t.at, t.skip, t.gain); }
    main.onended = () => { if (!rec.current) setPlaying(false); };
    startedAt.current = t0;
    setPlaying(true);
    return t0;
  }
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => { if (ctx.current) setPos(Math.max(0, ctx.current.currentTime - startedAt.current)); }, 200);
    return () => clearInterval(id);
  }, [playing]);

  function addTrack(t: MixTrack, buffer: AudioBuffer) {
    setBuffers((b) => ({ ...b, [t.id]: buffer }));
    setState((s) => ({ ...s, tracks: [...s.tracks, t] }));
  }
  const update = (id: string, patch: Partial<MixTrack>) => setState((s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
  async function remove(id: string) {
    await deleteClip(id);
    setState((s) => ({ ...s, tracks: s.tracks.filter((t) => t.id !== id) }));
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setMsg("");
    const err = checkFile(file);
    if (err) { setMsg(err); return; }
    const c = audio();
    let buffer: AudioBuffer;
    try { buffer = await c.decodeAudioData(await file.arrayBuffer()); } catch { setMsg("Dit bestand kan je browser niet afspelen. Probeer WAV, MP3 of M4A."); return; }
    if (buffer.duration > MIX_LIMITS.seconds) { setMsg("Een spoor mag hoogstens 4 minuten duren."); return; }
    const t = newTrack(file.name, "file");
    if (!(await saveClip(t.id, file))) setMsg("Het spoor staat in de mix, maar je browser kon het niet bewaren voor later.");
    addTrack(t, buffer);
  }

  async function record() {
    if (!beat || rec.current) return;
    setMsg("");
    const c = audio();
    let stream: MediaStream;
    try {
      const session = audioSession();
      if (session) session.type = "play-and-record";
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch {
      const session = audioSession(); if (session) session.type = "playback";
      setMsg("Geen toegang tot de microfoon. Sta de microfoon toe voor deze site en probeer opnieuw.");
      return;
    }
    if (c.state === "suspended") await c.resume();
    const input = c.createMediaStreamSource(stream);
    const proc = c.createScriptProcessor(4096, 1, 1);
    const silent = c.createGain(); silent.gain.value = 0;
    const chunks: Float32Array[] = [];
    let first: number | null = null;
    proc.onaudioprocess = (e) => {
      if (first === null) first = e.playbackTime;
      const data = new Float32Array(e.inputBuffer.getChannelData(0));
      chunks.push(data);
      let peak = 0; for (let i = 0; i < data.length; i += 16) peak = Math.max(peak, Math.abs(data[i]!));
      setLevel(peak);
    };
    input.connect(proc); proc.connect(silent).connect(c.destination);
    const t0 = await play(true);
    setRecording(true);
    const maxMs = (beat.duration + 2) * 1000;
    const timer = setTimeout(() => rec.current?.stop(), Math.min(maxMs, MIX_LIMITS.seconds * 1000));
    rec.current = {
      stop: () => {
        clearTimeout(timer);
        rec.current = null;
        input.disconnect(); proc.disconnect(); silent.disconnect();
        for (const tr of stream.getTracks()) tr.stop();
        const session = audioSession(); if (session) session.type = "playback";
        stopAll(); setRecording(false); setLevel(0);
        if (first === null || t0 === null) { setMsg("Er is niets opgenomen."); return; }
        // Keep only what was recorded from the beat's first bar on; the latency guess goes in the shift.
        const total = chunks.reduce((n, ch) => n + ch.length, 0);
        const skip = Math.max(0, Math.round((t0 + 0.05 - first) * c.sampleRate));
        if (total - skip < c.sampleRate * 0.5) { setMsg("De opname was te kort."); return; }
        const buffer = c.createBuffer(1, total - skip, c.sampleRate);
        const out = buffer.getChannelData(0);
        let o = 0, k = 0;
        for (const ch of chunks) for (let i = 0; i < ch.length; i++, k++) if (k >= skip) out[o++] = ch[i]!;
        const n = state.tracks.filter((t) => t.source === "recording").length + 1;
        const t = newTrack(`Opname ${n}`, "recording", latencyShiftMs(c));
        void saveClip(t.id, encodeWav(buffer)).then((ok) => { if (!ok) setMsg("De opname staat in de mix, maar je browser kon hem niet bewaren voor later."); });
        addTrack(t, buffer);
      },
    };
  }

  async function exportMix() {
    if (!beat || !song) return;
    setExporting(true); setMsg("");
    try {
      const c = audio();
      const bufs = await ensureBuffers(c);
      const out = await renderMix(beat, state, bufs, barSec);
      const seconds = out.duration;
      const blob = encodeWav(out);
      const name = `promptplay-mix-${song.music.style}-${song.music.bpm}bpm-${Math.round(seconds)}s.wav`;
      setWav((w) => { if (w) URL.revokeObjectURL(w.url); return { url: URL.createObjectURL(blob), name, file: new File([blob], name, { type: "audio/wav" }) }; });
    } catch {
      setMsg("Je browser kon de mix niet als bestand maken.");
    } finally {
      setExporting(false);
    }
  }
  const canShare = !!wav && typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [wav.file] });

  const bars = song ? songBars(song) : 0;
  return (
    <main className="page music-maker music-mixer">
      <header className="mm-top">
        <p className="eyebrow"><Link href="/music" prefetch={false}>Muziek maken</Link> · <strong>Mix met eigen opnames</strong></p>
        <h1>Mix met eigen opnames</h1>
        <p className="mm-lede">Zet je eigen zang, rap of geluiden op je beat en download de mix.</p>
        <ul className="mm-badges" aria-label="Over deze mixer">
          <li>Alleen eigen opnames en geluiden</li>
          <li>Blijft op je apparaat</li>
          <li>Geen muziek van Spotify of Apple Music</li>
        </ul>
      </header>

      <section className="mm-card" aria-labelledby="mx-beat">
        <h2 id="mx-beat"><span className="mm-step">1</span> Beat</h2>
        {song ? (
          <p className="mm-title" data-testid="mix-beat">{songLabel(song)}{!beat && <span className="mm-note"> · beat maken…</span>}</p>
        ) : <p className="mm-note">Kies een bewaard nummer of <Link href="/music" prefetch={false}>maak eerst een beat</Link>.</p>}
        {saved.length > 0 && (
          <label className="mm-field">Of kies een bewaard nummer
            <select value="" onChange={(e) => { const s = saved.find((x) => x.id === e.target.value); if (s) { stopAll(); setSong(s.song); } }} aria-label="Bewaard nummer">
              <option value="">Kies…</option>
              {saved.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        {song && (
          <label className="mm-field">Volume beat
            <input type="range" min={0} max={100} value={Math.round(state.beatGain * 100)} onChange={(e) => setState((s) => ({ ...s, beatGain: Number(e.target.value) / 100 }))} aria-label="Volume beat" />
          </label>
        )}
      </section>

      <section className="mm-card" aria-labelledby="mx-rights">
        <h2 id="mx-rights"><span className="mm-step">2</span> Jouw rechten</h2>
        <label className="mm-check" data-testid="mix-rights">
          <input type="checkbox" checked={rights} onChange={(e) => { setRights(e.target.checked); try { localStorage.setItem(RIGHTS_KEY, e.target.checked ? "1" : "0"); } catch { /* ignore */ } }} />
          Ik gebruik alleen opnames en geluiden die ik zelf heb gemaakt of mag gebruiken. Geen nummers van Spotify, Apple Music of andere diensten, en niemand op een opname zonder toestemming.
        </label>
      </section>

      <section className="mm-card" aria-labelledby="mx-tracks" data-testid="mix-tracks">
        <h2 id="mx-tracks"><span className="mm-step">3</span> Sporen ({state.tracks.length}/{MIX_LIMITS.tracks})</h2>
        <p className="mm-note">Neem op met een koptelefoon, anders neemt de microfoon de beat ook op.</p>
        <div className="mm-actions">
          {recording
            ? <button type="button" className="mm-primary" onClick={() => rec.current?.stop()}>■ Stop opname</button>
            : <button type="button" className="mm-primary" disabled={!rights || !beat || state.tracks.length >= MIX_LIMITS.tracks} onClick={() => void record()}>● Neem op</button>}
          <label className={`mm-ghost mm-linkbtn${!rights || !song || state.tracks.length >= MIX_LIMITS.tracks ? " disabled" : ""}`}>
            Voeg eigen bestand toe
            <input type="file" accept="audio/*" hidden disabled={!rights || !song || state.tracks.length >= MIX_LIMITS.tracks} onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} aria-label="Eigen geluidsbestand" />
          </label>
        </div>
        {!rights && <p className="mm-note">Vink eerst stap 2 aan.</p>}
        {recording && <div className="mm-level" aria-label="Opnameniveau"><span style={{ width: `${Math.min(100, level * 100)}%` }} /></div>}
        {msg && <p className="mm-error" role="alert">{msg}</p>}
        <ul className="mm-results">
          {state.tracks.map((t) => (
            <li key={t.id} className="mm-track" data-testid="mix-track">
              <span><b>{t.name}</b><br /><small>{t.source === "recording" ? "Opname" : "Eigen bestand"}{buffers[t.id] ? ` · ${mmss(buffers[t.id]!.duration)}` : ""}</small></span>
              <label className="mm-field">Volume <input type="range" min={0} max={150} value={Math.round(t.gain * 100)} onChange={(e) => update(t.id, { gain: clampGain(Number(e.target.value) / 100) })} aria-label={`Volume ${t.name}`} /></label>
              <label className="mm-field">Start op maat
                <select value={t.startBar} onChange={(e) => update(t.id, { startBar: Number(e.target.value) })} aria-label={`Start ${t.name}`}>
                  {Array.from({ length: Math.max(1, bars) }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
                </select>
              </label>
              <label className="mm-field">Verschuif {t.shiftMs > 0 ? "+" : ""}{t.shiftMs} ms <input type="range" min={-500} max={500} step={10} value={t.shiftMs} onChange={(e) => update(t.id, { shiftMs: clampShift(Number(e.target.value)) })} aria-label={`Verschuif ${t.name}`} /></label>
              <div className="mm-chips">
                <button type="button" className="mm-chip" aria-pressed={t.muted} onClick={() => update(t.id, { muted: !t.muted })}>{t.muted ? "Gedempt" : "Demp"}</button>
                <button type="button" className="mm-chip" onClick={() => void remove(t.id)}>Verwijder</button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="mm-card" aria-labelledby="mx-play">
        <h2 id="mx-play"><span className="mm-step">4</span> Luister en download</h2>
        <div className="mm-now">
          {playing && !recording
            ? <button type="button" className="mm-play" onClick={stopAll} aria-label="Stop">■</button>
            : <button type="button" className="mm-play" onClick={() => void play()} disabled={!beat || recording} aria-label="Speel mix">▶</button>}
          <p className="mm-note">{playing ? `${mmss(pos)} / ${beat ? mmss(beat.duration) : ""}` : beat ? `Beat ${mmss(beat.duration)}` : ""}</p>
        </div>
        <div className="mm-actions">
          <button type="button" className="mm-ghost" onClick={() => void exportMix()} disabled={!beat || exporting || recording}>{exporting ? "Mix maken…" : "Maak mixbestand (WAV)"}</button>
          {wav && canShare && <button type="button" className="mm-primary" onClick={() => void navigator.share({ files: [wav.file], title: wav.name }).catch(() => {})}>Bewaar of deel bestand</button>}
          {wav && <a href={wav.url} download={wav.name} data-testid="mix-wav">Download {wav.name}</a>}
          {song && <Link href={`/music/video#s=${code}&mix=1`} prefetch={false} className="mm-ghost" data-testid="mix-to-video">Maak een dansvideo met deze mix</Link>}
        </div>
        <p className="mm-note">Alles gebeurt op je apparaat: opnames en bestanden gaan niet naar PromptPlay en niet naar AI. Safari kan bewaarde opnames wissen als je de site lang niet gebruikt; download je mix dus.</p>
      </section>
    </main>
  );
}
