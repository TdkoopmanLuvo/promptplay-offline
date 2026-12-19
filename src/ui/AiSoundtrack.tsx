"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { musicPlayer } from "@/music/player";
import { encodeMusic, type MusicSettings } from "@/music/settings";
import { adaptivePackFor, onAdaptivePacks, setAdaptivePack, splitAccents, splitPack, type AdaptivePack } from "@/music/adaptive";
import { enginePackZip } from "@/music/engine-export";
import { useMusicStatus } from "./MusicControls";
import { t } from "@/i18n/lang";

/**
 * "AI-soundtrack die meebeweegt (proef)": the local music model makes this game's music as three layers
 * (calm, normal, intense) that run exactly in step. In the game they all play at once and the game's own
 * moments choose the layer, on the beat. Only shown when the server has the music engine on; otherwise the
 * game keeps its synthesizer soundtrack, which is also the fallback whenever the AI pack is not there.
 * The pack lives in this page's memory; on the server it is deleted after two hours.
 */
type Status = { enabled: boolean; label: string; model: string; workerOnline: boolean };
type Pack = { layers: string[]; layerFrames: number; rate?: number; bpm: number; bars: number; checks?: Record<string, Record<string, unknown>>; accents?: { fill?: number; ending?: number } };
type JobView = { state: "waiting" | "running" | "done" | "failed"; position: number; workerOnline: boolean; label: string; timings?: Record<string, number>; pack?: Pack };

const LAYER_LABEL: Record<string, string> = {
  get calm() { return t("rustig", "calm"); },
  get normal() { return t("normaal", "normal"); },
  get intense() { return t("intens", "intense"); },
  get silent() { return t("stil", "silent"); },
};

type LibraryItem = { id: string; label: string; music: MusicSettings; format: string; pack: { layerFrames: number; rate: number; bpm: number; bars: number; method?: string; accents?: { fill?: number; ending?: number } } };

export function AiSoundtrack({ value, onReady, onChoose }: { value: MusicSettings; onReady: (m?: MusicSettings) => void; onChoose?: (m: MusicSettings) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [jobId, setJobId] = useState("");
  const [job, setJob] = useState<JobView | null>(null);
  const [message, setMessage] = useState("");
  const [report, setReport] = useState<JobView | null>(null);
  const code = encodeMusic(value);
  const pack = useSyncExternalStore(onAdaptivePacks, () => adaptivePackFor(code), () => null);
  const music = useMusicStatus();

  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [loadingId, setLoadingId] = useState("");
  useEffect(() => {
    let live = true;
    fetch("/api/music-engine/library", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((l: { entries?: LibraryItem[] } | null) => { if (live) setLibrary(l?.entries ?? []); }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    fetch("/api/music-engine/status", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((s: Status | null) => { if (live) setStatus(s); }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!jobId) return;
    let live = true;
    const poll = async () => {
      try {
        const r = await fetch(`/api/music-engine/jobs/${jobId}`, { cache: "no-store" });
        if (!r.ok) throw new Error();
        const view = (await r.json()) as JobView;
        if (!live) return;
        setJob(view);
        if (view.state === "done" && view.pack) {
          const data = await (await fetch(`/api/music-engine/jobs/${jobId}/audio`)).arrayBuffer();
          const all = await musicPlayer().decode(data);
          const ctx = musicPlayer().audioContext();
          if (!ctx || !live) return;
          setAdaptivePack(code, { buffers: splitPack(ctx, all, view.pack.layerFrames, view.pack.rate), accents: splitAccents(ctx, all, view.pack.layerFrames, view.pack.accents, view.pack.rate), bpm: view.pack.bpm, bars: view.pack.bars, label: view.label, jobId });
          setReport(view);
          setJobId("");
          onReady();
          return;
        }
        if (view.state === "failed") { setMessage(t("De AI-soundtrack is niet gelukt. De game gebruikt gewoon de gewone soundtrack.", "The AI soundtrack did not work out. The game simply uses the normal soundtrack.")); setJobId(""); return; }
        setTimeout(() => void poll(), 3000);
      } catch { if (live) { setMessage(t("De status van de AI-soundtrack is niet op te halen.", "The status of the AI soundtrack could not be fetched.")); setJobId(""); } }
    };
    void poll();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  if (!status?.enabled || pack?.artist) return null;

  async function start() {
    setMessage("");
    musicPlayer().unlock();
    const r = await fetch("/api/music-engine/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "adaptive", music: value }) }).catch(() => null);
    const json = r ? await r.json().catch(() => null) : null;
    if (!json?.ok) { setMessage(json?.message ?? t("De AI-soundtrack kon niet starten.", "The AI soundtrack could not start.")); return; }
    setJob(null);
    setJobId(json.id);
  }

  /** A ready-made pack: the game takes over its groove (style, tempo, key, mood), keeps its own end and lead. */
  async function chooseLibrary(item: LibraryItem) {
    setMessage("");
    setLoadingId(item.id);
    musicPlayer().unlock();
    try {
      const res = await fetch(`/api/music-engine/library/${item.id}`);
      if (!res.ok) throw new Error();
      const all = await musicPlayer().decode(await res.arrayBuffer());
      const ctx = musicPlayer().audioContext();
      if (!ctx) throw new Error();
      const next: MusicSettings = { ...item.music, ...(value.end ? { end: value.end } : {}), ...(value.lead ? { lead: value.lead } : {}) };
      setAdaptivePack(encodeMusic(next), { buffers: splitPack(ctx, all, item.pack.layerFrames, item.pack.rate), accents: splitAccents(ctx, all, item.pack.layerFrames, item.pack.accents, item.pack.rate), bpm: item.pack.bpm, bars: item.pack.bars, label: status?.label ?? t("AI-gegenereerd (proef, niet commercieel)", "AI-generated (trial, not commercial)"), libraryId: item.id });
      onChoose?.(next);
      onReady(next);
    } catch { setMessage(t("Deze AI-soundtrack kon niet geladen worden. De game gebruikt gewoon de gewone soundtrack.", "This AI soundtrack could not be loaded. The game simply uses the normal soundtrack.")); }
    setLoadingId("");
  }

  // Library packs for this style, the game's own mood first.
  const matches = library.filter((e) => e.music.style === value.style).sort((a, b) => Number(b.music.color === value.color) - Number(a.music.color === value.color));
  const busy = Boolean(jobId);
  const ai = music.ai;
  const checks = report?.pack?.checks;
  const accents = pack?.accents ?? {};
  const accentText = accents.fill && accents.ending ? t(" · met een AI-fill vóór spelmomenten en een AI-slot", " · with an AI fill before game moments and an AI ending") : accents.fill ? t(" · met een AI-fill vóór spelmomenten", " · with an AI fill before game moments") : accents.ending ? t(" · met een AI-slot", " · with an AI ending") : "";
  const stateText = !job ? t("Wordt aangemeld…", "Signing up…") : job.state === "waiting" ? (job.workerOnline ? (job.position > 0 ? t(`In de wachtrij (${job.position} voor je)…`, `In the queue (${job.position} ahead of you)…`) : t("Bijna aan de beurt…", "Almost your turn…")) : t("Wacht op de muziekcomputer. Die staat nu niet aan; je soundtrack start zodra hij er is.", "Waiting for the music computer. It is off right now; your soundtrack starts as soon as it is there.")) : t("De AI maakt drie lagen die gelijk lopen (± 1,5–2 minuten)…", "The AI makes three layers that run in sync (± 1.5–2 minutes)…");

  return (
    <div className="notes" data-testid="ai-soundtrack">
      <p className="small">
        <strong>{t("AI-soundtrack die meebeweegt", "AI soundtrack that moves with the game")}</strong> <span className="mm-badge">{t("proef", "trial")}</span>
      </p>
      <p className="muted small">
        {t(`Een lokaal muziekmodel (${status.model}) maakt bij deze muziekkeuze drie lagen die precies gelijk lopen: rustig, normaal en intens. In de game speelt de laag die bij het moment past, en de wissel valt op de tel: rustig bij de start, intens als er iets aankomt, in de finale en bij een boost. Uit dezelfde opname komen ook een fill die precies op een spelmoment uitkomt en een eigen slot. Niet voor commercieel gebruik. Zonder AI-soundtrack speelt de gewone soundtrack.`,
           `A local music model (${status.model}) makes three layers for this music choice that run exactly in sync: calm, normal and intense. In the game the layer that fits the moment plays, and the switch falls on the beat: calm at the start, intense when something is coming, in the finale and during a boost. The same recording also gives a fill that lands exactly on a game moment, and its own ending. Not for commercial use. Without an AI soundtrack the normal soundtrack plays.`)}
      </p>
      {!pack && onChoose && matches.length > 0 && (
        <div className="row" data-testid="ai-library">
          <span className="muted small">{t("Direct klaar", "Ready now")}:</span>
          {matches.map((e) => (
            <button key={e.id} type="button" className="secondary" data-testid={`ai-library-${e.id}`} disabled={Boolean(loadingId) || busy} onClick={() => void chooseLibrary(e)}>
              {loadingId === e.id ? t("Laden…", "Loading…") : `${t("AI-soundtrack", "AI soundtrack")} ${e.label}`}
            </button>
          ))}
        </div>
      )}
      {!status.workerOnline && !busy && !pack && <p className="muted small" data-testid="ai-soundtrack-offline">{t("De muziekcomputer staat nu uit. Je aanvraag start zodra hij weer aan staat (binnen twee uur), anders vervalt hij.", "The music computer is off right now. Your request starts as soon as it is on again (within two hours), otherwise it lapses.")}</p>}
      {!pack && (
        <div className="row">
          <button type="button" className="secondary" data-testid="ai-soundtrack-make" disabled={busy} onClick={() => void start()}>
            {busy ? t("Bezig…", "Working…") : t("Maak een AI-soundtrack die meebeweegt", "Make an AI soundtrack that moves with the game")}
          </button>
        </div>
      )}
      {busy && <p className="muted small" role="status">{stateText}</p>}
      {message && <p className="muted small" role="alert">{message}</p>}
      {pack && (
        <p className="muted small" data-testid="ai-soundtrack-ready">
          <strong>{pack.label}</strong> · {pack.bars} {t("maten", "bars")}, {pack.bpm} BPM, {t("drie lagen", "three layers")}
          {checks ? t(` · gelijk lopend: rustig ${checks.calm?.ok === false ? "nee (zelfde laag)" : "ja"}, intens ${checks.intense?.ok === false ? "nee (zelfde laag)" : "ja"}`, ` · in sync: calm ${checks.calm?.ok === false ? "no (same layer)" : "yes"}, intense ${checks.intense?.ok === false ? "no (same layer)" : "yes"}`) : ""}
          {accentText}
          {report?.timings?.total ? t(` · gemaakt in ${Math.round(report.timings.total)} s`, ` · made in ${Math.round(report.timings.total)} s`) : ""}.
          {" "}{t("Luister hieronder per spelmoment", "Listen per game moment below")}{ai ? t(`; nu hoor je de laag ‘${LAYER_LABEL[ai.audible] ?? ai.audible}’`, `; you now hear the ‘${LAYER_LABEL[ai.audible] ?? ai.audible}’ layer`) : ""}.
          {" "}<button type="button" className="secondary" onClick={() => setAdaptivePack(code, null)}>{t("Gebruik de gewone soundtrack", "Use the normal soundtrack")}</button>
        </p>
      )}
      {pack && <EngineExport pack={pack} />}
      {pack?.jobId && <SoundtrackRating path={`jobs/${pack.jobId}`} code={code} />}
      {pack?.libraryId && <SoundtrackRating path={`library/${pack.libraryId}`} code={code} />}
    </div>
  );
}

/**
 * Download for a studio's own game engine: the layers, the fill and the ending as WAV files with markers and
 * small scripts for FMOD, Wwise, Godot and Unity (src/music/engine-export.ts). Built here from the pack on
 * the page; nothing is uploaded.
 */
export function EngineExport({ pack, rights }: { pack: AdaptivePack; rights?: string }) {
  const [file, setFile] = useState<{ url: string; name: string; mb: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  function build() {
    setBusy(true);
    try {
      const channels = (b: AudioBuffer) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
      const zip = enginePackZip({
        layers: pack.buffers.map(channels),
        ...(pack.accents?.fill ? { fill: channels(pack.accents.fill) } : {}),
        ...(pack.accents?.ending ? { ending: channels(pack.accents.ending) } : {}),
        sampleRate: pack.buffers[0]!.sampleRate, bpm: pack.bpm, bars: pack.bars, label: pack.label, ...(rights ? { rights } : {}),
      });
      const name = `promptplay-soundtrack-${Math.round(pack.bpm)}bpm.zip`;
      setFile({ url: URL.createObjectURL(new Blob([zip as BlobPart], { type: "application/zip" })), name, mb: Math.round(zip.length / 100_000) / 10 });
    } finally { setBusy(false); }
  }
  return (
    <div className="row small" data-testid="ai-engine-export">
      {!file
        ? <button type="button" className="secondary" disabled={busy} onClick={build}>{t("Voor je eigen game-engine (FMOD, Wwise, Godot, Unity)", "For your own game engine (FMOD, Wwise, Godot, Unity)")}</button>
        : <a href={file.url} download={file.name} data-testid="ai-engine-export-link">{t("Download", "Download")} {file.name} ({file.mb} MB)</a>}
      <span className="muted small">{t("Losse lagen, fill en slot als WAV, met tempo-markers en voorbeeldscripts.", "Separate layers, fill and ending as WAV, with tempo markers and example scripts.")}</span>
    </div>
  );
}

/**
 * Optional rating of the AI soundtrack, to measure honestly whether it works. Nothing is sent unless the
 * player ticks the box and picks a score; then only the score and how the soundtrack was used in the game
 * (seconds per layer, fills and endings played). No text, nothing about the player; stored without the
 * player's code. See the privacy statement ("AI-opname").
 */
function SoundtrackRating({ path, code }: { path: string; code: string }) {
  const [consent, setConsent] = useState(false);
  const [sent, setSent] = useState<"" | "busy" | "done" | "error">("");

  async function send(rating: number) {
    setSent("busy");
    const usage = musicPlayer().aiUsage(code);
    const cap = (n: number, max: number) => Math.min(max, Math.max(0, Math.round(n)));
    const body = { consent: true, rating, ...(usage ? { heard: { calm: cap(usage.heard.calm, 3600), normal: cap(usage.heard.normal, 3600), intense: cap(usage.heard.intense, 3600) }, accents: { fill: cap(usage.accents.fill, 200), ending: cap(usage.accents.ending, 20) } } : {}) };
    const r = await fetch(`/api/music-engine/${path}/feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setSent(r?.ok ? "done" : "error");
  }

  if (sent === "done") return <p className="muted small" data-testid="ai-rating-done">{t("Bedankt. Je oordeel is anoniem bewaard.", "Thank you. Your rating was stored anonymously.")}</p>;
  return (
    <div className="small" data-testid="ai-rating">
      <label>
        <input type="checkbox" data-testid="ai-rating-consent" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{" "}
        {t("Ik deel anoniem mijn oordeel over deze AI-soundtrack, en hoe lang elke laag klonk. Zonder naam, code of tekst.", "I share my rating of this AI soundtrack anonymously, and how long each layer played. No name, code or text.")}
      </label>
      {consent && (
        <div className="row" role="group" aria-label={t("Hoe goed past de muziek bij de game?", "How well does the music fit the game?")}>
          <span className="muted">{t("Past de muziek bij de game?", "Does the music fit the game?")}</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" className="secondary" data-testid={`ai-rating-${n}`} disabled={sent === "busy"} onClick={() => void send(n)} aria-label={t(`${n} van 5`, `${n} of 5`)}>{n}</button>
          ))}
        </div>
      )}
      {sent === "error" && <p className="muted small" role="alert">{t("Je oordeel kon niet worden verstuurd.", "Your rating could not be sent.")}</p>}
    </div>
  );
}
