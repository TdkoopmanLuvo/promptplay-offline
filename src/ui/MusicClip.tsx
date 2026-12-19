"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CLIP_FORMATS, CLIP_THEMES, CLIP_TITLE_MAX, CLIP_VISUALS, clipFileName, clipFrame, clipTimeline, FORMAT_LABEL, FORMAT_SIZE, THEME_COLORS, THEME_LABEL,
  VISUAL_LABEL, CLIP_FPS, type Clip,
} from "@/music/clip";
import { drawClipFrame, type ClipImage } from "@/music/clip-draw";
import { checkMusicDescription } from "@/music/description-safety";
import { musicPlayer } from "@/music/player";
import { normalize, renderSongBuffer } from "@/music/render";
import { encodeSong, mmss, songSeconds, type Song } from "@/music/song";
import type { ClipTimeline } from "@/music/clip";
import { extensionFor, pickMime } from "@/music/video";

/**
 * "Muziekvideo": an animation on the song (shapes, colours, the maker's text and optionally their own
 * photo), previewed live while the song plays and recorded as a video file in the browser. Recording
 * runs in real time (a 30-second song takes about 30 seconds). The file, the photo and the text stay on
 * this device until the maker saves or shares the file themselves; nothing is uploaded.
 *
 * Not AI video generation: no model draws the frames (see src/music/clip.ts).
 */

const VIDEO_BITS = 5_000_000;

interface Result { url: string; file: File; mime: string; seconds: number }

/**
 * What the video is made on: one song, or a whole DJ mix. `render` gives the sound (bar 0 at 0.05 s),
 * `now` the playback position while the page plays it.
 */
export interface ClipMedia {
  key: string;
  seconds: number;
  seed: number;
  timeline: ClipTimeline;
  render: (sampleRate: number) => Promise<AudioBuffer>;
  fileName: (seconds: number, ext: string) => string;
  now: () => number | null;
  stop: () => void;
  /** Shown before the first recording. */
  hint?: string;
}

/** The media for one song from Muziek maken. */
export function songMedia(song: Song): ClipMedia {
  return {
    key: encodeSong(song), seconds: songSeconds(song), seed: song.music.seed, timeline: clipTimeline(song),
    render: (rate) => renderSongBuffer(song, rate), fileName: (secs, ext) => clipFileName(song, secs, ext),
    now: () => musicPlayer().status().elapsedSec, stop: () => musicPlayer().stop(),
    hint: "Tip: kies bij stap 5 een lengte van 15 of 30 seconden voor een korte video.",
  };
}

export function MusicClip({ media, clip, onClip, onPlay, playing }: { media: ClipMedia; clip: Clip; onClip: (c: Clip) => void; onPlay: () => void; playing: boolean }) {
  const preview = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<(ClipImage & { url: string }) | null>(null);
  const [titleDraft, setTitleDraft] = useState(clip.title);
  const [titleError, setTitleError] = useState("");
  const [recording, setRecording] = useState<{ at: number; total: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [handedOff, setHandedOff] = useState<"save" | "share" | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const code = media.key;
  const timeline = media.timeline;
  const seed = media.seed;
  const size = FORMAT_SIZE[clip.format];
  // A frame inside the first chorus (or the middle) for the still preview.
  const posterT = useMemo(() => (timeline.sections.find((s) => s.kind === "chorus")?.start ?? timeline.seconds / 2) + 0.02, [timeline]);

  // A changed song or look makes an earlier file outdated.
  useEffect(() => { setResult((r) => { if (r) URL.revokeObjectURL(r.url); return null; }); setHandedOff(null); }, [code, clip.theme, clip.visual, clip.format, clip.title, clip.showParts, image?.url]);
  useEffect(() => () => { cancel.current?.(); }, []);
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);

  // Live preview: follows the song while it plays, otherwise a still frame.
  useEffect(() => {
    const canvas = preview.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let raf = 0;
    const draw = () => {
      const now = media.now();
      const t = playing && now !== null ? Math.max(0, now) : posterT;
      drawClipFrame(ctx, clip, clipFrame(timeline, t), seed, image);
      if (playing) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [playing, clip, timeline, image, posterT, seed, media]);

  function setTitle(value: string) {
    setTitleDraft(value);
    const { findings } = checkMusicDescription(value || "x");
    if (value.trim() && findings.length) { setTitleError("Zet geen accountnamen, links of contactgegevens in de tekst."); return; }
    setTitleError("");
    onClip({ ...clip, title: value.slice(0, CLIP_TITLE_MAX) });
  }

  async function pickImage(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setError("Kies een foto (JPG, PNG of HEIC)."); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => setImage({ source: img, width: img.naturalWidth, height: img.naturalHeight, url });
    img.onerror = () => { URL.revokeObjectURL(url); setError("Deze foto kan je browser niet openen."); };
    img.src = url;
  }

  async function record() {
    setError(""); setHandedOff(null);
    if (typeof MediaRecorder === "undefined") { setError("Je browser kan geen video opnemen. Probeer Safari op iPhone of Chrome."); return; }
    const mime = pickMime((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) { setError("Je browser kan geen video opnemen. Probeer Safari op iPhone of Chrome."); return; }
    media.stop();
    // Created inside the tap, so iPhone allows the sound.
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ac = new AC();
    void ac.resume();
    const total = media.seconds;
    setRecording({ at: 0, total });
    let stopped = false;
    const cleanups: (() => void)[] = [() => { void ac.close().catch(() => {}); }];
    cancel.current = () => { stopped = true; cleanups.forEach((c) => c()); setRecording(null); };
    try {
      const buffer = await media.render(44_100);
      normalize(buffer.getChannelData(0));
      if (stopped) return;
      const canvas = document.createElement("canvas");
      canvas.width = size.width; canvas.height = size.height;
      const ctx = canvas.getContext("2d")!;
      drawClipFrame(ctx, clip, clipFrame(timeline, 0), seed, image);
      const capture = (canvas as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }).captureStream?.(CLIP_FPS);
      if (!capture) throw new Error("no_capture");
      const dest = ac.createMediaStreamDestination();
      const src = ac.createBufferSource();
      src.buffer = buffer;
      src.connect(dest);
      const rec = new MediaRecorder(new MediaStream([...capture.getVideoTracks(), ...dest.stream.getAudioTracks()]), { mimeType: mime, videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: 128_000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const done = new Promise<void>((resolve) => { rec.onstop = () => resolve(); });
      rec.start();
      const startAt = ac.currentTime + 0.2;
      src.start(startAt);
      cleanups.push(() => { try { src.stop(); } catch { /* not started */ } if (rec.state !== "inactive") rec.stop(); capture.getTracks().forEach((t) => t.stop()); });
      // The song's bar 0 sits 0.05 s into the rendered buffer (src/music/render.ts).
      await new Promise<void>((resolve) => {
        let last = -1;
        const tick = () => {
          if (stopped) return resolve();
          const t = ac.currentTime - startAt - 0.05;
          drawClipFrame(ctx, clip, clipFrame(timeline, Math.max(0, t)), seed, image);
          const sec = Math.floor(Math.max(0, t));
          if (sec !== last) { last = sec; setRecording({ at: Math.min(total, sec), total }); }
          if (t >= total + 0.2) return resolve();
          // A timer, not only animation frames, so a short screen dim doesn't freeze the picture.
          setTimeout(tick, 1000 / CLIP_FPS);
        };
        tick();
      });
      if (stopped) return;
      rec.stop();
      await done;
      capture.getTracks().forEach((t) => t.stop());
      const type = mime.split(";")[0]!;
      const blob = new Blob(chunks, { type });
      if (blob.size < 1000) throw new Error("empty");
      const file = new File([blob], media.fileName(total, extensionFor(mime)), { type });
      setResult((r) => { if (r) URL.revokeObjectURL(r.url); return { url: URL.createObjectURL(blob), file, mime, seconds: total }; });
    } catch {
      if (!stopped) setError("De video maken lukte niet in deze browser. Afspelen en het WAV-bestand werken wel.");
    } finally {
      if (!stopped) { cleanups[0]!(); setRecording(null); }
      cancel.current = null;
    }
  }

  const canShare = !!result && typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [result.file] });
  function save() {
    if (!result) return;
    const a = document.createElement("a");
    a.href = result.url; a.download = result.file.name;
    document.body.appendChild(a); a.click(); a.remove();
    setHandedOff("save");
  }
  async function share() {
    if (!result) return;
    try { await navigator.share({ files: [result.file] }); setHandedOff("share"); } catch { /* closed */ }
  }

  const [bg1, , acc] = THEME_COLORS[clip.theme];
  return (
    <div className="mv" data-testid="music-video">
      <p className="mm-note"><b>Geanimeerde video, geen AI-video.</b> Vormen, kleuren, je tekst en eventueel je foto bewegen op de beat van dit nummer. Echte AI-videogeneratie (bewegende mensen of scènes) kan PromptPlay niet maken.</p>
      <div className={`mv-stage f${clip.format.replace(":", "x")}`} style={{ background: bg1, borderColor: acc }}>
        <canvas ref={preview} width={size.width} height={size.height} aria-label="Voorbeeld van de muziekvideo" data-testid="mv-preview" />
      </div>
      <div className="mm-actions">
        <button type="button" className="mm-ghost" onClick={onPlay} disabled={!!recording}>{playing ? "■ Stop voorbeeld" : "▶ Bekijk met muziek"}</button>
      </div>

      <div className="mm-chips" role="radiogroup" aria-label="Kleuren">
        {CLIP_THEMES.map((t) => <button key={t} type="button" role="radio" aria-checked={clip.theme === t} className="mm-chip" onClick={() => onClip({ ...clip, theme: t })}><span className="mv-swatch" style={{ background: `linear-gradient(135deg, ${THEME_COLORS[t][0]}, ${THEME_COLORS[t][2]})` }} />{THEME_LABEL[t]}</button>)}
      </div>
      <div className="mm-chips" role="radiogroup" aria-label="Vormen">
        {CLIP_VISUALS.map((v) => <button key={v} type="button" role="radio" aria-checked={clip.visual === v} className="mm-chip" onClick={() => onClip({ ...clip, visual: v })}>{VISUAL_LABEL[v]}</button>)}
      </div>
      <div className="mm-chips" role="radiogroup" aria-label="Formaat">
        {CLIP_FORMATS.map((f) => <button key={f} type="button" role="radio" aria-checked={clip.format === f} className="mm-chip" onClick={() => onClip({ ...clip, format: f })}>{FORMAT_LABEL[f]}</button>)}
      </div>
      <label className="mm-field">
        Tekst in de video (mag leeg)
        <input type="text" maxLength={CLIP_TITLE_MAX} value={titleDraft} onChange={(e) => setTitle(e.target.value)} placeholder="bijv. Zomer 2026" aria-label="Tekst in de video" />
      </label>
      {titleError && <p role="alert" className="mm-error">{titleError}</p>}
      <label className="mm-check"><input type="checkbox" checked={clip.showParts} onChange={(e) => onClip({ ...clip, showParts: e.target.checked })} /> Toon de delen (Intro, Refrein, …)</label>
      <div className="mm-actions">
        <label className="mm-ghost mm-linkbtn mv-file">
          {image ? "Andere foto" : "Eigen foto als achtergrond"}
          <input type="file" accept="image/*" onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = ""; }} aria-label="Kies een eigen foto" />
        </label>
        {image && <button type="button" className="mm-ghost" onClick={() => setImage(null)}>Foto weghalen</button>}
      </div>
      <p className="mm-note">Je foto en tekst blijven op dit apparaat; ze worden niet geüpload.</p>

      <div className="mm-actions">
        {recording
          ? <button type="button" className="mm-ghost" onClick={() => cancel.current?.()} data-testid="mv-cancel">Stop met maken</button>
          : <button type="button" className="mm-primary" onClick={() => void record()} disabled={!!titleError} data-testid="mv-make">Maak video ({mmss(Math.round(media.seconds))})</button>}
      </div>
      {recording && <p className="mm-note" role="status" data-testid="mv-progress">Video maken… {mmss(recording.at)} / {mmss(recording.total)}. Dit duurt even lang als het nummer; houd dit scherm open.</p>}
      {!recording && !result && <p className="mm-note">Maken duurt even lang als het nummer.{media.hint ? ` ${media.hint}` : ""}</p>}
      {error && <p role="alert" className="mm-error">{error}</p>}

      {result && (
        <div className="mv-result" data-testid="mv-result">
          <video src={result.url} controls playsInline className={`mv-video f${clip.format.replace(":", "x")}`} data-testid="mv-video" />
          <div className="mm-actions">
            <button type="button" className="mm-primary" onClick={save} data-testid="mv-save">Bewaar video</button>
            <button type="button" className="mm-primary" onClick={() => void share()} disabled={!canShare} data-testid="mv-share">Deel video</button>
          </div>
          <p className="mm-note" data-testid="mv-format">{result.file.name} · {(result.file.size / 1e6).toFixed(1)} MB · {result.mime.startsWith("video/mp4") ? "MP4" : "WebM (deze browser maakt geen MP4; Safari op iPhone en Chrome wel)"}</p>
          {!canShare && <p className="mm-note">Delen kan niet in deze browser; gebruik ‘Bewaar video’.</p>}
          {handedOff === "save" && <p className="mm-note" role="status">De video staat in je downloads. Op iPhone: tik op ‘Bewaar video’ in het deelmenu om hem in Foto’s te zetten.</p>}
          {handedOff === "share" && <p className="mm-note" role="status">Doorgegeven aan de app die je koos. PromptPlay stuurt zelf niets door.</p>}
        </div>
      )}
    </div>
  );
}
