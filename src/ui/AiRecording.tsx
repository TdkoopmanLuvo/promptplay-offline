"use client";

import { useEffect, useRef, useState } from "react";
import { arrangement, barSeconds, SECTION_LABEL, type Song } from "@/music/song";
import { AI_AUDIO_MAX_SECONDS, REPAINT_CHANGES, REPAINT_LABEL, type RepaintChange } from "@/music-engine/contract";

/**
 * "AI-opname (proef)": lets a local music model play the maker's song as real audio. Only shown when the
 * server has the music engine switched on (an evaluation preview); otherwise this renders nothing and the
 * page works exactly as before. The composer song stays the original: the AI recording is an extra,
 * clearly labelled, never saved on the server for longer than two hours, and never sent anywhere else.
 */
type Status = { enabled: boolean; label: string; model: string; workerOnline: boolean; waiting: number };
type JobView = { state: "waiting" | "running" | "done" | "failed"; kind: "song" | "repaint"; position: number; workerOnline: boolean; label: string; seconds: number; device?: string; timings?: Record<string, number>; error?: string; start?: number; end?: number };

export function AiRecording({ song }: { song: Song }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [jobId, setJobId] = useState("");
  const [job, setJob] = useState<JobView | null>(null);
  const [done, setDone] = useState<{ id: string; url: string; view: JobView } | null>(null);
  const [message, setMessage] = useState("");
  const [part, setPart] = useState(0);
  const [change, setChange] = useState<RepaintChange>("variation");
  const urls = useRef<string[]>([]);

  useEffect(() => {
    let live = true;
    fetch("/api/music-engine/status", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((s: Status | null) => { if (live) setStatus(s); }).catch(() => {});
    return () => { live = false; for (const u of urls.current) URL.revokeObjectURL(u); };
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
        if (view.state === "done") {
          const a = await fetch(`/api/music-engine/jobs/${jobId}/audio`);
          const url = URL.createObjectURL(await a.blob());
          urls.current.push(url);
          if (live) { setDone({ id: jobId, url, view }); setJobId(""); }
          return;
        }
        if (view.state === "failed") { setMessage("De AI-opname is niet gelukt. Je nummer zelf is niet veranderd; probeer het opnieuw."); setJobId(""); return; }
        setTimeout(() => void poll(), 2500);
      } catch { if (live) { setMessage("De status van de AI-opname is niet op te halen."); setJobId(""); } }
    };
    void poll();
    return () => { live = false; };
  }, [jobId]);

  if (!status?.enabled) return null;

  const start = async (body: object) => {
    setMessage("");
    const r = await fetch("/api/music-engine/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const json = r ? await r.json().catch(() => null) : null;
    if (!json?.ok) { setMessage(json?.message ?? "De AI-opname kon niet starten."); return; }
    setJob(null);
    setJobId(json.id);
  };

  // The parts of the song that fall inside the AI recording, with their times, to pick a fragment from.
  const bar = barSeconds(song.music);
  const length = Math.min(AI_AUDIO_MAX_SECONDS, done?.view.seconds ?? AI_AUDIO_MAX_SECONDS);
  const parts = arrangement(song)
    .map((s, i) => ({ i, label: `${i + 1}. ${SECTION_LABEL[s.kind]}`, start: Math.round(s.startBar * bar * 10) / 10, end: Math.round(Math.min(length, (s.startBar + s.bars) * bar) * 10) / 10 }))
    .filter((p) => p.end - p.start >= 2);
  const chosen = parts.find((p) => p.i === part) ?? parts[0];
  const busy = Boolean(jobId);
  const stateText = !job ? "Wordt aangemeld…" : job.state === "waiting" ? (job.workerOnline ? (job.position > 0 ? `In de wachtrij (${job.position} voor je)…` : "Bijna aan de beurt…") : "Wacht op de muziekcomputer. Die staat nu niet aan; je opname start zodra hij er is.") : "De AI maakt je opname…";

  return (
    <section className="mm-card" aria-labelledby="mm-ai" data-testid="ai-recording">
      <h2 id="mm-ai">AI-opname <span className="mm-badge">proef</span></h2>
      <p className="mm-note">
        Een lokaal muziekmodel ({status.model}) speelt jouw nummer na als echte audio: stijl, tempo, toonsoort, lengte en opbouw komen van
        jouw nummer, de klank van de AI. Het duurt ongeveer een halve tot één minuut. Dit is een besloten proef: <strong>niet voor commercieel gebruik</strong>.
        De regel ‘jouw beat, jouw gebruik’ hierboven geldt voor je eigen nummer, niet voor deze AI-opname. Je nummer zelf verandert niet. Een opname blijft twee uur op de server en wordt daarna gewist.
      </p>
      {!status.workerOnline && !busy && (
        <p className="mm-note" data-testid="ai-offline">De muziekcomputer staat nu uit. Je kunt een opname aanvragen; die start zodra de computer weer aan staat (binnen twee uur), anders vervalt hij.</p>
      )}
      <div className="mm-actions">
        <button type="button" className="mm-primary" disabled={busy} onClick={() => void start({ kind: "song", song })}>{busy && job?.kind !== "repaint" ? "Bezig…" : done ? "Maak een nieuwe AI-opname" : "Maak een AI-opname"}</button>
      </div>
      {busy && <p className="mm-note" role="status">{stateText}</p>}
      {message && <p className="mm-error" role="alert">{message}</p>}
      {done && (
        <>
          <p className="mm-note"><strong>{done.view.label}</strong>{done.view.kind === "repaint" && done.view.start !== undefined ? ` · alleen ${done.view.start}–${done.view.end} s opnieuw gemaakt` : ""}{done.view.timings?.total ? ` · gemaakt in ${Math.round(done.view.timings.total)} s` : ""}</p>
          <audio controls src={done.url} data-testid="ai-audio" style={{ width: "100%" }} />
          <div className="mm-actions">
            <a href={done.url} download="promptplay-ai-proef.wav" data-testid="ai-wav">Download (WAV, alleen voor de proef)</a>
          </div>
          {parts.length > 0 && (
            <div className="mm-actions" data-testid="ai-repaint">
              <label>Maak opnieuw:{" "}
                <select value={chosen?.i ?? 0} onChange={(e) => setPart(Number(e.target.value))} aria-label="Welk deel opnieuw maken">
                  {parts.map((p) => <option key={p.i} value={p.i}>{p.label} ({p.start}–{p.end} s)</option>)}
                </select>
              </label>
              <label>Hoe:{" "}
                <select value={change} onChange={(e) => setChange(e.target.value as RepaintChange)} aria-label="Hoe dat deel moet veranderen">
                  {REPAINT_CHANGES.map((c) => <option key={c} value={c}>{REPAINT_LABEL[c]}</option>)}
                </select>
              </label>
              <button type="button" className="mm-ghost" disabled={busy || !chosen} onClick={() => chosen && void start({ kind: "repaint", sourceId: done.id, start: chosen.start, end: chosen.end, change })}>Alleen dit deel opnieuw</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
