"use client";

import { useEffect, useRef, useState } from "react";
import { createWorld, DT, step, TICK_HZ, type World } from "@/engine";
import { drawWorld } from "@/render/canvas-renderer";
import { GameFx } from "@/render/fx";
import { PALETTES } from "@/render/themes";
import type { GameSpec } from "@/spec/schema";
import { levelSpec } from "@/spec/levels";
import { musicPlayer } from "@/music/player";
import { decodeMusic } from "@/music/settings";
import { extensionFor, pickMime } from "@/music/video";
import { t } from "@/i18n/lang";
import { brandPalette } from "./brand";
import type { MakerRole } from "./fan-links";
import { loadFanSong } from "./fan-song";
import {
  CLIP_HOOKS, clipLink, clipPhase, END_SECONDS, FAN_CLIP_BITRATE, FAN_CLIP_FRAME, FAN_CLIP_SECONDS, fanClipFileName, fitTile, hookLabel, hookText,
  INTRO_SECONDS, wrapText, type ClipHook,
} from "./fan-clip";

/**
 * "Maak een clip": a 15-second vertical video of a published fan game for TikTok, Reels or Shorts. Computer
 * players play the game (level 2, so it moves) on the maker's own song, with the maker's line at the top and the
 * game's link at the end. Recorded in this browser in real time; nothing is uploaded and no play is counted.
 */
type ClipData = { id: string; title: string; artist: string; spec: GameSpec; music: string; bpm: number; files: Record<string, { bytes: number }>; songTitle?: string; artistScore?: number; role?: MakerRole; photo?: { bytes: number }; brandColor?: string };
interface Result { url: string; file: File; mime: string }

const BG = "#0e0c1c";
const ACCENT = "#7c4dff";
const FONT = "Inter, system-ui, -apple-system, sans-serif";
/** Where the game sits in the 720×1280 frame. */
const GAME_BOX = { x: 30, y: 300, w: 660, h: 700 } as const;

export function FanClip({ id }: { id: string }) {
  const [game, setGame] = useState<ClipData | null>(null);
  const [state, setState] = useState<"loading" | "missing" | "ready">("loading");
  const [hook, setHook] = useState<ClipHook>("release");
  const [recording, setRecording] = useState<number | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [handedOff, setHandedOff] = useState<"save" | "share" | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const cancel = useRef<(() => void) | null>(null);
  const photo = useRef<HTMLImageElement | null>(null);
  const host = typeof window === "undefined" ? "play.getluvo.nl" : window.location.host;

  useEffect(() => {
    let live = true;
    fetch(`/api/fan-public/${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : null)).then((j: { game?: ClipData } | null) => {
      if (!live) return;
      if (!j?.game) { setState("missing"); return; }
      setGame(j.game);
      setHook(j.game.artistScore ? "challenge" : "release");
      if (j.game.photo) {
        const img = new Image();
        img.onload = () => { photo.current = img; };
        img.src = `/api/fan-public/${j.game.id}/image?v=${j.game.photo.bytes}`;
      }
      setState("ready");
    }).catch(() => { if (live) setState("missing"); });
    return () => { live = false; cancel.current?.(); };
  }, [id]);

  // A still of the first frame as preview, redrawn when the line changes.
  useEffect(() => {
    if (!game || recording !== null) return;
    const ctx = preview.current?.getContext("2d");
    if (!ctx) return;
    const world = warmWorld(game.spec, 1);
    drawFrame(ctx, game, hook, world, 0.6, host, photo.current, null);
  }, [game, hook, recording, host]);

  async function record() {
    if (!game) return;
    setError(""); setHandedOff(null);
    if (typeof MediaRecorder === "undefined") { setError(t("Je browser kan geen video opnemen. Probeer Safari op iPhone of Chrome.", "Your browser cannot record video. Try Safari on iPhone or Chrome.")); return; }
    const mime = pickMime((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) { setError(t("Je browser kan geen video opnemen. Probeer Safari op iPhone of Chrome.", "Your browser cannot record video. Try Safari on iPhone or Chrome.")); return; }
    const player = musicPlayer();
    player.unlock(); // inside the tap, so iPhone allows the sound
    setRecording(0);
    let stopped = false;
    const cleanups: (() => void)[] = [];
    cancel.current = () => { stopped = true; cleanups.forEach((c) => c()); player.stop(); setRecording(null); };
    try {
      const music = decodeMusic(game.music);
      if (game.music && !music) throw new Error("music");
      await loadFanSong(game);
      if (stopped) return;
      const canvas = document.createElement("canvas");
      canvas.width = FAN_CLIP_FRAME.width; canvas.height = FAN_CLIP_FRAME.height;
      const ctx = canvas.getContext("2d")!;
      let seed = 0;
      let world = warmWorld(game.spec, 2, seed);
      const fx = new GameFx(true);
      drawFrame(ctx, game, hook, world, 0, host, photo.current, fx);
      const capture = (canvas as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }).captureStream?.(FAN_CLIP_FRAME.fps);
      if (!capture) throw new Error("capture");
      const audio = music ? player.captureStream() : null;
      const rec = new MediaRecorder(new MediaStream([...capture.getVideoTracks(), ...(audio?.getAudioTracks() ?? [])]), { mimeType: mime, videoBitsPerSecond: FAN_CLIP_BITRATE, audioBitsPerSecond: 128_000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const done = new Promise<void>((resolve) => { rec.onstop = () => resolve(); });
      cleanups.push(() => { if (rec.state !== "inactive") rec.stop(); capture.getTracks().forEach((tr) => tr.stop()); });
      const t0 = performance.now();
      rec.start();
      // The music follows the clip's own clock, so a new round of the game does not restart the song.
      if (music) player.play(music, { key: `clip:${game.id}:${t0}`, clock: () => performance.now() - t0, startAt: 0 });
      await new Promise<void>((resolve) => {
        let last = t0;
        let acc = 0;
        let shown = -1;
        const tick = () => {
          if (stopped) return resolve();
          const now = performance.now();
          const sec = (now - t0) / 1000;
          acc += Math.min(0.25, (now - last) / 1000);
          last = now;
          while (acc >= DT) {
            if (world.phase === "ended") { seed += 1; world = warmWorld(game.spec, 2, seed); }
            step(world);
            acc -= DT;
          }
          drawFrame(ctx, game, hook, world, sec, host, photo.current, fx);
          const whole = Math.floor(sec);
          if (whole !== shown) { shown = whole; setRecording(Math.min(FAN_CLIP_SECONDS, whole)); }
          if (sec >= FAN_CLIP_SECONDS) return resolve();
          // A timer, not only animation frames, so a short screen dim doesn't freeze the picture.
          setTimeout(tick, 1000 / FAN_CLIP_FRAME.fps);
        };
        tick();
      });
      if (stopped) return;
      rec.stop();
      await done;
      player.stop();
      capture.getTracks().forEach((tr) => tr.stop());
      const type = mime.split(";")[0]!;
      const blob = new Blob(chunks, { type });
      if (blob.size < 1000) throw new Error("empty");
      const file = new File([blob], fanClipFileName(game.artist, extensionFor(mime)), { type });
      setResult((r) => { if (r) URL.revokeObjectURL(r.url); return { url: URL.createObjectURL(blob), file, mime }; });
    } catch {
      if (!stopped) setError(t("De clip maken lukte niet in deze browser. Probeer Safari op iPhone of Chrome.", "Making the clip did not work in this browser. Try Safari on iPhone or Chrome."));
      player.stop();
    } finally {
      if (!stopped) setRecording(null);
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
    if (!result || !game) return;
    try {
      await navigator.share({ files: [result.file], text: t(`Speel mijn game: ${clipLink(host, game.id)}`, `Play my game: ${clipLink(host, game.id)}`) });
      setHandedOff("share");
    } catch { /* closed */ }
  }

  if (state === "loading") return <main className="fan"><p>{t("Laden…", "Loading…")}</p></main>;
  if (state === "missing" || !game) return <main className="fan"><h1>{t("Deze game bestaat niet (meer)", "This game does not exist (any more)")}</h1></main>;

  return (
    <main className="fan fan-clip" data-testid="fan-clip">
      <h1>{t("Maak een clip", "Make a clip")}</h1>
      <p>{t(
        `Een video van 15 seconden van ‘${game.title}’ voor TikTok, Reels of Shorts. Computerspelers spelen je game op je eigen nummer, en aan het eind staat de link. Zo zien je volgers meteen wat ze kunnen spelen.`,
        `A 15-second video of ‘${game.title}’ for TikTok, Reels or Shorts. Computer players play your game on your own song, and the link is at the end, so your followers see straight away what they can play.`,
      )}</p>
      <div className="mm-chips" role="radiogroup" aria-label={t("Tekst bovenin", "Line at the top")}>
        {CLIP_HOOKS.map((h) => (
          <button key={h} type="button" role="radio" aria-checked={hook === h} className="mm-chip" onClick={() => setHook(h)} disabled={recording !== null} data-testid={`fan-clip-hook-${h}`}>
            {hookLabel(h)}
          </button>
        ))}
      </div>
      <p className="mm-note" data-testid="fan-clip-hook-text">“{hookText(hook, game)}”</p>
      <div className="mv-stage f9x16" style={{ background: BG, borderColor: ACCENT }}>
        <canvas ref={preview} width={FAN_CLIP_FRAME.width} height={FAN_CLIP_FRAME.height} aria-label={t("Voorbeeld van de clip", "Clip preview")} data-testid="fan-clip-preview" />
      </div>
      <div className="mm-actions">
        {recording !== null
          ? <button type="button" className="mm-ghost" onClick={() => cancel.current?.()} data-testid="fan-clip-cancel">{t("Stop met maken", "Stop making")}</button>
          : <button type="button" className="mm-primary" onClick={() => void record()} data-testid="fan-clip-make">{t("Maak clip (15 s)", "Make clip (15 s)")}</button>}
      </div>
      {recording !== null && <p className="mm-note" role="status" data-testid="fan-clip-progress">{t(`Clip maken… ${recording} / ${FAN_CLIP_SECONDS} s. Houd dit scherm open.`, `Making the clip… ${recording} / ${FAN_CLIP_SECONDS} s. Keep this screen open.`)}</p>}
      {error && <p role="alert" className="mm-error">{error}</p>}
      {result && (
        <div className="mv-result" data-testid="fan-clip-result">
          <video src={result.url} controls playsInline className="mv-video f9x16" data-testid="fan-clip-video" />
          <div className="mm-actions">
            <button type="button" className="mm-primary" onClick={save} data-testid="fan-clip-save">{t("Bewaar video", "Save video")}</button>
            <button type="button" className="mm-primary" onClick={() => void share()} disabled={!canShare} data-testid="fan-clip-share">{t("Deel video", "Share video")}</button>
          </div>
          <p className="mm-note">{result.file.name} · {(result.file.size / 1e6).toFixed(1)} MB · {result.mime.startsWith("video/mp4") ? "MP4" : t("WebM (deze browser maakt geen MP4; Safari op iPhone en Chrome wel)", "WebM (this browser makes no MP4; Safari on iPhone and Chrome do)")}</p>
          {!canShare && <p className="mm-note">{t("Delen kan niet in deze browser; gebruik ‘Bewaar video’.", "Sharing is not possible in this browser; use ‘Save video’.")}</p>}
          {handedOff === "save" && <p className="mm-note" role="status">{t("De video staat in je downloads.", "The video is in your downloads.")}</p>}
          {handedOff === "share" && <p className="mm-note" role="status">{t("Doorgegeven aan de app die je koos. PromptPlay stuurt zelf niets door.", "Handed to the app you chose. PromptPlay sends nothing itself.")}</p>}
          <p className="mm-note">{t(`Tip: zet de link ${clipLink(host, game.id)} ook in je bio of je bijschrift.`, `Tip: put the link ${clipLink(host, game.id)} in your bio or caption too.`)}</p>
        </div>
      )}
      <p className="mm-note">{t(
        "In de video staat ‘Demo: computerspelers’, zodat kijkers weten dat het geen echte spelers zijn. De video wordt in je browser gemaakt en niet geüpload; maken telt niet als gespeeld.",
        "The video says ‘Demo: computer players’, so viewers know these are not real players. The video is made in your browser and not uploaded; making it does not count as a play.",
      )}</p>
      <p><a href={`/fan/${game.id}`}>{t("Naar de game", "To the game")}</a></p>
    </main>
  );
}

/** A world with computer players in every slot, past its countdown, so the clip opens in the action. */
function warmWorld(spec: GameSpec, level: number, seed = 0): World {
  const s = levelSpec(spec, level);
  const world = createWorld(s, { seed: s.seed + seed, botDriven: { humans: "normal" } });
  for (let i = 0; i < 10 * TICK_HZ && world.phase === "countdown"; i++) step(world);
  for (let i = 0; i < TICK_HZ && world.phase === "playing"; i++) step(world);
  return world;
}

const arenaCanvas = (() => {
  let c: HTMLCanvasElement | null = null;
  return (w: number, h: number) => {
    c ??= document.createElement("canvas");
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    return c;
  };
})();

/** One frame of the clip: the maker's line, the game, the artist and song, the link; the end card at the end. */
function drawFrame(ctx: CanvasRenderingContext2D, game: ClipData, hook: ClipHook, world: World, sec: number, host: string, photo: HTMLImageElement | null, fx: GameFx | null) {
  const { width: W, height: H } = FAN_CLIP_FRAME;
  const phase = clipPhase(sec);
  ctx.textAlign = "center";
  ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);

  // The game, scaled to fit its box.
  const spec = world.spec;
  const tile = fitTile(spec.arena.width, spec.arena.height, GAME_BOX.w, GAME_BOX.h);
  const aw = spec.arena.width * tile, ah = spec.arena.height * tile;
  const ax = Math.round((W - aw) / 2), ay = Math.round(GAME_BOX.y + (GAME_BOX.h - ah) / 2);
  const base = PALETTES[spec.arena.theme];
  const pal = game.brandColor ? brandPalette(base, game.brandColor) : base;
  const arena = arenaCanvas(aw, ah);
  const actx = arena.getContext("2d")!;
  if (fx) fx.update(world, tile, 1 / FAN_CLIP_FRAME.fps);
  drawWorld(actx, world, tile, { backdrop: Boolean(photo), palette: pal, beforePlayers: fx ? () => fx.drawTrails(actx, world, tile) : undefined });
  if (fx) fx.drawOver(actx, world, tile);
  if (photo) drawCover(ctx, photo, ax, ay, aw, ah);
  ctx.drawImage(arena, ax, ay);

  // The maker's line: big over the game at the start, then at the top.
  const line = hookText(hook, game);
  if (phase === "intro") {
    const a = Math.min(1, (INTRO_SECONDS - sec) / 0.4);
    ctx.fillStyle = `rgba(14,12,28,${0.55 * a})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = Math.max(0, a);
    drawLines(ctx, line, W / 2, 560, 640, `800 64px ${FONT}`, "#ffffff", 76);
    ctx.globalAlpha = 1;
  }
  else drawLines(ctx, line, W / 2, 120, 660, `800 44px ${FONT}`, "#ffffff", 54);

  // Who made it.
  const who = game.songTitle ? `${game.artist} · ${game.songTitle}` : game.artist;
  ctx.font = `700 30px ${FONT}`; ctx.fillStyle = "#ffd60a";
  ctx.fillText(clamp(ctx, who, 660), W / 2, GAME_BOX.y + GAME_BOX.h + 50);

  // The link, always on screen.
  const link = clipLink(host, game.id);
  const pulse = 1 + 0.03 * Math.sin(sec * 4);
  ctx.save(); ctx.translate(W / 2, 1120); ctx.scale(pulse, pulse);
  ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.roundRect(-300, -46, 600, 92, 46); ctx.fill();
  ctx.font = `800 36px ${FONT}`; ctx.fillStyle = "#ffffff"; ctx.fillText(t("Speel gratis mee", "Play for free"), 0, 13);
  ctx.restore();
  ctx.font = `600 28px ${FONT}`; ctx.fillStyle = "#c9c2ff"; ctx.fillText(clamp(ctx, link, 680), W / 2, 1205);
  ctx.font = `400 18px ${FONT}`; ctx.fillStyle = "#8a86a6"; ctx.fillText(t("Demo: computerspelers spelen deze game", "Demo: computer players play this game"), W / 2, 1250);

  // End card.
  if (phase === "end") {
    const a = Math.min(1, (sec - (FAN_CLIP_SECONDS - END_SECONDS)) / 0.4);
    ctx.fillStyle = `rgba(14,12,28,${0.88 * a})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a;
    ctx.font = `800 60px ${FONT}`; ctx.fillStyle = "#ffffff"; ctx.fillText(t("Speel mijn game", "Play my game"), W / 2, 470);
    ctx.font = `700 34px ${FONT}`; ctx.fillStyle = "#ffd60a"; ctx.fillText(clamp(ctx, game.artist, 660), W / 2, 540);
    ctx.font = `800 38px ${FONT}`; ctx.fillStyle = "#c9c2ff"; ctx.fillText(clamp(ctx, link, 680), W / 2, 660);
    ctx.font = `600 28px ${FONT}`; ctx.fillStyle = "#ffffff"; ctx.fillText(t("Link in bio · Niet luisteren. Spelen.", "Link in bio · Don't just listen. Play."), W / 2, 740);
    ctx.globalAlpha = 1;
  }
}

function drawLines(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, font: string, color: string, lh: number) {
  ctx.font = font; ctx.fillStyle = color;
  wrapText(text, maxW, (s) => ctx.measureText(s).width).slice(0, 3).forEach((l, i) => ctx.fillText(l, x, y + i * lh));
}

/** Shortens text with … so it fits one line. */
function clamp(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxW) s = s.slice(0, -1);
  return `${s}…`;
}

/** Draws an image so it fills the box (like CSS object-fit: cover). */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const r = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / r, sh = h / r;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}
