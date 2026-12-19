"use client";

import Link from "next/link";
import { planSource } from "./plan-source";
import { useEffect, useMemo, useRef, useState } from "react";
import { clipFromRequest, wantsVideo, type Clip } from "@/music/clip";
import {
  applyDjEdit, buildMix, COMMON_DJ_EDITS, describeMix, djNotices, DjPlanSchema, djPlanFromWords, mixFileName, mixLayout, mixTimeline,
  parseDjEdit, TRANSITION_LABEL, TRANSITIONS, type DjEditOp, type DjMix, type DjOrigins, type DjPlan, type TrackPick, type TransitionKind,
} from "@/music/dj";
import { HOUSE_TRACKS, SOURCE_LABEL, type DjTrack } from "@/music/dj-catalog";
import { CHUNK_SEC, mixWav, startMixRender, type MixChunk, type MixRender } from "@/music/dj-render";
import { loadSongs } from "@/music/library";
import type { Notice } from "@/music/request";
import { mmss } from "@/music/song";
import { MusicClip, type ClipMedia } from "./MusicClip";
import { PREVIEW_NOTE, PREVIEW_SEC } from "@/music/preview";

/**
 * The AI-DJ page: an idea in plain words → PromptPlay songs chosen and explained → one mix that is
 * synthesised in the browser with beat-matched transitions → listen, adjust in words, download as WAV
 * or make a music video on the whole mix. Only the idea goes to the server (for the local AI's plan);
 * the songs, including the maker's own saved songs, never leave the device.
 */

const EXAMPLES = [
  "Maak een energieke mix voor een zonnige autorit, met een rustige opbouw en een stevige overgang naar het einde.",
  "Een rustige mix om bij te studeren",
  "Donkere mix voor een nachtrit van 3 nummers met crossfades",
  "Korte feestmix van 1 minuut met 2 nummers",
];
/**
 * How long the page waits for the local AI's plan. Measured on the alpha server (2 CPU, no GPU): 5–45 s,
 * the long end when the model first has to be loaded. "Niet wachten" uses the fixed rules at once.
 */
const AI_BUDGET_MS = 50_000;
const ORIGIN_LABEL = { ai: "Lokale AI", words: "Jouw woorden", rule: "Vaste regel" } as const;
const CHOICE_LABEL: Record<keyof DjOrigins, string> = { style: "Stijl", mood: "Sfeer", start: "Energie begin", end: "Energie einde", transition: "Overgang" };
const PLAN_VALUE = (plan: DjPlan, k: keyof DjOrigins): string => ({
  style: plan.style === "mixed" ? "Gemengd" : plan.style.charAt(0).toUpperCase() + plan.style.slice(1),
  mood: plan.mood === "mixed" ? "Gemengd" : plan.mood === "bright" ? "Vrolijk" : "Donker",
  start: { calm: "Rustig", normal: "Normaal", wild: "Energiek" }[plan.start],
  end: { calm: "Rustig", normal: "Normaal", wild: "Energiek" }[plan.end],
  transition: TRANSITION_LABEL[plan.transition] + (plan.lastTransition ? `; naar het einde: ${TRANSITION_LABEL[plan.lastTransition].toLowerCase()}` : ""),
}[k]);

function myTracks(): DjTrack[] {
  return loadSongs().map((s) => ({ id: `m-${s.id}`.slice(0, 40), name: s.name, source: "mine" as const, song: s.song }));
}

/**
 * Plays a mix while it is still being rendered: each chunk is scheduled at its place as soon as it is
 * ready. `now()` is the position in the mix (bar 0 = 0 s), or null when not playing.
 */
function useMixPlayer() {
  const ctx = useRef<AudioContext | null>(null);
  const run = useRef<{ srcs: AudioBufferSourceNode[]; origin: number | null; off: () => void } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const out = useRef<AnalyserNode | null>(null);
  const ensure = () => {
    if (!ctx.current) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx.current = new AC();
      out.current = ctx.current.createAnalyser();
      out.current.fftSize = 2048;
      out.current.connect(ctx.current.destination);
      // Read-only level of what the mix player outputs (like window.__promptplayMusic), for checks.
      const level = () => { const a = out.current; if (!a) return 0; const d = new Float32Array(a.fftSize); a.getFloatTimeDomainData(d); let s = 0; for (const v of d) s += v * v; return Math.sqrt(s / d.length); };
      try { Object.defineProperty(window, "__promptplayDj", { value: Object.freeze({ level }), configurable: true }); } catch { /* not needed to play */ }
    }
    void ctx.current.resume();
    return ctx.current;
  };
  const stop = () => {
    const r = run.current;
    run.current = null;
    if (r) { r.off(); for (const s of r.srcs) { s.onended = null; try { s.stop(); } catch { /* not started */ } } }
    setPlaying(false); setWaiting(false);
  };
  const play = (render: MixRender, from = 0) => {
    stop();
    const c = ensure();
    const g0 = from + 0.05; // buffer time of the start point
    const first = Math.floor(g0 / CHUNK_SEC);
    const me: { srcs: AudioBufferSourceNode[]; origin: number | null; off: () => void } = { srcs: [], origin: null, off: () => {} };
    run.current = me;
    setPlaying(true);
    const schedule = (ch: MixChunk) => {
      if (run.current !== me) return;
      if (me.origin === null) {
        if (!render.chunks.some((x) => Math.floor(x.at / CHUNK_SEC) === first)) return;
        me.origin = c.currentTime + 0.1 - g0;
        setWaiting(false);
        for (const x of render.chunks) if (x !== ch) schedule(x);
      }
      const when = me.origin + ch.at;
      const now = c.currentTime;
      if (when + ch.buffer.duration <= now) return;
      const src = c.createBufferSource();
      src.buffer = ch.buffer;
      src.connect(out.current ?? c.destination);
      if (when >= now) src.start(when); else src.start(now, now - when);
      if (Math.floor(ch.at / CHUNK_SEC) === render.total - 1) src.onended = () => { if (run.current === me) { run.current = null; setPlaying(false); } };
      me.srcs.push(src);
    };
    setWaiting(!render.chunks.some((x) => Math.floor(x.at / CHUNK_SEC) === first));
    render.onChunk.add(schedule);
    me.off = () => render.onChunk.delete(schedule);
    for (const x of [...render.chunks]) schedule(x);
  };
  const now = () => { const r = run.current; return r && r.origin !== null && ctx.current ? Math.max(0, ctx.current.currentTime - r.origin - 0.05) : null; };
  useEffect(() => () => { stop(); void ctx.current?.close().catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { ensure, play, stop, now, playing, waiting };
}

export function AiDj() {
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [useMine, setUseMine] = useState(true);
  const [mine, setMine] = useState<DjTrack[]>([]);
  const [plan, setPlan] = useState<DjPlan | null>(null);
  const [origins, setOrigins] = useState<DjOrigins | null>(null);
  const [source, setSource] = useState("");
  const [notices, setNotices] = useState<Notice[]>([]);
  const [mix, setMix] = useState<DjMix | null>(null);
  const [picks, setPicks] = useState<TrackPick[]>([]);
  const [history, setHistory] = useState<{ mix: DjMix; picks: TrackPick[] }[]>([]);
  const [editText, setEditText] = useState("");
  const [editResult, setEditResult] = useState<{ changes: string[]; notes: string[] } | null>(null);
  const [question, setQuestion] = useState<{ text: string; options: { label: string; instruction: string }[] } | null>(null);
  const [rendering, setRendering] = useState(false);
  const [wav, setWav] = useState<{ url: string; name: string } | null>(null);
  const [clip, setClip] = useState<Clip | null>(null);
  const [showVideo, setShowVideo] = useState(false);
  const [position, setPosition] = useState<number | null>(null);
  const render = useRef<MixRender | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const player = useMixPlayer();

  useEffect(() => { setMine(myTracks()); }, []);
  const catalog = useMemo(() => [...HOUSE_TRACKS, ...(useMine ? mine : [])], [mine, useMine]);
  const tracks = useMemo(() => new Map([...HOUSE_TRACKS, ...mine].map((c) => [c.id, c])), [mine]);
  const key = mix ? JSON.stringify(mix) : "";
  const layout = useMemo(() => (mix ? mixLayout(mix, tracks) : null), [key, tracks]); // eslint-disable-line react-hooks/exhaustive-deps
  const info = useMemo(() => (mix ? describeMix(mix, tracks) : null), [key, tracks]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => (mix ? mix.segments.map((s) => tracks.get(s.track)?.name ?? "") : []), [key, tracks]); // eslint-disable-line react-hooks/exhaustive-deps

  // A changed mix: the old sound and file are outdated.
  useEffect(() => {
    player.stop();
    render.current?.cancel(); render.current = null; setProgress(null);
    setWav((w) => { if (w) URL.revokeObjectURL(w.url); return null; });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!player.playing) { setPosition(null); return; }
    const id = setInterval(() => setPosition(player.now()), 250);
    return () => clearInterval(id);
  }, [player.playing]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The render of the current mix: started once, shared by playing, the WAV and the video. */
  function getRender(): MixRender | null {
    if (!layout) return null;
    if (render.current?.key === key) return render.current;
    render.current?.cancel();
    const r = startMixRender(layout, key);
    render.current = r;
    setProgress({ done: 0, total: r.total });
    r.onChunk.add(() => { if (render.current === r) setProgress({ done: r.chunks.length, total: r.total }); });
    r.done.catch(() => { if (render.current === r) setError("De mix maken lukte niet in deze browser."); });
    return r;
  }
  // Online only a preview: playback stops after PREVIEW_SEC seconds (the download holds the whole mix).
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (previewTimer.current) clearTimeout(previewTimer.current); }, []);
  function play(from = 0) {
    player.ensure(); // inside the tap, so iPhone allows sound
    const r = getRender();
    if (!r) return;
    player.play(r, from);
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => { previewTimer.current = null; player.stop(); }, PREVIEW_SEC * 1000);
  }

  function start(p: DjPlan, o: DjOrigins, how: string, found: Notice[], text: string) {
    const built = buildMix(p, useMine ? [...HOUSE_TRACKS, ...mine] : HOUSE_TRACKS);
    if (!built) { setError("Er zijn geen nummers om te mixen."); return; }
    setPlan(p); setOrigins(o); setSource(how); setNotices(found);
    setMix(built.mix); setPicks(built.picks); setHistory([]); setEditResult(null); setQuestion(null);
    const firstSong = tracks.get(built.mix.segments[0]!.track)?.song ?? HOUSE_TRACKS[0]!.song;
    setClip((c) => ({ ...clipFromRequest(text, firstSong), title: c?.title ?? "" }));
    if (wantsVideo(text)) setShowVideo(true);
  }

  async function makeMix(text = idea) {
    const tIdea = text.trim();
    if (!tIdea) return;
    setError("");
    pending.current?.abort();
    const ctrl = new AbortController();
    pending.current = ctrl;
    setBusy(true);
    const timer = setTimeout(() => ctrl.abort(), AI_BUDGET_MS);
    try {
      const res = await fetch("/api/dj-plan", { method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idea: tIdea }) });
      const data = await res.json().catch(() => null) as { ok?: boolean; source?: string; plan?: unknown; origins?: DjOrigins; notices?: Notice[]; message?: string; note?: string } | null;
      if (pending.current !== ctrl) return;
      if (data?.ok === false) { setError(data.message ?? "Dit idee kunnen we niet gebruiken."); return; }
      const parsed = DjPlanSchema.safeParse(data?.plan);
      if (data?.ok && parsed.success && data.origins) {
        start(parsed.data, data.origins, planSource(data.source, data.note), djNotices(tIdea), tIdea);
        return;
      }
      throw new Error("bad_reply");
    } catch {
      if (pending.current !== ctrl) return;
      const x = djPlanFromWords(tIdea);
      start(x.plan, x.origins, "Vaste regels kozen het plan (de AI deed er te lang over)", djNotices(tIdea), tIdea);
    } finally {
      clearTimeout(timer);
      if (pending.current === ctrl) { pending.current = null; setBusy(false); }
    }
  }
  function makeNow() {
    pending.current?.abort(); pending.current = null; setBusy(false);
    const x = djPlanFromWords(idea);
    start(x.plan, x.origins, "Vaste regels kozen het plan", djNotices(idea), idea);
  }

  function applyOps(ops: DjEditOp[], extraNotes: string[] = []) {
    if (!mix || !plan) return;
    const r = applyDjEdit(mix, picks, ops, plan, catalog);
    setQuestion(null);
    setEditResult({ changes: r.changes, notes: [...extraNotes, ...r.notes] });
    if (JSON.stringify(r.mix) !== key) {
      setHistory((h) => [...h.slice(-19), { mix, picks }]);
      setMix(r.mix); setPicks(r.picks);
    }
  }
  function edit(text = editText) {
    const x = text.trim();
    if (!x || !mix) return;
    const p = parseDjEdit(x);
    if (p.ops.length) applyOps(p.ops, p.unsupported);
    else if (p.question) { setEditResult(null); setQuestion(p.question); }
    else { setQuestion(null); setEditResult({ changes: [], notes: p.unsupported }); }
  }
  function undo() {
    const prev = history.at(-1);
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setMix(prev.mix); setPicks(prev.picks);
    setEditResult({ changes: ["Vorige versie terug"], notes: [] });
  }

  async function downloadWav() {
    if (!layout || !mix) return;
    setRendering(true);
    try {
      const blob = mixWav(await getRender()!.done);
      const name = mixFileName(mix, layout.seconds, "wav");
      setWav((w) => { if (w) URL.revokeObjectURL(w.url); return { url: URL.createObjectURL(blob), name }; });
    } catch { setError("De WAV maken lukte niet in deze browser."); } finally { setRendering(false); }
  }

  const media: ClipMedia | null = useMemo(() => {
    if (!layout || !mix) return null;
    return {
      key, seconds: layout.seconds, seed: mix.segments.reduce((n, s) => (n * 31 + s.bpm + s.track.length) >>> 0, 7),
      timeline: mixTimeline(layout, names),
      render: () => getRender()!.done,
      fileName: (secs, ext) => mixFileName(mix, secs, ext),
      now: () => player.now(), stop: () => player.stop(),
      hint: "Tip: vraag om een korte mix (bijvoorbeeld ‘mix van 1 minuut met 2 nummers’) voor een korte video.",
    };
  }, [key, layout, names]); // eslint-disable-line react-hooks/exhaustive-deps

  const nowSeg = info && position !== null ? info.segments.reduce((a, s) => (position >= s.at ? s.index : a), 0) : null;
  const mineCount = mine.length;

  return (
    <main className="page music-maker">
      <header className="mm-top">
        <p className="eyebrow"><Link href="/" prefetch={false}>PromptPlay games</Link> · <Link href="/music" prefetch={false}>Muziek maken</Link> · <strong>AI-DJ</strong></p>
        <h1>AI-DJ</h1>
        <p className="mm-lede">Beschrijf de mix die je wilt. De DJ kiest PromptPlay-nummers die passen, zegt waarom, laat ze op tempo en maat in elkaar overlopen en maakt er één nummer van om te luisteren, te downloaden of er een video op te maken.</p>
        <ul className="mm-badges" aria-label="Over deze versie">
          <li>Alleen PromptPlay-nummers</li>
          <li>Gemixt in je browser</li>
          <li>Geen streamingmuziek</li>
        </ul>
      </header>

      <section className="mm-card" aria-labelledby="dj-sources" data-testid="dj-sources">
        <h2 id="dj-sources">Bronnen</h2>
        <ul className="mm-changes">
          <li>{HOUSE_TRACKS.length} PromptPlay-huisnummers: originele instrumentale nummers, gemaakt door PromptPlay zelf.</li>
          <li>{mineCount > 0 ? `${mineCount} van jouw opgeslagen nummers (uit Muziek maken, op dit apparaat).` : "Geen opgeslagen nummers van jou op dit apparaat (bewaar er een in Muziek maken)."}</li>
        </ul>
        {mineCount > 0 && <label className="mm-check"><input type="checkbox" checked={useMine} onChange={(e) => setUseMine(e.target.checked)} /> Gebruik ook mijn opgeslagen nummers</label>}
        <p className="mm-note">Geen commerciële muziek, geen nummers van streamingdiensten, geen samples. PromptPlay-nummers zijn recepten (stijl, tempo, toonsoort, opbouw) die je browser tot geluid maakt. Daardoor kan de DJ elk nummer precies op het tempo van de mix laten spelen. Eigen audiobestanden kunnen in deze versie nog niet in de DJ-mix (zie onderaan).</p>
      </section>

      <section className="mm-card" aria-labelledby="dj-step1">
        <h2 id="dj-step1"><span className="mm-step">1</span> Je idee</h2>
        <form onSubmit={(e) => { e.preventDefault(); void makeMix(); }}>
          <textarea rows={3} maxLength={240} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="bijv. een energieke mix voor een zonnige autorit, met een rustige opbouw" aria-label="Beschrijf je mix" />
          <div className="mm-chips">
            {EXAMPLES.map((x) => <button key={x} type="button" className="mm-chip" onClick={() => setIdea(x)}>{x.length > 60 ? `${x.slice(0, 57)}…` : x}</button>)}
          </div>
          <div className="mm-actions">
            <button type="submit" className="mm-primary" disabled={busy || !idea.trim()}>{busy ? "AI maakt een plan…" : "Maak een mix"}</button>
            {busy && <button type="button" className="mm-ghost" onClick={makeNow}>Niet wachten</button>}
          </div>
          <p className="mm-note">Noem sfeer, energie (rustige opbouw, stevig einde), stijl, aantal nummers of lengte, en het soort overgang. Alleen je idee gaat naar de server, voor het plan van de lokale AI; het wordt niet bewaard. De nummers kiest je browser.</p>
        </form>
        {error && <p role="alert" className="mm-error">{error}</p>}
      </section>

      {mix && plan && info && layout && (
        <>
          <section className="mm-card" aria-labelledby="dj-step2" data-testid="dj-mix">
            <h2 id="dj-step2"><span className="mm-step">2</span> Jouw mix</h2>
            <div className="mm-now">
              {player.playing
                ? <button type="button" className="mm-play" onClick={player.stop} aria-label="Stop">■</button>
                : <button type="button" className="mm-play" onClick={() => play(0)} aria-label="Speel de mix">▶</button>}
              <div>
                <p className="mm-note" data-testid="dj-preview-note">{PREVIEW_NOTE}</p>
                <p className="mm-title" data-testid="dj-summary">{mix.segments.length} nummers · {mmss(Math.round(info.seconds))}</p>
                <p className="mm-note" data-testid="dj-status">{player.playing && position !== null ? `Speelt: ${names[nowSeg ?? 0]} · ${mmss(Math.floor(position))} / ${mmss(Math.round(info.seconds))}` : player.waiting || rendering ? `Mix maken… ${progress ? `${Math.min(Math.round(info.seconds), progress.done * CHUNK_SEC)} van ${Math.round(info.seconds)} s` : ""}` : source}</p>
              </div>
            </div>
            {notices.length > 0 && <ul className="mm-notices" data-testid="dj-notices">{notices.map((n, i) => <li key={i} className={n.kind}>{n.kind === "unsupported" ? "Niet mogelijk: " : "Benadering: "}{n.message}</li>)}</ul>}
            <ol className="dj-list" data-testid="dj-tracks">
              {info.segments.map((s) => (
                <li key={s.index} className={nowSeg === s.index ? "now" : ""} data-testid="dj-track">
                  <div className="dj-head">
                    <b>{s.name}</b> <span className="mm-note">{mmss(Math.round(s.at))}–{mmss(Math.round(s.at + s.seconds))}</span>
                    <button type="button" className="mm-ghost" onClick={() => play(s.at)} aria-label={`Speel vanaf ${s.name}`}>▶</button>
                  </div>
                  <p className="mm-note" data-testid="dj-source">{SOURCE_LABEL[s.source]}</p>
                  <p className="mm-note">{s.style} · {s.energy} · {s.mood} · {s.bpm} BPM · {s.key}</p>
                  <p className="dj-why" data-testid="dj-why">Waarom: {(picks[s.index]?.reasons.length ? picks[s.index]!.reasons : ["beste overgebleven keuze voor deze plek"]).join("; ")}.</p>
                  {s.index < mix.transitions.length && (
                    <div className="dj-transition" data-testid="dj-transition">
                      <p className="mm-note">Overgang {info.transitions[s.index]}</p>
                      <div className="mm-actions">
                        <select aria-label={`Soort overgang ${s.index + 1}`} value={mix.transitions[s.index]!.kind} onChange={(e) => applyOps([{ op: "transitionKind", which: s.index, kind: e.target.value as TransitionKind }])}>
                          {TRANSITIONS.map((k) => <option key={k} value={k}>{TRANSITION_LABEL[k]}</option>)}
                        </select>
                        <button type="button" className="mm-ghost" aria-label={`Overgang ${s.index + 1} korter`} onClick={() => applyOps([{ op: "transitionBars", which: s.index, dir: -1 }])} disabled={mix.transitions[s.index]!.kind === "cut"}>−</button>
                        <span className="mm-note">{mix.transitions[s.index]!.bars} maten</span>
                        <button type="button" className="mm-ghost" aria-label={`Overgang ${s.index + 1} langer`} onClick={() => applyOps([{ op: "transitionBars", which: s.index, dir: 1 }])}>+</button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ol>
            <details className="mm-who">
              <summary>Wie koos wat?</summary>
              <dl data-testid="dj-who">
                {origins && (Object.keys(CHOICE_LABEL) as (keyof DjOrigins)[]).map((k) => (
                  <div key={k}><dt>{CHOICE_LABEL[k]}</dt><dd>{PLAN_VALUE(plan, k)}</dd><dd>{ORIGIN_LABEL[origins[k]]}</dd></div>
                ))}
              </dl>
              <p className="mm-note">De nummers, de volgorde, het tempo en de toonsoort kiest de DJ met vaste regels: energie per plek in de mix, sfeer, stijl, tempo dicht bij het vorige nummer (hoogstens 8% verschil) en een passende toonsoort.</p>
            </details>
          </section>

          <section className="mm-card" aria-labelledby="dj-step3" data-testid="dj-edit">
            <h2 id="dj-step3"><span className="mm-step">3</span> Pas aan met woorden</h2>
            <form onSubmit={(e) => { e.preventDefault(); edit(); }}>
              <div className="mm-actions">
                <input type="text" maxLength={200} value={editText} onChange={(e) => setEditText(e.target.value)} placeholder="bijv. maak de overgang langer, gebruik minder bas" aria-label="Wat wil je aan de mix veranderen?" />
                <button type="submit" className="mm-primary" disabled={!editText.trim()}>Pas aan</button>
              </div>
            </form>
            <div className="mm-chips">
              {COMMON_DJ_EDITS.map(([label, instruction]) => <button key={label} type="button" className="mm-chip" onClick={() => { setEditText(instruction); edit(instruction); }}>{label}</button>)}
            </div>
            {question && (
              <div className="mm-question" data-testid="dj-question">
                <p className="mm-title">{question.text}</p>
                <div className="mm-chips">{question.options.map((o) => <button key={o.label} type="button" className="mm-chip" onClick={() => { setEditText(o.instruction); edit(o.instruction); }}>{o.label}</button>)}</div>
              </div>
            )}
            {editResult && (
              <div role="status" data-testid="dj-edit-result">
                {editResult.changes.length ? <ul className="mm-changes">{editResult.changes.map((c, i) => <li key={i}>{c}</li>)}</ul> : <p className="mm-note">Er is niets veranderd.</p>}
                {editResult.notes.map((n, i) => <p key={i} className="mm-note">{n}</p>)}
                {editResult.changes.length > 0 && <p className="mm-note">De rest van de mix bleef hetzelfde.</p>}
              </div>
            )}
            {history.length > 0 && <button type="button" className="mm-ghost" onClick={undo} data-testid="dj-undo">Ongedaan maken</button>}
            <p className="mm-note">Je kunt veranderen: overgangen (langer, korter, crossfade, geleidelijk, hard), de opbouw en het einde (rustiger, steviger), bas, drums, akkoorden en melodie in de hele mix, tempo, lengte, en nummers vervangen, weghalen of toevoegen.</p>
          </section>

          <section className="mm-card" aria-labelledby="dj-step4">
            <h2 id="dj-step4"><span className="mm-step">4</span> Download</h2>
            <div className="mm-actions">
              <button type="button" className="mm-primary" onClick={() => void downloadWav()} disabled={rendering} data-testid="dj-make-wav">{rendering ? `Bezig… ${progress ? `${Math.round((100 * progress.done) / progress.total)}%` : ""}` : "Maak WAV-bestand"}</button>
              {wav && <a className="mm-primary mm-linkbtn" href={wav.url} download={wav.name} data-testid="dj-wav">Download {wav.name}</a>}
            </div>
            {progress && progress.done < progress.total && !rendering && <p className="mm-note" data-testid="dj-progress">Mix wordt gemaakt: {Math.round((100 * progress.done) / progress.total)}%</p>}
            <p className="mm-note">Eén audiobestand van de hele mix (WAV, mono, 32 kHz). Gemaakt op dit apparaat; er wordt niets geüpload. De nummers zijn van PromptPlay of van jou, dus je mag de mix gebruiken zoals bij Muziek maken.</p>
          </section>

          <section className="mm-card" aria-labelledby="dj-step5">
            <h2 id="dj-step5"><span className="mm-step">5</span> Muziekvideo op de mix</h2>
            {showVideo && clip && media
              ? <MusicClip media={media} clip={clip} onClip={setClip} playing={player.playing} onPlay={() => (player.playing ? player.stop() : play(0))} />
              : <button type="button" className="mm-primary" onClick={() => setShowVideo(true)} data-testid="dj-open-video">Maak een video op deze mix</button>}
          </section>
        </>
      )}

      <section className="mm-card">
        <h2>Wat de AI-DJ (nog) niet doet</h2>
        <ul className="mm-changes">
          <li>Geen muziek van streamingdiensten, de radio of hitlijsten, en geen commerciële catalogus.</li>
          <li>Eigen audiobestanden (mp3, wav) nog niet: daarvan weet PromptPlay het tempo, de maten en de toonsoort niet, dus overgangen op de maat kunnen niet betrouwbaar. Die bestanden kun je wel samen met een beat gebruiken in ‘Mix met eigen opnames’.</li>
          <li>Geen zang. Alles is instrumentaal.</li>
        </ul>
      </section>
    </main>
  );
}
