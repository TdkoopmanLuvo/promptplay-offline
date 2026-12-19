"use client";

import { planSource } from "./plan-source";
import { ListenOnService } from "./ListenOnService";
import { MUSIC_PRESET_AI_BUDGET_MS } from "./quick-start-music";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { musicPlayer } from "@/music/player";
import { explainKeywords, songForRequest, type ChoiceKey, type ChoiceOrigin, type ExplainedPlan, type Origins } from "@/music/plan";
import { applyEdit, COMMON_EDITS, parseEdit, type EditOp, type Notice, type Question } from "@/music/request";
import { clipFromRequest, wantsVideo, type Clip } from "@/music/clip";
import { MusicClip, songMedia } from "./MusicClip";
import { renderSongWav } from "@/music/render";
import { deleteSong, loadSongs, saveSong, type SavedSong } from "@/music/library";
import { LEAD_LABEL, LEAD_SOUNDS, musicFromDescription, MUSIC_STYLES, STYLE_INFO, type LeadSound, type MusicStyle } from "@/music/settings";
import {
  arrangement, barSeconds, decodeSong, editPart, parseSong, encodeSong, FORM_LABEL, LENGTH_LABEL, mmss, SECTION_KINDS, SECTION_LABEL,
  FEEL_LABEL, LEVEL_LABEL, MIX_GROUPS, MIX_LABEL, mixOf, partMix, PART_FEELS, SONG_FORMS, SONG_LENGTHS, songBarEvents, songLabel, songParts, songSeconds, withTempo,
  type MixGroup, type PartEdit, type PartFeel, type Song, type SongLength,
} from "@/music/song";
import { MusicControls, useMusicStatus } from "./MusicControls";
import { exampleFromHash } from "./start-examples";
import { AiRecording } from "./AiRecording";

/**
 * "Muziek maken": a music corner for beginning artists and dance-video makers. Describe an idea, pick a
 * style and tempo, listen at once, change parts, save it and download a file for a video. The browser
 * makes all sound; the local AI only picks a bounded plan, and the page shows who chose what.
 */

const EXAMPLES = [
  "Een dansbare hook voor een TikTok-dans",
  "Achtergrondmuziek voor een korte video",
  "Een rustige intro voor mijn eerste nummer",
  "Spannende metal met een grote drop",
  "Vrolijke dance van 30 seconden met veel bas en een neon video",
];
const ENERGY_LABEL = ["Rustig", "Normaal", "Wild"] as const;
const ORIGIN_LABEL: Record<ChoiceOrigin, string> = { ai: "AI", words: "Jouw woorden", rule: "Vaste regel", you: "Jij" };
const CHOICE_LABEL: Record<ChoiceKey, string> = { style: "Stijl", tempo: "Tempo", energy: "Energie", mood: "Sfeer", form: "Opbouw", length: "Lengte", instruments: "Instrumenten", parts: "Delen apart", sound: "Klank van de melodie" };
const ALL_YOU: Origins = { style: "you", tempo: "you", energy: "you", mood: "you", form: "you", length: "you", instruments: "you", parts: "you", sound: "you" };
/** Which choice an edit changes (for "Wie koos wat?"). */
const OP_CHOICE: Record<EditOp["op"], ChoiceKey[]> = {
  energy: ["energy", "tempo"], tempo: ["tempo"], bpm: ["tempo"], mood: ["mood"], level: ["instruments"], style: ["style"], duration: ["length"],
  length: ["length"], feel: ["parts"], partLength: ["parts", "length"], partLevel: ["parts"], lead: ["sound"], melody: [], form: ["form"], theme: [], visual: [],
};

const clock = () => performance.now();
const withoutParts = (s: Song): Song => { const next = { ...s }; delete next.parts; return next; };
const fileSafe = (s: string) => s.normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 30);

function choiceValue(song: Song, key: ChoiceKey): string {
  switch (key) {
    case "style": return STYLE_INFO[song.music.style].label;
    case "tempo": return `${song.music.bpm} BPM`;
    case "energy": return ENERGY_LABEL[song.music.energy] ?? "";
    case "mood": return song.music.color === "dark" ? "Donker" : "Vrolijk";
    case "form": return song.parts ? "Eigen opbouw" : FORM_LABEL[song.form];
    case "length": return song.parts ? mmss(songSeconds(song)) : LENGTH_LABEL[song.length ?? "full"];
    case "instruments": {
      const m = mixOf(song);
      const changed = MIX_GROUPS.filter((g) => m[g] !== 2).map((g) => `${MIX_LABEL[g]} ${LEVEL_LABEL[m[g]]}`);
      return changed.length ? changed.join(", ") : "Normale balans";
    }
    case "parts": {
      // What one part does differently from the rest: its feel and its own instrument levels.
      const m = mixOf(song);
      const own = arrangement(song).flatMap((s) => {
        const bits = [
          ...(s.feel ? [FEEL_LABEL[s.feel]] : []),
          ...(s.mix ? MIX_GROUPS.filter((g) => s.mix![g] !== m[g]).map((g) => `${MIX_LABEL[g].toLowerCase()} ${LEVEL_LABEL[s.mix![g]]}`) : []),
        ];
        return bits.length ? [`${SECTION_LABEL[s.kind]}: ${bits.join(", ")}`] : [];
      });
      return own.length ? [...new Set(own)].join(" · ") : "Alle delen volgen de opbouw";
    }
    case "sound": return song.music.lead ? LEAD_LABEL[song.music.lead] : `Klank van ${STYLE_INFO[song.music.style].label}`;
  }
}

/** What makers may do with their beats (chosen by PromptPlay on 27 Nov 2026; see docs/music-maker-rights.md). */
function Rights() {
  return (
    <details className="mm-rights" data-testid="rights">
      <summary><b>Jouw beat, jouw gebruik.</b> Gratis in je eigen video’s en nummers, ook als je er geld mee verdient.</summary>
      <ul>
        <li>Gebruik je beat in video’s, nummers, livestreams en andere eigen projecten, ook commercieel. Naamsvermelding hoeft niet; “Beat gemaakt met PromptPlay” mag wel.</li>
        <li>Je mag het bestand en de link delen, en de beat inkorten, bewerken en mixen met je eigen zang, rap of opnames.</li>
        <li>Wat je zelf toevoegt (je stem, je opnames, je video) blijft van jou.</li>
        <li>De beat is niet exclusief: dezelfde instellingen geven voor iedereen hetzelfde nummer, en anderen kunnen een gelijke of vergelijkbare beat maken en gebruiken.</li>
        <li>Niet toegestaan: de beat los of nauwelijks bewerkt registreren bij claimsystemen zoals Content ID, claims indienen tegen anderen die hem gebruiken, of de beat los doorverkopen als beat- of samplepakket.</li>
        <li>Deze versie is een test. Nieuwe voorwaarden gelden alleen voor beats die je daarna maakt.</li>
      </ul>
    </details>
  );
}

/** The server lets the AI take up to 30 s for an edit; the page waits a little longer than that. */
const EDIT_AI_BUDGET_MS = 35_000;
/** Why the AI did not read an edit (the server's `note`), in words for the maker. */
const EDIT_AI_REASON: Record<string, string> = {
  ai_busy: "De AI is nu bezig met een ander verzoek (bijvoorbeeld een game).",
  ai_limit: "Je hebt de AI de afgelopen 10 minuten al vaak gebruikt.",
  ai_off: "De AI staat nu uit.",
  ai_failed: "De AI gaf geen bruikbaar antwoord.",
  safety_unavailable: "De veiligheidscontrole kon nu niet draaien, dus de AI las je zin niet.",
  unclear: "De AI begreep niet wat je wilt veranderen.",
};

export function MusicMaker() {
  const [description, setDescription] = useState("");
  const [seedText, setSeedText] = useState("");
  const [variation, setVariation] = useState(0);
  const [song, setSong] = useState<Song | null>(null);
  const [origins, setOrigins] = useState<Origins | null>(null);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<SavedSong[]>([]);
  const [name, setName] = useState("");
  const [savedNote, setSavedNote] = useState("");
  const [shareLink, setShareLink] = useState("");
  const [wav, setWav] = useState<{ url: string; name: string; file: File } | null>(null);
  const [rendering, setRendering] = useState(false);
  const [selected, setSelected] = useState(0);
  const [beat, setBeat] = useState<number | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [clip, setClip] = useState<Clip | null>(null);
  const [showVideo, setShowVideo] = useState(false);
  const [editText, setEditText] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [editResult, setEditResult] = useState<{ changes: string[]; notes: string[] } | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [history, setHistory] = useState<Song[]>([]);
  const editRequest = useRef<AbortController | null>(null);
  const run = useRef(0);
  const request = useRef<AbortController | null>(null);
  const status = useMusicStatus();
  const playing = status.playing && !!status.key?.startsWith("song:");
  const code = song ? encodeSong(song) : "";

  useEffect(() => {
    setSaved(loadSongs());
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const fromLink = decodeSong(hash.get("s"));
    if (fromLink) { setSong(fromLink); setSource("Gedeeld nummer"); }
    // A ready-made idea from the home page: fill it in and make it now; the AI gets at most 6 s.
    const idea = (hash.get("idee") ?? "").trim().slice(0, 200);
    if (!fromLink && idea) { setDescription(idea); void makeWithAi(idea, MUSIC_PRESET_AI_BUDGET_MS); }
    // An example from the start guide (#voorbeeld=id): only filled in; the maker presses the button.
    const ex = !fromLink && !idea ? exampleFromHash(window.location.hash, ["song"]) : null;
    if (ex) { setDescription(ex.prompt); window.history.replaceState(window.history.state, "", window.location.pathname); }
    return () => { if (musicPlayer().status().key?.startsWith("song:")) musicPlayer().stop(); };
  }, []);

  // Beat counter (dancers count in eights). Updated only when the beat changes.
  useEffect(() => {
    if (!playing || !song) { setBeat(null); return; }
    const beatSec = 60 / song.music.bpm;
    let raf = 0;
    let last = -999;
    const tick = () => {
      const e = musicPlayer().status().elapsedSec;
      const b = e === null ? null : Math.floor(e / beatSec);
      if (b !== last) { last = b ?? -999; setBeat(b); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, song?.music.bpm]); // eslint-disable-line react-hooks/exhaustive-deps

  // A changed song invalidates an earlier file and link.
  useEffect(() => { setShareLink(""); setSavedNote(""); setWav((w) => { if (w) URL.revokeObjectURL(w.url); return null; }); }, [code]);

  const sections = useMemo(() => (song ? arrangement(song) : []), [code]); // eslint-disable-line react-hooks/exhaustive-deps
  const media = useMemo(() => (song ? songMedia(song) : null), [code]); // eslint-disable-line react-hooks/exhaustive-deps
  const currentBar = beat === null ? null : Math.floor(beat / 4);
  const sel = Math.min(selected, Math.max(0, sections.length - 1));

  function play(fromBar = 0, s = song) {
    if (!s) return;
    const player = musicPlayer();
    player.unlock();
    if (!player.enabled) player.setEnabled(true);
    run.current += 1;
    const barMs = barSeconds(s.music) * 1000;
    player.play(s.music, { key: `song:${encodeSong(s)}:${run.current}`, clock, startAt: clock() + 150 - fromBar * barMs, bars: (b) => songBarEvents(s, b) });
  }
  const stop = () => musicPlayer().stop();

  /** Replace the song; keep playing from the same part when it was playing. */
  function update(next: Song, opts: { restart?: boolean; fromBar?: number } = {}) {
    const st = musicPlayer().status();
    const wasPlaying = st.playing && !!st.key?.startsWith("song:");
    setSong(next);
    if (opts.restart || wasPlaying) {
      const bar = opts.fromBar ?? (wasPlaying && song ? arrangement(next)[Math.min(sel, arrangement(next).length - 1)]?.startBar ?? 0 : 0);
      play(opts.restart ? 0 : bar, next);
    }
  }
  function mark(...keys: ChoiceKey[]) {
    setOrigins((o) => ({ ...(o ?? ALL_YOU), ...Object.fromEntries(keys.map((k) => [k, "you"])) }));
  }

  /** A new song from a request: also the video plan, and what the request asked for that we cannot make. */
  function start(next: Song, text: string, found: Notice[]) {
    setNotices(found);
    setHistory([]); setEditResult(null); setQuestion(null);
    setClip((c) => ({ ...clipFromRequest(text, next), title: c?.title ?? "" }));
    if (wantsVideo(text)) setShowVideo(true);
    update(next, { restart: true });
  }
  function apply(x: ExplainedPlan, text: string, how: string) {
    setSeedText(text);
    setOrigins(x.origins);
    setSource(how);
    setSelected(0);
    const r = songForRequest(x, text, variation);
    start(r.song, text, r.notices);
  }

  /** Ask the local AI for a plan. With a budget (ready-made ideas) fixed rules decide if the AI is not ready in time. */
  async function makeWithAi(override?: string, budgetMs?: number) {
    const text = (override ?? description).trim();
    if (!text) return;
    musicPlayer().unlock(); // this tap lets the music start when the plan arrives (iPhone)
    request.current?.abort();
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy(true); setError("");
    const timer = budgetMs ? setTimeout(() => {
      if (request.current !== ctrl) return;
      ctrl.abort(); request.current = null; setBusy(false);
      apply(explainKeywords(text), text, `De AI was niet binnen ${Math.round(budgetMs / 1000)} s klaar: vaste regels kozen het plan`);
    }, budgetMs) : null;
    try {
      const res = await fetch("/api/music-plan", { method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ description: text, variation }) });
      const data = await res.json().catch(() => null) as { ok?: boolean; source?: string; song?: Song; origins?: Origins; note?: string; message?: string; notices?: Notice[] } | null;
      if (ctrl.signal.aborted) return;
      const fromServer = data?.ok ? parseSong(data.song) : null;
      if (data?.ok && fromServer && data.origins) {
        setSeedText(text); setOrigins(data.origins); setSelected(0);
        setSource(planSource(data.source, data.note));
        start(fromServer, text, Array.isArray(data.notices) ? data.notices.filter((n) => typeof n?.message === "string").slice(0, 6) : []);
      } else if (data && data.ok === false) {
        setError(data.message ?? "Dit lukte niet.");
      } else {
        apply(explainKeywords(text), text, "Geen verbinding met de AI: vaste regels kozen het plan");
      }
    } catch {
      if (!ctrl.signal.aborted) apply(explainKeywords(text), text, "Geen verbinding met de AI: vaste regels kozen het plan");
    } finally {
      if (timer) clearTimeout(timer);
      if (request.current === ctrl) { request.current = null; setBusy(false); }
    }
  }
  /** Don't wait for the AI: the same words, decided by fixed rules, at once. */
  function makeNow() {
    const text = description.trim();
    request.current?.abort();
    request.current = null;
    setBusy(false);
    musicPlayer().unlock();
    apply(explainKeywords(text), text, "Direct gemaakt met vaste regels (zonder AI)");
  }
  function startWithStyle(style: MusicStyle) {
    const text = description.trim();
    const x = explainKeywords(text || style);
    musicPlayer().unlock();
    apply({ ...x, plan: { ...x.plan, style }, bpm: null, origins: { ...x.origins, style: "you", tempo: x.origins.tempo === "words" ? "words" : "rule" } }, text || style, "Stijl zelf gekozen");
  }

  // ── Targeted changes in words ("maak het rustiger", "meer bas", "verander alleen het einde") ──────
  function applyOps(ops: EditOp[], found: Notice[], how: string) {
    if (!song) return;
    const r = applyEdit(song, ops, clip ? { theme: clip.theme, visual: clip.visual } : undefined);
    setQuestion(null);
    setEditResult({ changes: r.changes, notes: [...found.map((n) => n.message), ...r.notes, ...(r.changes.length ? [how] : [])] });
    if (clip && (r.theme !== clip.theme || r.visual !== clip.visual)) setClip({ ...clip, theme: r.theme ?? clip.theme, visual: r.visual ?? clip.visual });
    if (encodeSong(r.song) !== encodeSong(song)) {
      setHistory((h) => [...h.slice(-19), song]);
      update(r.song);
      mark(...ops.flatMap((o) => OP_CHOICE[o.op] ?? []));
      if (ops.some((o) => o.op === "feel" || o.op === "partLength")) setSelected(0);
    }
  }
  async function editWithWords(text = editText) {
    const t = text.trim();
    if (!t || !song) return;
    setError("");
    const parsed = parseEdit(t);
    if (parsed.ops.length) { applyOps(parsed.ops, parsed.notices, "Gelezen met vaste regels."); return; }
    if (parsed.question) { setEditResult(parsed.notices.length ? { changes: [], notes: parsed.notices.map((n) => n.message) } : null); setQuestion(parsed.question); return; }
    if (parsed.notices.length) { setQuestion(null); setEditResult({ changes: [], notes: parsed.notices.map((n) => n.message) }); return; }
    // The rules found nothing: let the local AI pick one change from the fixed list.
    editRequest.current?.abort();
    const ctrl = new AbortController();
    editRequest.current = ctrl;
    setEditBusy(true); setEditResult(null); setQuestion(null);
    // When the AI did not help, say why, and offer the common edits (never a silent "nothing happened").
    const choose = (why: string) => setQuestion({ text: `${why} Kies een aanpassing, of zeg het anders:`, options: COMMON_EDITS.map(([label, instruction]) => ({ label, instruction })) });
    const timer = setTimeout(() => ctrl.abort(), EDIT_AI_BUDGET_MS);
    try {
      const res = await fetch("/api/music-edit", { method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ instruction: t }) });
      const data = await res.json().catch(() => null) as { ok?: boolean; source?: string; ops?: EditOp[]; message?: string; question?: Question | null; notices?: Notice[]; note?: string } | null;
      if (editRequest.current !== ctrl) return;
      const found = Array.isArray(data?.notices) ? data.notices.filter((n) => typeof n?.message === "string") : [];
      if (data?.ok === false) { setError(data.message ?? "Dit lukte niet."); return; }
      if (data?.ok && Array.isArray(data.ops) && data.ops.length) applyOps(data.ops, found, data.source === "ai" ? "De lokale AI las je wijziging (uit een vaste lijst)." : "Gelezen met vaste regels.");
      else if (data?.ok && data.question) { setEditResult(found.length ? { changes: [], notes: found.map((n) => n.message) } : null); setQuestion(data.question); }
      else choose(EDIT_AI_REASON[data?.note ?? ""] ?? (res.ok ? "De AI begreep niet wat je wilt veranderen." : "De AI kon je zin nu niet lezen."));
    } catch {
      if (editRequest.current === ctrl) choose(`De AI gaf binnen ${EDIT_AI_BUDGET_MS / 1000} s geen antwoord.`);
    } finally {
      clearTimeout(timer);
      if (editRequest.current === ctrl) { editRequest.current = null; setEditBusy(false); }
    }
  }
  function undo() {
    const prev = history.at(-1);
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setEditResult({ changes: ["Vorige versie terug"], notes: [] });
    setQuestion(null);
    update(prev);
  }
  /** One part only: its feel or one of its instrument levels; every other part stays as it is. */
  function setPartFeel(i: number, feel: PartFeel | null) {
    if (!song) return;
    const parts = songParts(song);
    if (!parts[i]) return;
    if (feel) parts[i]!.feel = feel; else delete parts[i]!.feel;
    const next = parseSong({ ...song, parts });
    if (next) { setHistory((h) => [...h.slice(-19), song]); update(next, { fromBar: arrangement(next)[i]?.startBar }); mark("parts"); }
  }
  function setPartLevel(i: number, group: MixGroup, level: number) {
    if (!song) return;
    const parts = songParts(song);
    const p = parts[i];
    if (!p) return;
    const mix = { ...partMix(song, p), [group]: Math.max(0, Math.min(4, level)) };
    if (MIX_GROUPS.every((g) => mix[g] === 0)) return;
    p.mix = mix;
    const next = parseSong({ ...song, parts });
    if (next) { setHistory((h) => [...h.slice(-19), song]); update(next, { fromBar: arrangement(next)[i]?.startBar }); mark("parts"); }
  }
  function setLead(lead: LeadSound | null) {
    if (!song) return;
    const music = { ...song.music };
    if (lead) music.lead = lead; else delete music.lead;
    const next = parseSong({ ...song, music });
    if (next) { update(next); mark("sound"); }
  }
  function setLevel(group: MixGroup, level: number) {
    if (!song) return;
    const mix = { ...mixOf(song), [group]: Math.max(0, Math.min(4, level)) };
    if (MIX_GROUPS.every((g) => mix[g] === 0)) return;
    const next = parseSong({ ...song, mix });
    if (next) { update(next); mark("instruments"); }
  }

  // Manual changes. Melody stays the same, except for another style or "Andere melodie".
  function setStyle(style: MusicStyle) {
    if (!song) return;
    const fresh = musicFromDescription(style, seedText || style, variation);
    const [lo, hi] = STYLE_INFO[style].range;
    const bpm = song.music.bpm >= lo && song.music.bpm <= hi ? song.music.bpm : fresh.bpm;
    update({ ...song, music: { ...song.music, style, seed: fresh.seed, root: fresh.root, bpm } });
    mark("style");
  }
  function setTempo(bpm: number) { if (song) { update(withTempo(song, bpm)); mark("tempo"); } }
  function setEnergy(energy: 0 | 1 | 2) {
    if (!song) return;
    const [min, mid, max] = STYLE_INFO[song.music.style].bpm;
    const next = withTempo(song, [min + 2, mid, max - 2][energy]!);
    update({ ...next, music: { ...next.music, energy } });
    mark("energy", "tempo");
  }
  function setMood(color: "bright" | "dark") { if (song) { update({ ...song, music: { ...song.music, color } }); mark("mood"); } }
  function setForm(form: Song["form"]) { if (song) { update(withoutParts({ ...song, form })); setSelected(0); mark("form"); } }
  function setLength(length: SongLength) {
    if (!song) return;
    const next = withoutParts({ ...song });
    delete next.length;
    update(length === "full" ? next : { ...next, length });
    setSelected(0);
    mark("length");
  }
  function otherMelody() {
    if (!song) return;
    const v = variation + 1;
    setVariation(v);
    const fresh = musicFromDescription(song.music.style, seedText || song.music.style, v);
    update({ ...song, music: { ...song.music, seed: fresh.seed, root: fresh.root } });
  }
  function edit(e: PartEdit) {
    if (!song) return;
    const next = editPart(song, sel, e);
    if (!next) { setError("Dat past niet: een nummer heeft maximaal 24 delen en duurt hoogstens 4 minuten."); return; }
    setError("");
    if (e === "remove") setSelected(Math.max(0, sel - 1));
    if (e === "duplicate") setSelected(sel + 1);
    update(next);
    mark("form");
  }
  function pickPart(i: number) {
    setSelected(i);
    play(sections[i]!.startBar);
  }

  async function makeFile() {
    if (!song) return;
    setRendering(true); setError("");
    try {
      // Short clips at CD quality; long songs a little lower, so phones finish in time.
      const blob = await renderSongWav(song, songSeconds(song) <= 40 ? 44_100 : 32_000);
      const fname = `${fileSafe(name) || "promptplay"}-${song.music.style}-${song.music.bpm}bpm-${Math.round(songSeconds(song))}s.wav`;
      const file = new File([blob], fname, { type: "audio/wav" });
      setWav((w) => { if (w) URL.revokeObjectURL(w.url); return { url: URL.createObjectURL(blob), name: fname, file }; });
    } catch {
      setError("Je browser kon het nummer niet als bestand maken. Afspelen en bewaren werken wel.");
    } finally {
      setRendering(false);
    }
  }
  const canShareFile = !!wav && typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [wav.file] });
  async function shareFile() {
    if (!wav) return;
    try { await navigator.share({ files: [wav.file], title: wav.name }); } catch { /* cancelled */ }
  }

  const range = song ? STYLE_INFO[song.music.style].range : [0, 0];
  const count = beat === null || beat < 0 ? null : (beat % 8) + 1;

  return (
    <main className="page music-maker">
      <header className="mm-top">
        <p className="eyebrow"><Link href="/" prefetch={false}>PromptPlay games</Link> · <strong>Muziek maken</strong> · <Link href="/start" prefetch={false}>Startgids</Link></p>
        <h1>Muziek maken</h1>
        <p className="mm-lede">Van idee naar een eigen beat en muziekvideo. Beschrijf wat je wilt horen, luister meteen, pas het aan met woorden en deel het als MP4 of WAV.</p>
        <ul className="mm-badges" aria-label="Over deze versie">
          <li>Instrumentaal, zonder zang</li>
          <li>Gemaakt in je browser</li>
          <li>Geen samples van bestaande muziek</li>
        </ul>
        <p className="mm-note"><Link href="/music/dj" prefetch={false}>Nieuw: AI-DJ</Link>: laat PromptPlay-nummers in één mix in elkaar overlopen.</p>
        <p className="mm-note"><Link href="/music/flip" prefetch={false} data-testid="to-flip">Nieuw: Flip je riff</Link>: jouw eigen riff in een nieuw ritme, in jouw toonsoort en op de maat.</p>
      </header>

      <section className="mm-card" aria-labelledby="mm-step1">
        <h2 id="mm-step1"><span className="mm-step">1</span> Je idee</h2>
        <form onSubmit={(e) => { e.preventDefault(); void makeWithAi(); }}>
          <textarea rows={2} maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="bijv. een dansbare hook voor een TikTok-dans, 120 BPM" aria-label="Beschrijf je idee" />
          <div className="mm-chips">
            {EXAMPLES.map((x) => <button key={x} type="button" className="mm-chip" onClick={() => setDescription(x)}>{x}</button>)}
          </div>
          <div className="mm-actions">
            <button type="submit" className="mm-primary" disabled={busy || !description.trim()}>{busy ? "AI kiest een plan…" : "Maak een nummer"}</button>
            {busy && <button type="button" className="mm-ghost" onClick={makeNow}>Niet wachten</button>}
          </div>
          <p className="mm-note">{busy ? "Meestal binnen 10 seconden. Met ‘Niet wachten’ kiezen vaste regels meteen." : "Noem gerust genre, sfeer, tempo, lengte, de opbouw (“rustig begin, groot refrein”), instrumenten (“veel bas”, “met klokjes”) en of je een video wilt. De lokale AI kiest stijl, tempo, sfeer en opbouw uit een vaste lijst; vaste regels lezen de rest en schrijven de noten; synthesizers in je browser maken het geluid. Je tekst wordt niet bewaard."}</p>
        </form>
        <div className="mm-chips" role="group" aria-label="Of begin direct met een stijl">
          <span className="mm-note">Of begin direct:</span>
          {MUSIC_STYLES.map((s) => <button key={s} type="button" className={`mm-chip style-${s}`} onClick={() => startWithStyle(s)}>{STYLE_INFO[s].label}</button>)}
        </div>
        {error && <p role="alert" className="mm-error">{error}</p>}
      </section>

      {song && (
        <>
          <section className="mm-card mm-player" data-testid="song" aria-labelledby="mm-step2">
            <h2 id="mm-step2"><span className="mm-step">2</span> Luister</h2>
            <div className="mm-now">
              {playing
                ? <button type="button" className="mm-play" onClick={stop} aria-label="Stop">■</button>
                : <button type="button" className="mm-play" onClick={() => play(sections[sel]?.startBar ?? 0)} aria-label="Afspelen">▶</button>}
              <div>
                <p className="mm-title">{STYLE_INFO[song.music.style].label} · {song.music.bpm} BPM</p>
                <p className="mm-note" data-testid="song-summary">{songLabel(song)} · {source}</p>
                <p className="mm-note" data-testid="song-time">{beat !== null ? `${mmss(Math.max(0, (beat * 60) / song.music.bpm))} / ${mmss(songSeconds(song))}` : `Lengte ${mmss(songSeconds(song))}`}</p>
              </div>
            </div>
            <div className="mm-count" aria-label={count ? `Tel ${count} van 8` : "Tellen in achten"} data-testid="beat-count">
              {Array.from({ length: 8 }, (_, i) => <span key={i} className={count === i + 1 ? "on" : ""}>{i + 1}</span>)}
            </div>
            <div className="song-timeline" role="group" aria-label="Delen van het nummer">
              {sections.map((s, i) => {
                const active = currentBar !== null && currentBar >= s.startBar && currentBar < s.startBar + s.bars;
                return (
                  <button key={i} type="button" className={`song-part ${s.kind}${active ? " active" : ""}${i === sel ? " selected" : ""}`} style={{ flexGrow: s.bars }}
                    onClick={() => pickPart(i)} aria-pressed={i === sel} aria-current={active ? "true" : undefined} title={`${SECTION_LABEL[s.kind]}, ${s.bars} maten`}>
                    {SECTION_LABEL[s.kind]}
                  </button>
                );
              })}
            </div>
            <p className="mm-note">Tik op een deel om het te horen en aan te passen.</p>
            {notices.length > 0 && (
              <ul className="mm-notices" data-testid="notices" aria-label="Wat niet kan">
                {notices.map((n, i) => <li key={i} className={n.kind}>{n.kind === "unsupported" ? "Niet mogelijk: " : "Benadering: "}{n.message}</li>)}
              </ul>
            )}
            <MusicControls music={song.music} />
          </section>

          <section className="mm-card" aria-labelledby="mm-step3" data-testid="edit-words">
            <h2 id="mm-step3"><span className="mm-step">3</span> Pas aan met woorden</h2>
            <form onSubmit={(e) => { e.preventDefault(); void editWithWords(); }}>
              <div className="mm-actions">
                <input type="text" maxLength={200} value={editText} onChange={(e) => setEditText(e.target.value)} placeholder="bijv. meer bas in het refrein, rustiger einde, met klokjes" aria-label="Wat wil je veranderen?" />
                <button type="submit" className="mm-primary" disabled={editBusy || !editText.trim()}>{editBusy ? "AI leest…" : "Pas aan"}</button>
                {editBusy && <button type="button" className="mm-ghost" onClick={() => { editRequest.current?.abort(); editRequest.current = null; setEditBusy(false); }}>Stop</button>}
              </div>
            </form>
            <div className="mm-chips" role="group" aria-label="Snelle aanpassingen">
              {COMMON_EDITS.map(([label, instruction]) => <button key={label} type="button" className="mm-chip" onClick={() => { setEditText(instruction); void editWithWords(instruction); }}>{label}</button>)}
            </div>
            {question && (
              <div className="mm-question" role="group" aria-label={question.text} data-testid="edit-question">
                <p className="mm-title">{question.text}</p>
                <div className="mm-chips">
                  {question.options.map((o) => <button key={o.label} type="button" className="mm-chip" onClick={() => { setEditText(o.instruction); void editWithWords(o.instruction); }}>{o.label}</button>)}
                </div>
              </div>
            )}
            {editResult && (
              <div role="status" data-testid="edit-result">
                {editResult.changes.length > 0
                  ? <ul className="mm-changes">{editResult.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
                  : <p className="mm-note">Er is niets veranderd.</p>}
                {editResult.notes.map((n, i) => <p key={i} className="mm-note">{n}</p>)}
                {editResult.changes.length > 0 && <p className="mm-note">De rest van het nummer bleef hetzelfde.</p>}
              </div>
            )}
            {history.length > 0 && <button type="button" className="mm-ghost" onClick={undo} data-testid="undo">Ongedaan maken</button>}
            <p className="mm-note">Je kunt veranderen: energie, tempo, sfeer, stijl, lengte, de klank van de melodie (klokjes, fluit, toetsen, pluk) en bas, drums, akkoorden en melodie — voor het hele nummer of per deel (“meer bas in het refrein”, “zonder drums in het begin”). Per deel kan ook rustiger, groter, uitsterven, langer of korter. Zang, echte instrumenten en kopieën van bestaande nummers kunnen niet.</p>
          </section>

          <section className="mm-card" aria-labelledby="mm-step4">
            <h2 id="mm-step4"><span className="mm-step">4</span> Muziekvideo</h2>
            {showVideo && clip
              ? <MusicClip media={media!} clip={clip} onClip={setClip} playing={playing} onPlay={() => (playing ? stop() : play(0))} />
              : (
                <>
                  <p className="mm-note">Maak een geanimeerde video op dit nummer: vormen, kleuren en je eigen tekst op de beat, als MP4 om te delen.</p>
                  <button type="button" className="mm-primary" onClick={() => { setClip((c) => c ?? clipFromRequest(seedText, song)); setShowVideo(true); }} data-testid="open-video">Maak een muziekvideo</button>
                </>
              )}
          </section>

          <section className="mm-card" aria-labelledby="mm-step5">
            <h2 id="mm-step5"><span className="mm-step">5</span> Stijl, tempo en lengte</h2>
            <div className="mm-chips" role="radiogroup" aria-label="Stijl">
              {MUSIC_STYLES.map((s) => <button key={s} type="button" role="radio" aria-checked={song.music.style === s} className={`mm-chip style-${s}`} onClick={() => setStyle(s)}>{STYLE_INFO[s].label}</button>)}
            </div>
            <div className="mm-tempo">
              <button type="button" className="mm-ghost" onClick={() => setTempo(song.music.bpm - 1)} aria-label="Langzamer">−</button>
              <label>
                <span className="mm-bpm">{song.music.bpm} <small>BPM</small></span>
                <input type="range" min={range[0]} max={range[1]} step={1} value={song.music.bpm} onChange={(e) => setTempo(Number(e.target.value))} aria-label="Tempo in BPM" />
              </label>
              <button type="button" className="mm-ghost" onClick={() => setTempo(song.music.bpm + 1)} aria-label="Sneller">+</button>
            </div>
            <div className="mm-chips" role="radiogroup" aria-label="Energie">
              {([0, 1, 2] as const).map((e) => <button key={e} type="button" role="radio" aria-checked={song.music.energy === e} className="mm-chip" onClick={() => setEnergy(e)}>{ENERGY_LABEL[e]}</button>)}
              <button type="button" role="radio" aria-checked={song.music.color === "bright"} className="mm-chip" onClick={() => setMood("bright")}>Vrolijk</button>
              <button type="button" role="radio" aria-checked={song.music.color === "dark"} className="mm-chip" onClick={() => setMood("dark")}>Donker</button>
            </div>
            <div className="mm-chips" role="radiogroup" aria-label="Lengte">
              {SONG_LENGTHS.map((l) => <button key={l} type="button" role="radio" aria-checked={!song.parts && (song.length ?? "full") === l} className="mm-chip" onClick={() => setLength(l)}>{LENGTH_LABEL[l]}</button>)}
            </div>
            <label className="mm-field">
              Opbouw
              <select value={song.form} onChange={(e) => setForm(e.target.value as Song["form"])} aria-label="Opbouw">
                {SONG_FORMS.map((f) => <option key={f} value={f}>{FORM_LABEL[f]}</option>)}
              </select>
            </label>
            <div className="mm-levels" role="group" aria-label="Instrumenten">
              {MIX_GROUPS.map((g) => {
                const level = mixOf(song)[g];
                return (
                  <div key={g} className="mm-level">
                    <span>{MIX_LABEL[g]}: <b data-testid={`level-${g}`}>{LEVEL_LABEL[level]}</b></span>
                    <button type="button" className="mm-ghost" onClick={() => setLevel(g, level - 1)} disabled={level <= 0} aria-label={`Minder ${MIX_LABEL[g].toLowerCase()}`}>−</button>
                    <button type="button" className="mm-ghost" onClick={() => setLevel(g, level + 1)} disabled={level >= 4} aria-label={`Meer ${MIX_LABEL[g].toLowerCase()}`}>+</button>
                  </div>
                );
              })}
            </div>
            <div className="mm-chips" role="radiogroup" aria-label="Klank van de melodie" data-testid="lead-sound">
              <span className="mm-note">Melodie:</span>
              <button type="button" role="radio" aria-checked={!song.music.lead} className="mm-chip" onClick={() => setLead(null)}>Klank van {STYLE_INFO[song.music.style].label}</button>
              {LEAD_SOUNDS.map((l) => <button key={l} type="button" role="radio" aria-checked={song.music.lead === l} className="mm-chip" onClick={() => setLead(l)}>{LEAD_LABEL[l]}</button>)}
            </div>
            <p className="mm-note">Alle klanken zijn synthesizers: “synth-toetsen” lijkt op een elektrische piano, maar is geen opgenomen piano.</p>
            <button type="button" className="mm-ghost" onClick={otherMelody}>Andere melodie</button>
          </section>

          <section className="mm-card" aria-labelledby="mm-step6" data-testid="part-editor">
            <h2 id="mm-step6"><span className="mm-step">6</span> Delen aanpassen</h2>
            {sections[sel] && (
              <>
                <p className="mm-title"><span className={`mm-dot ${sections[sel].kind}`} /> {SECTION_LABEL[sections[sel].kind]} · {sections[sel].bars} {sections[sel].bars === 1 ? "maat" : "maten"}{sections[sel].feel ? ` · ${FEEL_LABEL[sections[sel].feel!]}` : ""} · deel {sel + 1} van {sections.length}</p>
                <label className="mm-field">
                  Soort deel
                  <select value={sections[sel].kind} onChange={(e) => edit({ kind: e.target.value as (typeof SECTION_KINDS)[number] })} aria-label="Soort deel">
                    {SECTION_KINDS.map((k) => <option key={k} value={k}>{SECTION_LABEL[k]}</option>)}
                  </select>
                </label>
                <div className="mm-chips" role="radiogroup" aria-label="Gevoel van dit deel">
                  <button type="button" role="radio" aria-checked={!sections[sel]!.feel} className="mm-chip" onClick={() => setPartFeel(sel, null)}>Normaal</button>
                  {PART_FEELS.map((f) => <button key={f} type="button" role="radio" aria-checked={sections[sel]!.feel === f} className="mm-chip" onClick={() => setPartFeel(sel, f)}>{FEEL_LABEL[f].replace(/^./, (c) => c.toUpperCase())}</button>)}
                </div>
                <div className="mm-levels" role="group" aria-label="Instrumenten in dit deel" data-testid="part-levels">
                  {MIX_GROUPS.map((g) => {
                    const level = partMix(song, sections[sel]!)[g];
                    return (
                      <div key={g} className="mm-level">
                        <span>{MIX_LABEL[g]}: <b data-testid={`part-level-${g}`}>{LEVEL_LABEL[level]}</b></span>
                        <button type="button" className="mm-ghost" onClick={() => setPartLevel(sel, g, level - 1)} disabled={level <= 0} aria-label={`Minder ${MIX_LABEL[g].toLowerCase()} in dit deel`}>−</button>
                        <button type="button" className="mm-ghost" onClick={() => setPartLevel(sel, g, level + 1)} disabled={level >= 4} aria-label={`Meer ${MIX_LABEL[g].toLowerCase()} in dit deel`}>+</button>
                      </div>
                    );
                  })}
                </div>
                <p className="mm-note">Alleen dit deel verandert; de andere delen blijven precies zoals ze zijn.</p>
                <div className="mm-chips">
                  <button type="button" className="mm-chip" onClick={() => edit("shorter")}>Korter</button>
                  <button type="button" className="mm-chip" onClick={() => edit("longer")}>Langer</button>
                  <button type="button" className="mm-chip" onClick={() => edit("duplicate")}>Herhaal</button>
                  <button type="button" className="mm-chip" onClick={() => edit("remove")} disabled={sections.length <= 1}>Verwijder</button>
                </div>
              </>
            )}
          </section>

          <section className="mm-card" aria-labelledby="mm-step7">
            <h2 id="mm-step7"><span className="mm-step">7</span> Bewaren en downloaden</h2>
            <div className="mm-actions">
              <input type="text" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Naam (alleen op dit apparaat)" aria-label="Naam van het nummer" />
              <button type="button" className="mm-primary" onClick={() => { const entry = saveSong(name, song); if (entry) { setSaved(loadSongs()); setSavedNote(`Bewaard als ‘${entry.name}’`); } else setError("Je browser kan nu niets bewaren."); }}>Bewaar</button>
            </div>
            {savedNote && <p className="mm-note" role="status">{savedNote}</p>}
            <div className="mm-actions">
              <button type="button" className="mm-ghost" onClick={() => void makeFile()} disabled={rendering}>{rendering ? "Bestand maken…" : "Maak bestand voor je video (WAV)"}</button>
              <button type="button" className="mm-ghost" onClick={() => setShareLink(`${window.location.origin}/music#s=${encodeSong(song)}`)}>Deel link</button>
              <a className="mm-ghost mm-linkbtn" href={`/music/mix#s=${encodeSong(song)}`} data-testid="to-mixer">Mix met eigen opnames</a>
              <a className="mm-ghost mm-linkbtn" href={`/music/video#s=${encodeSong(song)}`} data-testid="to-video">Maak een dansvideo</a>
              <a className="mm-ghost mm-linkbtn" href="/music/dj" data-testid="to-dj">AI-DJ: mix nummers</a>
            </div>
            {wav && (
              <div className="mm-actions">
                {canShareFile && <button type="button" className="mm-primary" onClick={() => void shareFile()}>Bewaar of deel bestand</button>}
                <a href={wav.url} download={wav.name} data-testid="wav-link">Download {wav.name}</a>
              </div>
            )}
            {wav && <p className="mm-note">Op iPhone: kies ‘Bewaar in Bestanden’ en zet het daarna in je video-app (bijvoorbeeld iMovie of CapCut).</p>}
            {shareLink && <input readOnly value={shareLink} aria-label="Link naar dit nummer" onFocus={(e) => e.currentTarget.select()} />}
            <p className="mm-note">Een link bevat alleen de muziekinstellingen, geen naam of tekst.</p>
            <Rights />
          </section>

          <AiRecording song={song} />

          {origins && (
            <section className="mm-card" aria-labelledby="mm-who" data-testid="who-chose">
              <h2 id="mm-who">Wie koos wat?</h2>
              <dl className="mm-who">
                {(Object.keys(CHOICE_LABEL) as ChoiceKey[]).map((k) => (
                  <div key={k}><dt>{CHOICE_LABEL[k]}</dt><dd>{choiceValue(song, k)} <span className={`mm-origin ${origins[k]}`}>{ORIGIN_LABEL[origins[k]]}</span></dd></div>
                ))}
                <div><dt>Melodie, akkoorden en drums</dt><dd>Gemaakt door vaste regels <span className="mm-origin rule">Vaste regel</span></dd></div>
              </dl>
              <p className="mm-note"><b>AI</b>: de lokale AI koos uit een vaste lijst. <b>Jouw woorden</b>: een woord in je idee besliste. <b>Vaste regel</b>: een standaardkeuze zonder AI. <b>Jij</b>: je hebt het zelf aangepast. De AI schrijft geen noten.</p>
            </section>
          )}
        </>
      )}

      {saved.length > 0 && (
        <section className="mm-card" data-testid="song-library">
          <h2>Mijn nummers</h2>
          <ul className="song-list">
            {saved.map((s) => (
              <li key={s.id}>
                <button type="button" className="mm-chip" onClick={() => { setSong(s.song); setName(s.name); setOrigins(null); setSelected(0); setSource(`Bewaard: ${s.name}`); play(0, s.song); }}>▶ {s.name}</button>
                <span className="mm-note">{songLabel(s.song)}</span>
                <button type="button" className="mm-ghost" onClick={() => setSaved(deleteSong(s.id))} aria-label={`Verwijder ${s.name}`}>Verwijder</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ListenOnService style={song?.music.style} />

      <footer className="mm-note mm-foot">
        <p>Deze versie maakt instrumentale muziek: drums, bas, akkoorden en een melodie, gemaakt met synthesizers in je browser. Geen zang en geen volledig AI-gegenereerd lied. De muziekvideo is een animatie op de beat, geen AI-video.</p>
        <p>Je mag je beats gratis gebruiken in je eigen video’s en nummers, ook commercieel; zie “Jouw beat, jouw gebruik” bij stap 5. Eigen opnames mix je via “Mix met eigen opnames” bij stap 5. Muziekdiensten zoals Spotify of Apple Music open je via “Luister op jouw muziekdienst”; ze worden niet aan je account gekoppeld en hun muziek komt niet in je beat.</p>
      </footer>
    </main>
  );
}
