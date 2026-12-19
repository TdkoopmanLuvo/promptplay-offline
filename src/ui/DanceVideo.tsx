"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { loadSongs, type SavedSong } from "@/music/library";
import { musicPlayer } from "@/music/player";
import { audibleTracks, decodeTracks, readStoredMix, renderMix, type StoredMix } from "@/music/mix-render";
import { encodeWav, normalize, renderSongBuffer } from "@/music/render";
import { barSeconds, decodeSong, encodeSong, songLabel, type Song } from "@/music/song";
import {
  beatForVideo, beatStartFor, clampSync, coverCrop, danceCount, defaultSyncMs, FRAME, pickMime, SYNC_LIMITS, VIDEO_BITRATE, VIDEO_LENGTHS, videoFileName, type VideoLength,
} from "@/music/video";

/**
 * "Dansvideo": choose a PromptPlay beat (optionally with the maker's own tracks from the mixer), film a
 * vertical dance video of 15, 30 or 60 seconds, watch the whole take, then "Bewaar video" (download) or
 * "Deel video" (share sheet). Camera and microphone start only after a tap. The take stays in this browser
 * (memory) until the maker saves or shares it; nothing is uploaded, nothing goes to TikTok or to
 * PromptPlay by itself, and there are no trackers.
 */

type Phase = "setup" | "ready" | "countdown" | "recording" | "result" | "rendering";
type Facing = "user" | "environment";
/** The microphone part of a take, kept apart so a sync correction can put it back in the new file. */
interface MicTake { data: Float32Array; rate: number; atSec: number }
interface Take { blob: Blob; url: string; mime: string; seconds: number; beatAtSec: number; syncMs: number; facing: Facing; withMix: boolean; mic: MicTake | null }

const Ctx = () => (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
const audioSession = () => (navigator as unknown as { audioSession?: { type: string } }).audioSession;
type VideoWithFrames = HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number };

export function DanceVideo() {
  const [song, setSong] = useState<Song | null>(null);
  const [saved, setSaved] = useState<SavedSong[]>([]);
  const [length, setLength] = useState<VideoLength>(15);
  const [facing, setFacing] = useState<Facing>("user");
  const [withMic, setWithMic] = useState(false);
  const [phase, setPhase] = useState<Phase>("setup");
  const [count, setCount] = useState<number | null>(null);
  const [countdown, setCountdown] = useState(3);
  const [elapsed, setElapsed] = useState(0);
  const [take, setTake] = useState<Take | null>(null);
  const [sync, setSync] = useState(0);
  const [msg, setMsg] = useState("");
  const [fallback, setFallback] = useState<string | null>(null);
  const [beatWav, setBeatWav] = useState<{ url: string; name: string } | null>(null);
  const [mix, setMix] = useState<StoredMix | null>(null);
  const [useMix, setUseMix] = useState(false);
  const [watched, setWatched] = useState(false);
  const [handedOff, setHandedOff] = useState<"save" | "share" | null>(null);
  const preview = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const beat = useRef<{ code: string; buffer: AudioBuffer } | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    musicPlayer().stop(); // the Muziek maken player never plays along
    setSaved(loadSongs());
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const s = decodeSong(hash.get("s"));
    if (s) setSong(s);
    // The mixer's own tracks (on this device) can be the sound of the video, if the maker chooses so.
    const m = readStoredMix();
    if (m && audibleTracks(m).length && decodeSong(m.code)) {
      setMix(m);
      if (hash.get("mix") === "1" && (!s || encodeSong(s) === m.code)) { setUseMix(true); if (!s) setSong(decodeSong(m.code)); }
    }
    return () => { stopRef.current?.(); stopCamera(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const videoSong = song ? beatForVideo(song, length) : null;
  const mixOn = useMix && !!mix && !!song && encodeSong(song) === mix.code;
  const mixTracks = mix ? audibleTracks(mix).length : 0;

  function audio(): AudioContext {
    if (!ctx.current) ctx.current = new (Ctx())();
    if (ctx.current.state === "suspended") void ctx.current.resume();
    const session = audioSession();
    if (session) session.type = withMic ? "play-and-record" : "playback";
    return ctx.current;
  }
  /** The sound of the video: the beat at the video length, or beat plus own tracks (the mixer's mix). */
  async function beatBuffer(): Promise<AudioBuffer> {
    const s = videoSong!;
    const code = JSON.stringify([s, mixOn ? mix : null]);
    if (beat.current?.code === code) return beat.current.buffer;
    let b = await renderSongBuffer(s, 44_100);
    if (mixOn && mix) {
      const bufs = await decodeTracks(audio(), mix.tracks);
      b = await renderMix(b, mix, bufs, barSeconds(s.music), b.duration);
    } else {
      normalize(b.getChannelData(0));
    }
    beat.current = { code, buffer: b };
    return b;
  }

  async function startCamera(f: Facing = facing) {
    setMsg(""); setFallback(null);
    stopCamera();
    if (!navigator.mediaDevices?.getUserMedia) { setFallback("Deze browser geeft geen toegang tot de camera."); return; }
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: f, width: { ideal: 1080 }, height: { ideal: 1920 }, aspectRatio: { ideal: 9 / 16 }, frameRate: { ideal: FRAME.fps } },
        audio: withMic ? { echoCancellation: true, noiseSuppression: false, autoGainControl: false } : false,
      });
      stream.current = s;
      if (preview.current) { preview.current.srcObject = s; await preview.current.play().catch(() => {}); }
      setPhase((p) => (p === "setup" ? "ready" : p));
    } catch (e) {
      const name = (e as Error)?.name;
      setMsg(name === "NotAllowedError" ? "Je hebt geen toegang tot de camera gegeven. Sta de camera toe voor deze site in Safari (aA › Website-instellingen) en probeer opnieuw." : "De camera kon niet starten.");
      setPhase("setup");
    }
  }
  function stopCamera() {
    for (const t of stream.current?.getTracks() ?? []) t.stop();
    stream.current = null;
    if (preview.current) preview.current.srcObject = null;
  }
  async function flip() {
    const f: Facing = facing === "user" ? "environment" : "user";
    setFacing(f);
    if (stream.current) await startCamera(f);
  }

  /** Draw the camera (or a video element) into a 9:16 canvas; returns stop(). */
  function drawLoop(src: HTMLVideoElement, canvas: HTMLCanvasElement, mirror: boolean): () => void {
    const g = canvas.getContext("2d")!;
    let raf = 0;
    const frame = () => {
      const { sx, sy, sw, sh } = coverCrop(src.videoWidth, src.videoHeight);
      if (sw > 0) {
        g.save();
        if (mirror) { g.translate(FRAME.width, 0); g.scale(-1, 1); }
        g.drawImage(src, sx, sy, sw, sh, 0, 0, FRAME.width, FRAME.height);
        g.restore();
      }
      raf = requestAnimationFrame(frame);
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }

  function recorderFor(videoTrack: MediaStreamTrack, audioStream: MediaStream): { rec: MediaRecorder; mime: string } | null {
    if (typeof MediaRecorder === "undefined") return null;
    const mime = pickMime((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) return null;
    const rec = new MediaRecorder(new MediaStream([videoTrack, ...audioStream.getAudioTracks()]), { mimeType: mime, videoBitsPerSecond: VIDEO_BITRATE, audioBitsPerSecond: 128_000 });
    return { rec, mime };
  }

  async function record() {
    if (!videoSong || !stream.current || !preview.current) return;
    setMsg(""); setFallback(null);
    const c = audio();
    let buffer: AudioBuffer;
    try { buffer = await beatBuffer(); } catch { setFallback("De beat kon niet gemaakt worden in deze browser."); return; }
    // The delay can only move the music later during the take; earlier is done with the correction afterwards.
    const syncMs = Math.max(0, take?.syncMs ?? defaultSyncMs(c));
    setSync(syncMs);
    // Countdown 3-2-1 (camera already on, so the dancer can get into place).
    setPhase("countdown");
    for (let n = 3; n > 0; n--) { setCountdown(n); await new Promise((r) => setTimeout(r, 1000)); }

    const canvas = document.createElement("canvas");
    canvas.width = FRAME.width; canvas.height = FRAME.height;
    const stopDraw = drawLoop(preview.current, canvas, facing === "user");
    const dest = c.createMediaStreamDestination();
    const delay = c.createDelay(1); delay.delayTime.value = syncMs / 1000;
    const src = c.createBufferSource(); src.buffer = buffer;
    src.connect(c.destination);           // what the dancer hears
    src.connect(delay).connect(dest);     // what goes into the file
    let mic: MediaStreamAudioSourceNode | null = null;
    let tap: ScriptProcessorNode | null = null;
    const micChunks: Float32Array[] = [];
    let micAt = -1;
    const micTrack = stream.current.getAudioTracks()[0];
    if (withMic && micTrack) {
      mic = c.createMediaStreamSource(new MediaStream([micTrack]));
      mic.connect(dest);
      // A copy of the microphone on the side, so a later sync correction keeps the maker's own sound.
      tap = c.createScriptProcessor(1024, 1, 1);
      const silent = c.createGain(); silent.gain.value = 0;
      tap.onaudioprocess = (e) => {
        if (micAt < 0) micAt = e.playbackTime - e.inputBuffer.duration;
        micChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };
      mic.connect(tap); tap.connect(silent).connect(c.destination);
    }
    const capture = (canvas as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }).captureStream?.(FRAME.fps);
    const vtrack = capture?.getVideoTracks()[0] ?? stream.current.getVideoTracks()[0]!;
    const r = recorderFor(vtrack, dest.stream);
    if (!r) { stopDraw(); setPhase("ready"); setFallback("Opnemen van video wordt in deze browser niet ondersteund."); return; }
    const chunks: Blob[] = [];
    r.rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    let recStart = 0;
    const done = new Promise<void>((resolve) => { r.rec.onstop = () => resolve(); });
    r.rec.onerror = () => setMsg("Er ging iets mis tijdens het opnemen.");
    r.rec.onstart = () => { recStart = c.currentTime; };
    // One piece at the end: Safari then writes a complete MP4 (with its length), which other apps read best.
    r.rec.start();
    recStart = c.currentTime;
    const t0 = c.currentTime + 0.25;
    src.start(t0);
    setPhase("recording");
    const seconds = Math.min(buffer.duration, length + 1);
    let raf = 0;
    const tick = () => { const e = c.currentTime - t0; setElapsed(Math.max(0, e)); setCount(danceCount(e, videoSong.music.bpm)); raf = requestAnimationFrame(tick); };
    tick();
    const stop = () => { if (r.rec.state !== "inactive") r.rec.stop(); };
    const timer = setTimeout(stop, (seconds + 0.25 + syncMs / 1000) * 1000);
    stopRef.current = () => { clearTimeout(timer); try { src.stop(); } catch { /* not started */ } stop(); };
    await done;
    clearTimeout(timer); cancelAnimationFrame(raf); stopDraw();
    try { src.stop(); } catch { /* ended */ }
    mic?.disconnect(); tap?.disconnect(); delay.disconnect(); src.disconnect();
    stopRef.current = null;
    setCount(null);
    const blob = new Blob(chunks, { type: r.mime.split(";")[0] });
    if (blob.size < 10_000) { setPhase("ready"); setFallback("De opname bleef leeg. Dat gebeurt soms in Safari."); return; }
    stopCamera(); // the camera is off while the maker watches the result
    if (take) URL.revokeObjectURL(take.url);
    let micTake: MicTake | null = null;
    if (micChunks.length && micAt >= 0) {
      const data = new Float32Array(micChunks.reduce((n, x) => n + x.length, 0));
      let o = 0; for (const x of micChunks) { data.set(x, o); o += x.length; }
      micTake = { data, rate: c.sampleRate, atSec: micAt - recStart };
    }
    setTake({ blob, url: URL.createObjectURL(blob), mime: r.mime, seconds: Math.round(seconds), beatAtSec: t0 - recStart, syncMs, facing, withMix: mixOn, mic: micTake });
    setWatched(false); setHandedOff(null);
    setPhase("result");
  }

  /** Apply a new sync: play the take (muted) into a canvas and record it again with the beat moved. */
  async function applySync() {
    if (!take || !videoSong) return;
    const newSync = clampSync(sync);
    if (newSync === take.syncMs) return;
    setPhase("rendering"); setMsg("");
    const c = audio();
    const buffer = await beatBuffer();
    const v = document.createElement("video") as VideoWithFrames;
    v.src = take.url; v.muted = true; v.playsInline = true;
    v.className = "dv-offscreen"; // iOS plays inline video reliably only when it is in the page
    document.body.appendChild(v);
    await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error("load")); }).catch(() => null);
    const canvas = document.createElement("canvas");
    canvas.width = FRAME.width; canvas.height = FRAME.height;
    const stopDraw = drawLoop(v, canvas, false);
    const dest = c.createMediaStreamDestination();
    const capture = (canvas as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }).captureStream?.(FRAME.fps);
    const r = capture ? recorderFor(capture.getVideoTracks()[0]!, dest.stream) : null;
    if (!r) { stopDraw(); v.remove(); setPhase("result"); setMsg("Corrigeren lukt niet in deze browser. Neem opnieuw op met een andere instelling."); return; }
    const chunks: Blob[] = [];
    r.rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise<void>((resolve) => { r.rec.onstop = () => resolve(); });
    r.rec.start();
    const src = c.createBufferSource(); src.buffer = buffer; src.connect(dest);
    // The maker's own microphone sound stays where it was in the picture (only the music moves).
    let micSrc: AudioBufferSourceNode | null = null;
    if (take.mic) {
      const mb = c.createBuffer(1, take.mic.data.length, take.mic.rate);
      mb.getChannelData(0).set(take.mic.data);
      micSrc = c.createBufferSource(); micSrc.buffer = mb; micSrc.connect(dest);
    }
    let started = false;
    const startBeat = (mediaTime: number) => {
      if (started) return; started = true;
      const now = c.currentTime;
      const { when, offset } = beatStartFor(mediaTime, now, take.beatAtSec, newSync);
      src.start(when, offset);
      if (micSrc && take.mic) { const m = beatStartFor(mediaTime, now, take.mic.atSec, 0); micSrc.start(m.when, m.offset); }
    };
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback((_n, meta) => startBeat(meta.mediaTime));
    v.onplaying = () => setTimeout(() => startBeat(v.currentTime), 50);
    await v.play().catch(() => null);
    await new Promise<void>((res) => { v.onended = () => res(); setTimeout(res, (take.seconds + 3) * 1000); });
    r.rec.stop();
    await done;
    stopDraw(); try { src.stop(); } catch { /* ended */ }
    try { micSrc?.stop(); } catch { /* ended */ }
    v.remove();
    const blob = new Blob(chunks, { type: r.mime.split(";")[0] });
    if (blob.size < 10_000) { setPhase("result"); setMsg("Corrigeren lukte niet. Je oorspronkelijke opname is bewaard."); return; }
    URL.revokeObjectURL(take.url);
    setTake({ ...take, blob, url: URL.createObjectURL(blob), mime: r.mime, syncMs: newSync });
    setWatched(false); setHandedOff(null);
    setPhase("result");
  }

  function retake() {
    stopRef.current?.();
    setPhase(stream.current ? "ready" : "setup");
    setCount(null); setElapsed(0);
  }

  const file = take && videoSong ? new File([take.blob], videoFileName(videoSong, length, take.mime, take.withMix), { type: take.blob.type }) : null;
  const canShare = !!file && typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [file] });

  /** "Bewaar video": a normal download of the file (Safari: Bestanden › Downloads). Nothing is uploaded. */
  function saveVideo() {
    if (!file || !take) return;
    const a = document.createElement("a");
    a.href = take.url; a.download = file.name; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
    setHandedOff("save");
  }
  /** "Deel video": the device's own share sheet with the file; the maker picks the app. */
  async function shareVideo() {
    if (!file || !canShare) return;
    try { await navigator.share({ files: [file] }); } catch { /* closed or refused: nothing happened */ }
    setHandedOff("share");
  }

  async function makeBeatWav() {
    if (!videoSong) return;
    const b = await beatBuffer();
    if (beatWav) URL.revokeObjectURL(beatWav.url);
    setBeatWav({ url: URL.createObjectURL(encodeWav(b)), name: `promptplay-beat-${videoSong.music.bpm}bpm-${length}s.wav` });
  }

  const cameraOn = phase !== "setup" && phase !== "result" && phase !== "rendering";
  return (
    <main className="page music-maker dance-video">
      <header className="mm-top">
        <p className="eyebrow"><Link href="/music" prefetch={false}>Muziek maken</Link> · <strong>Dansvideo</strong></p>
        <h1>Dansvideo</h1>
        <p className="mm-lede">Film een staande dansvideo op je eigen PromptPlay-beat en bewaar of deel het bestand.</p>
      </header>

      <section className="mm-card" aria-labelledby="dv-privacy" data-testid="dv-privacy">
        <h2 id="dv-privacy">Wat blijft op je telefoon</h2>
        <ul className="mm-list">
          <li><b>Lokaal:</b> camera en microfoon gaan pas aan als je tikt. De video wordt in je browser gemaakt en blijft op je telefoon. PromptPlay uploadt niets en heeft geen trackers.</li>
          <li><b>Jij deelt:</b> pas als je zelf op “Bewaar video” of “Deel video” tikt, gaat de video naar de plek die jij kiest (Bestanden, Foto’s of een app zoals TikTok). PromptPlay stuurt niets naar TikTok of naar onze server.</li>
          <li><b>Muziek:</b> alleen je PromptPlay-beat{mixOn ? " met je eigen opnames uit de mixer" : ""}{withMic ? " en je eigen microfoon" : ""}. Geen muziek van Spotify, Apple Music of andere diensten.</li>
        </ul>
      </section>

      {phase === "setup" && (
        <section className="mm-card" aria-labelledby="dv-setup">
          <h2 id="dv-setup"><span className="mm-step">1</span> Beat en lengte</h2>
          {song ? <p className="mm-title" data-testid="dv-beat">{videoSong ? songLabel(videoSong) : ""}</p> : <p className="mm-note">Kies een bewaard nummer of <Link href="/music" prefetch={false}>maak eerst een beat</Link>.</p>}
          {saved.length > 0 && (
            <label className="mm-field">Bewaard nummer
              <select value="" onChange={(e) => { const s = saved.find((x) => x.id === e.target.value); if (s) { setSong(s.song); setUseMix(false); } }} aria-label="Bewaard nummer">
                <option value="">Kies…</option>
                {saved.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          )}
          {mix && mixTracks > 0 && (
            <div className="mm-chips" role="radiogroup" aria-label="Geluid van de video">
              <button type="button" role="radio" aria-checked={!mixOn} className="mm-chip" onClick={() => setUseMix(false)}>Alleen beat</button>
              <button type="button" role="radio" aria-checked={mixOn} className="mm-chip" onClick={() => { setUseMix(true); setSong(decodeSong(mix.code)); }}>Beat met mijn opnames ({mixTracks})</button>
            </div>
          )}
          {mixOn && <p className="mm-note" data-testid="dv-mix">Je mix uit “Mix met eigen opnames”: de beat met {mixTracks === 1 ? "1 eigen spoor" : `${mixTracks} eigen sporen`}, ingekort tot de lengte van de video.</p>}
          <div className="mm-chips" role="radiogroup" aria-label="Lengte van de video">
            {VIDEO_LENGTHS.map((l) => <button key={l} type="button" role="radio" aria-checked={length === l} className="mm-chip" onClick={() => setLength(l)}>{l} sec</button>)}
          </div>
          <div className="mm-chips" role="radiogroup" aria-label="Camera">
            <button type="button" role="radio" aria-checked={facing === "user"} className="mm-chip" onClick={() => setFacing("user")}>Voorcamera</button>
            <button type="button" role="radio" aria-checked={facing === "environment"} className="mm-chip" onClick={() => setFacing("environment")}>Achtercamera</button>
          </div>
          <label className="mm-check"><input type="checkbox" checked={withMic} onChange={(e) => setWithMic(e.target.checked)} /> Neem ook mijn eigen geluid op (microfoon). Uit: alleen de beat, zonder ruis of echo. Aan: gebruik oortjes, anders klinkt de beat op een iPhone zachter.</label>
          <div className="mm-actions">
            <button type="button" className="mm-primary" disabled={!song} onClick={() => void startCamera()}>Zet camera aan</button>
          </div>
          {msg && <p className="mm-error" role="alert">{msg}</p>}
        </section>
      )}

      <section className={`dv-stage${cameraOn ? "" : " hidden"}`} aria-label="Camera">
        <video ref={preview} className={`dv-preview${facing === "user" ? " mirror" : ""}`} playsInline muted autoPlay data-testid="dv-preview" />
        {phase === "countdown" && <div className="dv-countdown" aria-live="assertive">{countdown}</div>}
        {phase === "recording" && (
          <div className="dv-hud" data-testid="dv-count" aria-label={count ? `Tel ${count}` : "Start"}>
            <span className="dv-rec">● {Math.floor(elapsed)}/{length}s</span>
            <div className="mm-count">{Array.from({ length: 8 }, (_, i) => <span key={i} className={count === i + 1 ? "on" : ""}>{i + 1}</span>)}</div>
          </div>
        )}
        <div className="dv-controls">
          {phase === "ready" && <>
            <button type="button" className="mm-ghost" onClick={() => void flip()}>Wissel camera</button>
            <button type="button" className="dv-recbtn" onClick={() => void record()} aria-label="Start opname">● Opnemen</button>
            <button type="button" className="mm-ghost" onClick={() => { stopCamera(); setPhase("setup"); }}>Camera uit</button>
          </>}
          {phase === "recording" && <button type="button" className="dv-recbtn on" onClick={() => stopRef.current?.()} aria-label="Stop opname">■ Stop</button>}
        </div>
        {phase === "ready" && <p className="mm-note dv-hint">Na een tik op Opnemen tel je 3 seconden af. De tellen 1–8 lopen mee op de beat. {videoSong ? songLabel(videoSong) : ""}</p>}
      </section>

      {(phase === "result" || phase === "rendering") && take && (
        <section className="mm-card" aria-labelledby="dv-result" data-testid="dv-result">
          <h2 id="dv-result"><span className="mm-step">2</span> Bekijk je hele video</h2>
          <video className="dv-result" src={take.url} controls playsInline preload="auto" onEnded={() => setWatched(true)} data-testid="dv-video" />
          <p className="mm-note">{watched ? "Helemaal bekeken. " : "Speel hem eerst helemaal af, met geluid. "}In het bestand zitten je beeld en {take.withMix ? "je beat met je eigen opnames" : "je beat"}{take.mic ? " en je eigen microfoon" : ""}.</p>
          <label className="mm-field">Loopt de muziek niet gelijk met je beweging? Muziek {sync > take.syncMs ? "later" : sync < take.syncMs ? "eerder" : ""} ({sync} ms)
            <input type="range" min={SYNC_LIMITS.min} max={SYNC_LIMITS.max} step={SYNC_LIMITS.step} value={sync} onChange={(e) => setSync(Number(e.target.value))} aria-label="Muziek eerder of later" disabled={phase === "rendering"} />
          </label>
          <div className="mm-actions">
            {sync !== take.syncMs && <button type="button" className="mm-ghost" disabled={phase === "rendering"} onClick={() => void applySync()}>{phase === "rendering" ? `Corrigeren… (${take.seconds} s)` : "Pas correctie toe"}</button>}
            <button type="button" className="mm-ghost" disabled={phase === "rendering"} onClick={() => { retake(); void startCamera(); }}>Opnieuw opnemen</button>
          </div>
          {msg && <p className="mm-error" role="alert">{msg}</p>}
        </section>
      )}

      {phase === "result" && take && file && (
        <section className="mm-card" aria-labelledby="dv-out" data-testid="dv-out">
          <h2 id="dv-out"><span className="mm-step">3</span> Bewaar of deel</h2>
          <p className="mm-note"><b>Lokaal:</b> deze video staat alleen in deze browser. Sluit je de pagina, dan is hij weg, tenzij je hem bewaart. <b>Jij deelt:</b> alleen jij kiest waar hij heen gaat. PromptPlay stuurt niets naar TikTok of naar onze server.</p>
          <div className="mm-actions dv-out-actions">
            <button type="button" className="mm-primary" onClick={saveVideo} data-testid="dv-save">Bewaar video</button>
            <button type="button" className="mm-primary" onClick={() => void shareVideo()} disabled={!canShare} data-testid="dv-share">Deel video</button>
          </div>
          {!canShare && <p className="mm-note">Deze browser kan geen bestand delen. Gebruik “Bewaar video” en kies het bestand daarna in je app.</p>}
          <div className={`dv-steps${handedOff ? " on" : ""}`} data-testid="dv-tiktok">
            <p><b>{handedOff === "save" ? "Bewaard? Zo zet je hem op TikTok:" : "Zo zet je hem op TikTok:"}</b></p>
            <ol className="mm-list">
              <li>Tik op <b>Bewaar video</b> en daarna op <b>Download</b>. De video staat nu in <b>Bestanden › Downloads</b>.</li>
              <li>Open de video in Bestanden, tik op het deel-icoon en kies <b>Bewaar video</b>. Nu staat hij ook in <b>Foto’s</b>.</li>
              <li>Open TikTok, tik op <b>+</b>, kies <b>Uploaden</b> en selecteer je video.</li>
            </ol>
            <p className="mm-note">Sneller: tik op <b>Deel video</b> en kies <b>Bewaar video</b>, dan staat hij meteen in Foto’s. Staat TikTok zelf in het deelmenu, dan kun je die ook kiezen. Of TikTok daar staat, hangt af van je iPhone en de TikTok-app.</p>
          </div>
          <p className="mm-note"><a href={take.url} download={file.name} data-testid="dv-download">{file.name}</a> · {(take.blob.size / 1_000_000).toFixed(1)} MB</p>
        </section>
      )}

      {fallback && (
        <section className="mm-card" aria-labelledby="dv-fallback" data-testid="dv-fallback">
          <h2 id="dv-fallback">Lukt opnemen hier niet?</h2>
          <p className="mm-note">{fallback} Zo maak je toch je dansvideo:</p>
          <ol className="mm-list">
            <li>Download de beat als geluidsbestand.</li>
            <li>Film je dans met de Camera-app terwijl je de beat op een ander apparaat afspeelt.</li>
            <li>Zet video en beat samen in je video-app (bijvoorbeeld iMovie of CapCut) en zet het geluid van de opname uit.</li>
          </ol>
          <div className="mm-actions">
            <button type="button" className="mm-ghost" disabled={!videoSong} onClick={() => void makeBeatWav()}>Maak beatbestand (WAV)</button>
            {beatWav && <a href={beatWav.url} download={beatWav.name} data-testid="dv-beat-wav">Download {beatWav.name}</a>}
          </div>
        </section>
      )}
    </main>
  );
}
