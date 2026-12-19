import { barEvents, chordDegree, degreeToMidi, outroEvents, STEPS_PER_BAR, type NoteEvent } from "./compose";
import { MUSIC_STYLES, musicFromDescription, STYLE_INFO, type MusicSettings, type MusicStyle } from "./settings";
import { t } from "@/i18n/lang";

/**
 * Game soundtrack: how the game music follows the round. Pure and deterministic (fixed rules, no AI):
 * the same settings and the same moments give the same notes on every device.
 *
 * - Count-in (bars before 0): the style's own intro.
 * - Calm start (about 12 s: 4–8 bars by tempo, startBarsFor): drums, bass and chords softer, no melody
 *   yet, then the full groove for the last bars of the start.
 * - Play (bar 8 on): a 32-bar cycle so a long round never repeats one 8-bar loop:
 *   8 bars groove A (the theme), 8 bars groove B (another melody over the same chords), 4 bars break,
 *   4 bars build-up, 8 bars peak. The cycle goes on for as long as the round lasts, and changes each time
 *   round: groove B rotates through three melodies, the break alternates between a held-chord break and a
 *   half-time drum break, the peak alternates between the theme and a fourth melody, and every 8-bar
 *   phrase ends with a drum fill. The whole arrangement only repeats exactly after 6 cycles (192 bars,
 *   5–9 minutes depending on the tempo), longer than the longest round (5 minutes).
 * - Rush (a shared speed-up in the game) and finale (the last seconds of a timed round): the busy groove.
 * - End screen: the closing chord, then (when chosen) a quiet loop of chords and a soft melody until the
 *   player leaves or starts again. Without it the music stops after the closing chord, as before.
 */

export type GamePhase = "start" | "groove_a" | "groove_b" | "break" | "build" | "peak";
/**
 * `cue`: a game moment is coming (a floor change, enemies, more hazards: an event of the game within
 * CUE_SECONDS). The music builds up to it: drums and bass with a rising snare roll, no melody.
 */
export interface GameMoment { rush: boolean; finale: boolean; cue?: boolean }
export const CUE_SECONDS = 2;

const CYCLE: [GamePhase, number][] = [["groove_a", 8], ["groove_b", 8], ["break", 4], ["build", 4], ["peak", 8]];
const CYCLE_BARS = CYCLE.reduce((n, [, b]) => n + b, 0);
export const START_BARS = 8;
/**
 * The calm start lasts about 12 seconds: 8 bars at fast tempi, down to 4 bars for slow styles (8 bars of
 * a ballad would be half of a one-minute round).
 */
export const startBarsFor = (m: Pick<MusicSettings, "bpm">): number => Math.max(4, Math.min(START_BARS, Math.round(12 / barSec(m))));

/** Which part of the round's arc a bar is in (bar ≥ 0). */
export function gamePhase(bar: number, start = START_BARS): { phase: GamePhase; local: number; length: number } {
  if (bar < start) return { phase: "start", local: bar, length: start };
  let b = (bar - start) % CYCLE_BARS;
  for (const [phase, length] of CYCLE) {
    if (b < length) return { phase, local: b, length };
    b -= length;
  }
  return { phase: "groove_a", local: 0, length: 8 };
}

const DRUMS = new Set(["kick", "snare", "ghost", "hat", "openhat", "crash"]);
const soften = (es: NoteEvent[], f: number) => es.map((e) => ({ ...e, vel: Math.max(0.02, Math.min(1, e.vel * f)) }));
/** Melody variants (same chords): 0 = theme, 1–3 = groove B per cycle, 4 = peak on odd cycles. */
const leadOf = (m: MusicSettings, section: "main" | "rush", bar: number, variant: number) => barEvents(m, section, bar, variant).filter((e) => e.voice === "lead");
const withLead = (m: MusicSettings, section: "main" | "rush", bar: number, variant: number) =>
  variant === 0 ? barEvents(m, section, bar) : [...barEvents(m, section, bar).filter((e) => e.voice !== "lead"), ...leadOf(m, section, bar, variant)];
/** Which 32-bar cycle a play bar is in. */
export const cycleOf = (bar: number, start = START_BARS) => (bar < start ? -1 : Math.floor((bar - start) / CYCLE_BARS));

/** The last bar of an 8-bar phrase gets a fill on its last beat (styles with drums). */
function fill(m: MusicSettings, ev: NoteEvent[], cycle: number): NoteEvent[] {
  if (m.style === "ambient") return ev;
  const roll = m.style === "orchestral" ? "ghost" : "snare";
  const steps = cycle % 2 === 0 ? [12, 13, 14, 15] : [10, 12, 14, 15];
  const out = ev.filter((e) => !(e.voice === "hat" && e.step >= 12));
  steps.forEach((s, i) => out.push({ step: s, voice: roll, midi: [], len: 1, vel: 0.35 + 0.12 * i }));
  return out;
}

/** Notes of one bar of game music. */
export function gameBarEvents(m: MusicSettings, bar: number, moment: GameMoment = { rush: false, finale: false }): NoteEvent[] {
  if (bar < 0) return barEvents(m, "intro", bar);
  if (moment.cue && !moment.rush && !moment.finale) return cueBar(m, bar);
  if (moment.rush || moment.finale) {
    const ev = barEvents(m, "rush", bar);
    if (moment.finale && bar % 4 === 0 && !ev.some((e) => e.voice === "crash")) ev.push({ step: 0, voice: "crash", midi: [], len: 1, vel: 0.6 });
    return ev;
  }
  const start = startBarsFor(m);
  const { phase, local, length } = gamePhase(bar, start);
  const cycle = cycleOf(bar, start);
  const phraseEnd = local === length - 1 && length === 8;
  switch (phase) {
    case "start": {
      const ev = barEvents(m, "main", bar);
      if (local >= 4) return local === length - 1 ? fill(m, ev, 0) : ev;
      // Calm start: no melody, everything softer, getting a little louder each bar.
      return soften(ev.filter((e) => e.voice !== "lead" && !(e.voice === "crash" && local > 0)), 0.55 + 0.1 * local);
    }
    case "groove_a": {
      const ev = barEvents(m, "main", bar);
      return phraseEnd ? fill(m, ev, cycle) : ev;
    }
    case "groove_b": {
      // Same drums, bass and chords; one of three other melodies over the same chords.
      const ev = withLead(m, "main", bar, 1 + (cycle % 3));
      return phraseEnd ? fill(m, ev, cycle) : ev;
    }
    case "break": {
      const full = barEvents(m, "main", bar);
      const chord = chordDegree(m, bar);
      if (cycle % 2 === 1 && m.style !== "ambient") {
        // Half-time drum break: kick on 1, snare on 3, the bass and a soft chord; no melody.
        const out: NoteEvent[] = [
          { step: 0, voice: "kick", midi: [], len: 1, vel: 0.8 },
          { step: 8, voice: m.style === "orchestral" ? "ghost" : "snare", midi: [], len: 1, vel: 0.7 },
          { step: 0, voice: "bass", midi: [degreeToMidi(m, chord, 36)], len: 6, vel: 0.55 },
          { step: 8, voice: "bass", midi: [degreeToMidi(m, chord, 36)], len: 6, vel: 0.45 },
          { step: 0, voice: "pad", midi: [0, 2, 4].map((k) => degreeToMidi(m, chord + k, 60)), len: 16, vel: 0.3 },
        ];
        for (let st = 0; st < 16; st += 2) out.push({ step: st, voice: "hat", midi: [], len: 1, vel: st % 4 ? 0.1 : 0.16 });
        return out;
      }
      const out: NoteEvent[] = soften(full.filter((e) => e.voice === "lead"), 0.55);
      out.push({ step: 0, voice: "pad", midi: [0, 2, 4].map((k) => degreeToMidi(m, chord + k, 60)), len: 16, vel: 0.5 });
      out.push({ step: 0, voice: "bass", midi: [degreeToMidi(m, chord, 36)], len: 12, vel: 0.5 });
      if (m.style !== "ambient") for (let st = 0; st < 16; st += 4) out.push({ step: st, voice: "hat", midi: [], len: 1, vel: 0.12 });
      return out;
    }
    case "build": {
      const ev = barEvents(m, "main", bar).filter((e) => DRUMS.has(e.voice) || e.voice === "bass");
      const every = local === length - 1 ? 1 : local >= length / 2 ? 2 : 4;
      const roll = m.style === "orchestral" ? "ghost" : "snare";
      for (let st = 0; st < STEPS_PER_BAR; st += every) ev.push({ step: st, voice: roll, midi: [], len: 1, vel: 0.2 + 0.5 * ((local * STEPS_PER_BAR + st) / (length * STEPS_PER_BAR)) });
      if (local === 0) ev.push({ step: 0, voice: "riser", midi: [], len: length * STEPS_PER_BAR, vel: 0.6 });
      return ev;
    }
    case "peak": {
      // The theme an octave up on even cycles, a fourth melody on odd ones.
      const ev = withLead(m, "rush", bar, cycle % 2 === 0 ? 0 : 4);
      if (local === 0 && !ev.some((e) => e.voice === "crash")) ev.push({ step: 0, voice: "crash", midi: [], len: 1, vel: 0.7 });
      return phraseEnd ? fill(m, ev, cycle) : ev;
    }
  }
}

/** A bar of build-up into a game moment: the groove's drums and bass, a snare roll that gets denser. */
function cueBar(m: MusicSettings, bar: number): NoteEvent[] {
  const ev = barEvents(m, "main", bar).filter((e) => DRUMS.has(e.voice) || e.voice === "bass");
  const roll = m.style === "orchestral" ? "ghost" : "snare";
  if (m.style !== "ambient") for (let st = 0; st < STEPS_PER_BAR; st += st < 8 ? 2 : 1) ev.push({ step: st, voice: roll, midi: [], len: 1, vel: 0.25 + 0.45 * (st / STEPS_PER_BAR) });
  return ev;
}

/**
 * When the game's own moments happen, in seconds of play: events on a timer ("every 20 s", "at 30 s").
 * Moments that depend on play (a score, lives) cannot be known in advance and are left out.
 */
export function gameCueTimes(events: readonly { trigger: Record<string, unknown>; warningSec: number }[], playSec: number): number[] {
  const out: number[] = [];
  for (const e of events) {
    const t = e.trigger as { every?: number; at?: number };
    if (typeof t.every === "number" && t.every > 0) for (let s = t.every; s + e.warningSec < playSec; s += t.every) out.push(s + e.warningSec);
    else if (typeof t.at === "number" && t.at + e.warningSec < playSec) out.push(t.at + e.warningSec);
  }
  return [...new Set(out.map((s) => Math.round(s * 10) / 10))].sort((a, b) => a - b);
}

/** End screen, `k` bars after the closing chord has rung out: chords and a soft melody, no drums. */
export function endScreenEvents(m: MusicSettings, k: number): NoteEvent[] {
  const calm: MusicSettings = { ...m, energy: 0 };
  const chord = chordDegree(calm, k);
  const out: NoteEvent[] = [
    { step: 0, voice: "pad", midi: [0, 2, 4].map((d) => degreeToMidi(calm, chord + d, 60)), len: 16, vel: 0.4 },
    { step: 0, voice: "bass", midi: [degreeToMidi(calm, chord, 36)], len: 14, vel: 0.35 },
  ];
  const lead = barEvents(calm, "main", k).filter((e) => e.voice === "lead");
  return [...out, ...soften(lead, 0.45)];
}

/** Bars of closing chord before the end-screen loop starts. */
export const OUTRO_BARS = 2;

/** Seconds per bar. */
export const barSec = (m: Pick<MusicSettings, "bpm">) => (STEPS_PER_BAR * 15) / m.bpm;

export interface SoundtrackPlan {
  /** Count-in bars (before the round starts). */
  countIn: number;
  /** Bars of play. */
  playBars: number;
  /** Bars of play that are the finale (the last part of a timed round). */
  finaleBars: number;
  endScreenBars: number;
  seconds: number;
  /** Bars of play that build up into a game moment (bar index from the start of play). */
  cueBars: number[];
}

/**
 * The soundtrack of one round as a fixed piece, for listening and export: count-in, calm start, the
 * cycle for the whole round, a finale in the last seconds, the closing chord and some end screen.
 */
export function soundtrackPlan(m: MusicSettings, round: { countdownSec: number; playSec: number; timed: boolean }, endScreenBars = 8, endLoop = true, cues: readonly number[] = []): SoundtrackPlan {
  const bs = barSec(m);
  const countIn = Math.max(1, Math.min(4, Math.round(round.countdownSec / bs) || 1));
  const playBars = Math.max(4, Math.ceil(round.playSec / bs));
  const finaleBars = round.timed ? Math.min(Math.max(0, playBars - startBarsFor(m)), Math.round(finaleSeconds(round.playSec) / bs)) : 0;
  // Without the end-screen loop the file ends when the closing chord has rung out (no silence at the end).
  // The bars that end within CUE_SECONDS before a moment (not in the calm start, not in the finale).
  const cueBars = [...new Set(cues.flatMap((sec) => {
    const last = Math.floor(sec / bs - 1e-9);
    const first = Math.max(0, Math.floor((sec - CUE_SECONDS) / bs));
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, k) => first + k);
  }))].filter((b) => b >= startBarsFor(m) && b < playBars - finaleBars).sort((a, b) => a - b);
  return { countIn, playBars, finaleBars, endScreenBars, cueBars, seconds: (countIn + playBars + OUTRO_BARS + (endLoop ? endScreenBars : 0)) * bs + 1 };
}

/** The finale starts this many seconds before the end of a timed round. */
export const finaleSeconds = (playSec: number) => Math.min(15, Math.max(6, playSec * 0.15));

/** Notes per bar of the whole fixed soundtrack; bar 0 is the first count-in bar. null after the end. */
export function soundtrackBars(m: MusicSettings, plan: SoundtrackPlan, endLoop: boolean): (bar: number) => NoteEvent[] | null {
  const total = plan.countIn + plan.playBars + OUTRO_BARS + (endLoop ? plan.endScreenBars : 0);
  return (bar) => {
    if (bar < 0 || bar >= total) return null;
    if (bar < plan.countIn) return gameBarEvents(m, bar - plan.countIn);
    const play = bar - plan.countIn;
    if (play < plan.playBars) return gameBarEvents(m, play, { rush: false, finale: play >= plan.playBars - plan.finaleBars, cue: plan.cueBars.includes(play) });
    const after = play - plan.playBars;
    if (after === 0) return outroEvents(m);
    if (after < OUTRO_BARS) return [];
    return endScreenEvents(m, after - OUTRO_BARS);
  };
}

// ── Music that fits the game ───────────────────────────────────────────────────────────────────────

/** The music of one round in words, for the maker: what happens when (fixed rules, from the game itself). */
export function soundtrackTimeline(m: MusicSettings, plan: SoundtrackPlan, round: { playSec: number; timed: boolean }, cues: readonly number[]): string[] {
  const bs = barSec(m);
  const s = (bars: number) => Math.round(bars * bs);
  const lines = [
    t(`Aftellen: ${plan.countIn} ${plan.countIn === 1 ? "maat" : "maten"} intro.`, `Countdown: ${plan.countIn} ${plan.countIn === 1 ? "bar" : "bars"} of intro.`),
    t(`Begin: ${Math.min(startBarsFor(m), plan.playBars)} maten rustig (± ${s(Math.min(startBarsFor(m), plan.playBars))} s), daarna de volle groove.`, `Start: ${Math.min(startBarsFor(m), plan.playBars)} calm bars (± ${s(Math.min(startBarsFor(m), plan.playBars))} s), then the full groove.`),
    t(`Tijdens het spel: steeds 32 maten (± ${s(32)} s) met twee melodieën, een break, een opbouw en een hoogtepunt, zolang de ronde duurt (${round.playSec} s).`, `During play: 32 bars at a time (± ${s(32)} s) with two melodies, a break, a build-up and a peak, for as long as the round lasts (${round.playSec} s).`),
  ];
  const at = `${cues.slice(0, 6).map((c) => `${Math.round(c)} s`).join(", ")}${cues.length > 6 ? " …" : ""}`;
  if (cues.length) lines.push(t(`Spelmomenten: ${CUE_SECONDS} s vóór ${cues.length === 1 ? "het moment" : `elk van de ${cues.length} momenten`} op ${at} bouwt de muziek op (roffel, geen melodie).`, `Game moments: ${CUE_SECONDS} s before ${cues.length === 1 ? "the moment" : `each of the ${cues.length} moments`} at ${at} the music builds up (drum roll, no melody).`));
  else lines.push(t("Spelmomenten op een vaste tijd heeft deze game niet; de muziek volgt alleen de ronde.", "This game has no game moments at a fixed time; the music only follows the round."));
  lines.push(round.timed ? t(`Finale: de laatste ${Math.round(finaleSeconds(round.playSec))} s drukker en voller.`, `Finale: the last ${Math.round(finaleSeconds(round.playSec))} s busier and fuller.`) : t("Geen timer-finale: de ronde eindigt als er één over is.", "No timer finale: the round ends when one is left."));
  lines.push(t("Snelheidsboost voor iedereen: drukkere drums zolang die duurt. Een pakje of munt: een kort tingeltje.", "Speed boost for everyone: busier drums while it lasts. A pickup or coin: a short chime."));
  lines.push(m.end === "loop" ? t("Einde: slotakkoord, daarna zacht doorspelen op het eindscherm.", "End: closing chord, then soft playing on the end screen.") : t("Einde: slotakkoord, daarna stilte.", "End: closing chord, then silence."));
  return lines;
}

/** Fixed rules: the arena theme and a few words in the game's title and description pick a style. */
const THEME_STYLE: Record<string, MusicStyle> = { neon: "synthwave", lava: "rock", ice: "ambient", forest: "orchestral", candy: "chiptune" };
const WORD_STYLE: [MusicStyle, RegExp][] = [
  ["orchestral", /\b(?:ridder\w*|draak|draken|kasteel\w*|avontuur\w*|schat\w*|quest|episch\w*|epic|koning\w*|zwaard\w*)\b/iu],
  ["chiptune", /\b(?:retro|pixel\w*|arcade|8-?bit|munt\w*|coins?|robot\w*)\b/iu],
  ["synthwave", /\b(?:neon|race\w*|racen|auto\w*|snelweg|cyber\w*|jaren[- ]?80)\b/iu],
  ["dnb", /\b(?:turbo|supersnel|hyper\w*|ontsnap\w*)\b/iu],
  ["metal", /\b(?:monster\w*|baas|boss|gevecht\w*|battle|strijd|zombie\w*|vuur|lava)\b/iu],
  ["ambient", /\b(?:ruimte|space|planeet\w*|sterren\w*|oceaan|onderwater|ijs|sneeuw\w*|winter)\b/iu],
  ["techno", /\b(?:laser\w*|fabriek\w*|machine\w*)\b/iu],
  ["hiphop", /\b(?:stad|straat\w*|skate\w*|graffiti)\b/iu],
  ["funk", /\b(?:feest\w*|party|disco)\b/iu],
];

export interface GameMusicFacts { title: string; description: string; theme: string; goal: string }

/** A short text that describes the game for the music plan (only the maker's own game text). */
export function gameMusicText(g: GameMusicFacts): string {
  const themeWord: Record<string, string> = { neon: "neon nacht", lava: "lava en vuur", ice: "ijs en kou", forest: "bos avontuur", candy: "snoep en vrolijk" };
  return `Muziek voor de game ${g.title}. ${g.description} Sfeer: ${themeWord[g.theme] ?? g.theme}. ${g.goal}`.replace(/\s+/g, " ").trim().slice(0, 200);
}

/** Game music from fixed rules (instant, also without AI). */
export function gameMusicFromRules(g: GameMusicFacts, variation = 0): { music: MusicSettings; reason: string } {
  const text = `${g.title} ${g.description}`;
  const byWord = WORD_STYLE.find(([, re]) => re.test(text));
  const style: MusicStyle = byWord?.[0] ?? THEME_STYLE[g.theme] ?? "dance";
  const reason = byWord ? t(`woord in je game: “${byWord[1].exec(text)?.[0]}”`, `word in your game: “${byWord[1].exec(text)?.[0]}”`) : t(`thema van de arena: ${g.theme}`, `arena theme: ${g.theme}`);
  return { music: musicFromDescription(style, `${text} ${g.goal}`, variation), reason };
}

export const isMusicStyle = (s: string): s is MusicStyle => (MUSIC_STYLES as readonly string[]).includes(s);
export const styleLabel = (s: MusicStyle) => STYLE_INFO[s].label;
