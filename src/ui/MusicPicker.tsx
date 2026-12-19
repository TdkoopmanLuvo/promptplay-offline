"use client";

import { useEffect, useRef, useState } from "react";
import { musicPlayer } from "@/music/player";
import { renderBarsWav } from "@/music/render";
import {
  encodeMusic, MUSIC_STYLES, musicFromDescription, musicLabel, STYLE_GROUP_LABEL, STYLE_INFO,
  type MusicSettings, type MusicStyle, type StyleGroup,
} from "@/music/settings";
import {
  endScreenEvents, gameBarEvents, gameCueTimes, gameMusicFromRules, gameMusicText, isMusicStyle, OUTRO_BARS, soundtrackBars, soundtrackPlan, soundtrackTimeline, startBarsFor,
  type GameMusicFacts,
} from "@/music/soundtrack";
import { outroEvents, type NoteEvent } from "@/music/compose";
import type { GameSpec } from "@/spec/schema";
import { goalText } from "@/spec/describe";
import { useMusicStatus } from "./MusicControls";
import { adaptivePackFor } from "@/music/adaptive";
import { AiSoundtrack } from "./AiSoundtrack";
import { ArtistStems } from "./ArtistStems";
import { t } from "@/i18n/lang";

/**
 * Choose the music for a game. Two separate things happen here:
 * - choosing: a style button, or "Passend bij deze game", where the local AI (or fixed rules when the AI
 *   is not available) picks a bounded plan — style, energy, mood, tempo — from the game's own text;
 * - sound: PromptPlay's composer writes the notes with fixed rules and the browser's synthesizer plays
 *   them. No AI makes the sound, and nothing is a recording.
 * The mood text stays on this device: it only picks tempo, energy and harmony and is never saved or shared.
 */

type Moment = "start" | "action" | "cue" | "finale" | "end";
const MOMENT_LABEL: Record<Moment, string> = {
  get start() { return t("Rustig begin", "Calm start"); },
  get action() { return t("Actie", "Action"); },
  get cue() { return t("Spelmoment komt eraan", "Game moment coming"); },
  finale: "Finale",
  get end() { return t("Eindscherm", "End screen"); },
};
const GROUPS: StyleGroup[] = ["game", "electronic", "band", "calm"];
const energyLabels = () => [t("Rustig", "Calm"), t("Normaal", "Normal"), "Wild"];

/** Notes per bar for listening to one moment of the game (loops until stopped). */
function momentBars(m: MusicSettings, moment: Moment): (bar: number) => NoteEvent[] {
  switch (moment) {
    case "start": return (bar) => gameBarEvents(m, bar - 2);
    case "action": return (bar) => gameBarEvents(m, startBarsFor(m) + bar);
    case "cue": return (bar) => gameBarEvents(m, startBarsFor(m) + bar, { rush: false, finale: false, cue: bar % 4 === 3 });
    case "finale": return (bar) => gameBarEvents(m, startBarsFor(m) + bar, { rush: false, finale: true });
    case "end": return (bar) => (bar === 0 ? outroEvents(m) : bar < OUTRO_BARS ? [] : endScreenEvents(m, bar - OUTRO_BARS));
  }
}

function gameFacts(game: GameSpec | null, idea: string): GameMusicFacts | null {
  if (game) return { title: game.meta.title, description: game.meta.description, theme: game.arena.theme, goal: goalText(game) };
  if (idea.trim()) return { title: idea.trim().slice(0, 60), description: idea.trim().slice(0, 140), theme: "", goal: "" };
  return null;
}

/** Round length of a game in seconds: countdown, play time, and whether the end is a timer. */
function roundOf(game: GameSpec | null) {
  if (!game) return { countdownSec: 3, playSec: 60, timed: true };
  const timed = game.winCondition.type !== "last_alive";
  const playSec = timed ? Math.min(game.round.maxDurationSec, (game.winCondition as { seconds: number }).seconds) : game.round.maxDurationSec;
  return { countdownSec: game.round.countdownSec, playSec, timed };
}

export function MusicPicker({ value, onChange, disabled = false, game = null, idea = "" }: {
  value: MusicSettings | null; onChange: (m: MusicSettings | null) => void; disabled?: boolean; game?: GameSpec | null; idea?: string;
}) {
  const [mood, setMood] = useState("");
  const [variation, setVariation] = useState(0);
  const [picking, setPicking] = useState(false);
  const [why, setWhy] = useState("");
  const [moment, setMoment] = useState<Moment | null>(null);
  const [exporting, setExporting] = useState<number | null>(null);
  /** Export length: the game's round, or a longer fixed piece (a long session, a stream, listening). */
  const [exportSec, setExportSec] = useState<number | null>(null);
  const [exportUrl, setExportUrl] = useState<{ url: string; name: string; sec: number } | null>(null);
  const status = useMusicStatus();
  const pick = useRef<AbortController | null>(null);
  const previewing = status.playing && status.key?.startsWith("preview:");
  const facts = gameFacts(game, idea);

  useEffect(() => () => { if (musicPlayer().status().key?.startsWith("preview:")) musicPlayer().stop(); pick.current?.abort(); }, []);
  // Changing the choice while listening plays the new choice.
  const code = value ? encodeMusic(value) : null;
  useEffect(() => {
    const player = musicPlayer();
    if (!player.status().key?.startsWith("preview:")) return;
    if (!value) { player.stop(); setMoment(null); return; }
    startPreview(value, moment ?? "action");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);
  useEffect(() => () => { if (exportUrl) URL.revokeObjectURL(exportUrl.url); }, [exportUrl]);
  // Another choice: the exported file no longer matches it.
  useEffect(() => { setExportUrl(null); }, [code, exportSec]);

  const keep = (m: MusicSettings): MusicSettings => (value?.end === "loop" ? { ...m, end: "loop" } : m);
  function choose(style: MusicStyle | null, text = mood, v = variation) {
    setWhy("");
    onChange(style ? keep(musicFromDescription(style, text, v)) : null);
  }
  function tweak(patch: Partial<MusicSettings>) {
    if (!value) return;
    const next = { ...value, ...patch };
    if (next.end === undefined) delete next.end;
    onChange(next);
  }

  function startPreview(m: MusicSettings, which: Moment) {
    const player = musicPlayer();
    player.unlock();
    if (!player.enabled) player.setEnabled(true);
    setMoment(which);
    const now = performance.now();
    const pack = adaptivePackFor(encodeMusic(m));
    if (pack) {
      // Adaptive AI soundtrack: play the game music itself and set the game's state for this moment.
      const bar = (240 / pack.bpm) * 1000;
      const startAt = which === "start" ? now + 150 : now - startBarsFor(m) * bar;
      player.play(m, { key: `preview:${encodeMusic(m)}:${which}:ai`, clock: () => performance.now(), startAt });
      player.setCue(which === "cue");
      player.setFinale(which === "finale");
      if (which === "end") setTimeout(() => player.end(), 1500);
      return;
    }
    player.play(m, { key: `preview:${encodeMusic(m)}:${which}`, clock: () => performance.now(), startAt: now + 150, bars: momentBars(m, which) });
  }

  /** The local AI picks a plan from the game's own text; fixed rules when the AI is off, busy or slow. */
  async function fitGame() {
    if (!facts) return;
    musicPlayer().unlock();
    pick.current?.abort();
    const ctrl = new AbortController();
    pick.current = ctrl;
    setPicking(true);
    const rules = () => { const r = gameMusicFromRules(facts, variation); return { m: r.music, why: t(`Vaste regels kozen ${STYLE_INFO[r.music.style].label} (${r.reason})`, `Fixed rules chose ${STYLE_INFO[r.music.style].label} (${r.reason})`) }; };
    const timer = setTimeout(() => ctrl.abort(), 35_000);
    let result: { m: MusicSettings; why: string };
    try {
      const res = await fetch("/api/music-plan", { method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ description: gameMusicText(facts), variation }) });
      const data = await res.json().catch(() => null) as { ok?: boolean; source?: string; song?: { music?: MusicSettings }; note?: string } | null;
      const m = data?.ok ? data.song?.music : null;
      if (m && isMusicStyle(m.style) && data?.source === "ai") result = { m, why: t(`De lokale AI koos ${STYLE_INFO[m.style].label} bij je game`, `The local AI chose ${STYLE_INFO[m.style].label} for your game`) };
      else if (m && isMusicStyle(m.style)) {
        // The server answered with its keyword plan (AI off, busy or at its limit): use the game rules instead, they know game themes.
        result = rules();
        result.why += data?.note === "ai_busy" ? t("; de AI was bezig met een game", "; the AI was busy with a game") : data?.note === "ai_limit" ? t("; AI-limiet bereikt", "; AI limit reached") : t("; AI niet beschikbaar", "; AI not available");
      } else result = rules();
    } catch {
      result = rules();
      if (ctrl.signal.aborted) result.why += t("; de AI was niet op tijd klaar", "; the AI was not ready in time");
    } finally {
      clearTimeout(timer);
      if (pick.current === ctrl) { pick.current = null; setPicking(false); }
    }
    onChange(keep(result.m));
    setWhy(result.why);
  }

  async function exportWav() {
    if (!value) return;
    setExporting(0);
    try {
      const base = roundOf(game);
      const round = exportSec ? { ...base, playSec: exportSec, timed: true } : base;
      const plan = soundtrackPlan(value, round, 8, value.end === "loop", game ? gameCueTimes(game.events, round.playSec) : []);
      const blob = await renderBarsWav(value, soundtrackBars(value, plan, value.end === "loop"), plan.seconds, 32_000, (p) => setExporting(p));
      const name = `promptplay-soundtrack-${value.style}-${Math.round(plan.seconds)}s.wav`;
      setExportUrl({ url: URL.createObjectURL(blob), name, sec: Math.round(plan.seconds) });
    } finally { setExporting(null); }
  }

  const round = roundOf(game);
  const cues = game ? gameCueTimes(game.events, round.playSec) : [];
  const [lo, hi] = value ? STYLE_INFO[value.style].range : [60, 180];
  return (
    <fieldset className="music-picker" data-testid="music-picker" disabled={disabled}>
      <legend>{t("Muziek", "Music")}</legend>
      {facts && (
        <div className="row">
          <button type="button" className="secondary" data-testid="music-fit-game" onClick={() => void fitGame()} disabled={picking}>
            {picking ? t("AI kiest muziek…", "AI is choosing music…") : t("🎮 Passend bij deze game", "🎮 Fits this game")}
          </button>
        </div>
      )}
      {why && <p className="muted small" data-testid="music-why">{why}. {t("Daarna maakt PromptPlay de noten met vaste regels en speelt je browser ze af met synthesizers.", "Then PromptPlay writes the notes with fixed rules and your browser plays them with synthesizers.")}</p>}
      <div className="music-styles" role="radiogroup" aria-label={t("Muziekstijl", "Music style")}>
        <button type="button" role="radio" aria-checked={!value} className={value ? "secondary" : ""} onClick={() => choose(null)}>{t("Geen muziek", "No music")}</button>
        {GROUPS.map((g) => (
          <div key={g} className="ideas inline music-style-group">
            <span className="muted small">{STYLE_GROUP_LABEL[g]}</span>
            {MUSIC_STYLES.filter((s) => STYLE_INFO[s].group === g).map((style) => (
              <button key={style} type="button" role="radio" data-style={style} aria-checked={value?.style === style} className={value?.style === style ? "" : "secondary"} onClick={() => choose(style)}>
                {STYLE_INFO[style].label}
              </button>
            ))}
          </div>
        ))}
      </div>
      {value && (
        <>
          <p className="muted small" data-testid="music-summary">
            {musicLabel(value)}: {STYLE_INFO[value.style].sound}. {t("Originele instrumentale muziek, gemaakt in je browser met synthesizers. Geen zang.", "Original instrumental music, made in your browser with synthesizers. No vocals.")}
          </p>
          <div className="row" role="radiogroup" aria-label={t("Energie", "Energy")}>
            {energyLabels().map((label, i) => (
              <button key={label} type="button" role="radio" aria-checked={value.energy === i} className={value.energy === i ? "" : "secondary"} onClick={() => tweak({ energy: i })}>{label}</button>
            ))}
            <button type="button" className="secondary" aria-pressed={value.color === "dark"} onClick={() => tweak({ color: value.color === "dark" ? "bright" : "dark" })}>
              {value.color === "dark" ? t("Donker → vrolijk", "Dark → bright") : t("Vrolijk → donker", "Bright → dark")}
            </button>
          </div>
          <label className="music-mood">
            Tempo: {value.bpm} BPM
            <input type="range" min={lo} max={hi} value={value.bpm} onChange={(e) => tweak({ bpm: Number(e.target.value) })} aria-label="Tempo" />
          </label>
          <label className="music-mood">
            {t("Sfeer (optioneel)", "Mood (optional)")}
            <input
              type="text"
              value={mood}
              maxLength={120}
              placeholder={t("bijv. snel en vrolijk, of rustig en mysterieus", "e.g. fast and happy, or calm and mysterious")}
              onChange={(e) => { setMood(e.target.value); choose(value.style, e.target.value); }}
            />
          </label>
          <label className="row small">
            <input type="checkbox" checked={value.end === "loop"} onChange={(e) => tweak({ end: e.target.checked ? "loop" : undefined })} />
            {t("Op het eindscherm zacht doorspelen (anders stil na het slotakkoord)", "Keep playing softly on the end screen (otherwise silent after the closing chord)")}
          </label>
          <p className="muted small">{t("Luister per spelmoment. De muziek past zich in de game aan de ronde aan:", "Listen per game moment. In the game the music follows the round:")}</p>
          <ul className="muted small" data-testid="soundtrack-timeline">
            {soundtrackTimeline(value, soundtrackPlan(value, round, 8, value.end === "loop", cues), round, cues).map((l) => <li key={l}>{l}</li>)}
          </ul>
          <p className="muted small">{t("Wie doet wat", "Who does what")}: {why ? t("de keuze hierboven", "the choice above") : t("jij kiest de stijl", "you choose the style")}; {t("vaste regels schrijven de noten en volgen de ronde; de synthesizer in je browser maakt het geluid.", "fixed rules write the notes and follow the round; the synthesizer in your browser makes the sound.")}</p>
          <div className="row" role="group" aria-label={t("Luister per moment", "Listen per moment")}>
            {(Object.keys(MOMENT_LABEL) as Moment[]).map((k) => (
              <button key={k} type="button" data-moment={k} className={previewing && moment === k ? "" : "secondary"} onClick={() => { if (previewing && moment === k) { musicPlayer().stop(); setMoment(null); } else startPreview(value, k); }}>
                {previewing && moment === k ? `■ ${MOMENT_LABEL[k]}` : `▶ ${MOMENT_LABEL[k]}`}
              </button>
            ))}
            <button type="button" className="secondary" onClick={() => { const v = variation + 1; setVariation(v); choose(value.style, mood, v); }}>
              {t("Andere melodie", "Another melody")}
            </button>
          </div>
          <AiSoundtrack value={value} onReady={(m) => startPreview(m ?? value, "action")} onChoose={(m) => onChange(m)} />
          <ArtistStems value={value} onReady={() => startPreview(value, "action")} />
          <div className="row">
            <select aria-label={t("Lengte van de export", "Length of the export")} data-testid="music-export-length" value={exportSec ?? ""} onChange={(e) => setExportSec(e.target.value ? Number(e.target.value) : null)}>
              <option value="">{t("Deze ronde", "This round")} ({round.countdownSec + round.playSec} s)</option>
              {[120, 300, 600].map((sec) => <option key={sec} value={sec}>{sec / 60} {t("minuten", "minutes")}</option>)}
            </select>
            <button type="button" className="secondary" data-testid="music-export" onClick={() => void exportWav()} disabled={exporting !== null}>
              {exporting !== null ? `${t("Soundtrack maken…", "Making soundtrack…")} ${Math.round(exporting * 100)} %` : t("Exporteer soundtrack (WAV)", "Export soundtrack (WAV)")}
            </button>
            {exportUrl && <a href={exportUrl.url} download={exportUrl.name} data-testid="music-export-link">Download {exportUrl.name}</a>}
          </div>
        </>
      )}
    </fieldset>
  );
}
