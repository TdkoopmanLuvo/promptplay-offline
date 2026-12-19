"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { FLIP_LABEL, FLIP_MAX_SEC, FLIP_MIN_SEC, FLIP_STYLES, type FlipStyle } from "@/music/flip";
import type { FlipResult } from "@/music/flip-render";
import { checkFile } from "@/music/mix";

const NOTE = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/**
 * Flip (8 Dec 2026, proef): a maker's own riff in a new rhythm. Pick a recording (gitaar, keys, zang), pick a
 * style, and PromptPlay puts a beat, bass and chords under it, in the riff's key and locked to its bars. All in
 * the browser: the riff never leaves the device.
 */
export function MusicFlip() {
  const [rights, setRights] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [samples, setSamples] = useState<Float32Array | null>(null);
  const [style, setStyle] = useState<FlipStyle>("dance");
  const [tempo, setTempo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<FlipResult | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const seed = useRef(1);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  async function onFile(f: File | undefined) {
    if (!f) return;
    const err = checkFile(f);
    if (err) { setError(err); return; }
    setError(""); setResult(null); setFile(f); setSamples(null); setBusy(true);
    try {
      const { decodeRiff, FLIP_RATE } = await import("@/music/flip-render");
      const x = await decodeRiff(f);
      if (x.length / FLIP_RATE < FLIP_MIN_SEC) { setError(`Je opname is korter dan ${FLIP_MIN_SEC} seconden.`); setFile(null); return; }
      setSamples(x);
    } catch {
      setError("Dit bestand kon niet worden gelezen. Probeer WAV, MP3 of M4A.");
      setFile(null);
    } finally { setBusy(false); }
  }

  async function flip(again = false) {
    if (!samples) return;
    if (again) seed.current += 1;
    setBusy(true); setError("");
    try {
      const { makeFlip } = await import("@/music/flip-render");
      const t = Number(tempo.replace(",", "."));
      const r = await makeFlip(samples, style, { tempo: Number.isFinite(t) && t >= 50 && t <= 200 ? t : null, seed: seed.current });
      setResult(r);
      setUrl((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(r.wav); });
    } catch {
      setError("De flip lukte niet. Probeer een andere opname of stijl.");
    } finally { setBusy(false); }
  }

  return (
    <main className="page studio" data-testid="flip">
      <header className="studio-top"><p className="eyebrow">promptplay · proef</p></header>
      <section className="create">
        <h1>Flip je riff</h1>
        <p className="lede">Jouw riff, een nieuw ritme. Kies een eigen opname van gitaar, keys of zang, kies een stijl, en PromptPlay zet er een beat, bas en akkoorden onder, in jouw toonsoort en precies op de maat.</p>
        <p className="muted small">Je opname blijft op je eigen apparaat; er gaat niets naar PromptPlay. Er wordt {FLIP_MAX_SEC} seconden van gebruikt.</p>

        <p><label><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} data-testid="flip-rights" /> Dit is mijn eigen opname, of ik heb toestemming van wie erop speelt. Geen stukken van andermans nummers.</label></p>
        <p>
          <label className={`button ${!rights || busy ? "disabled" : ""}`}>
            {file ? `Andere opname (nu: ${file.name.slice(0, 30)})` : "Kies je riff"}
            <input type="file" accept="audio/*" hidden disabled={!rights || busy} onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} data-testid="flip-file" />
          </label>
        </p>

        <fieldset className="flip-styles" disabled={!samples || busy}>
          <legend>Stijl</legend>
          {FLIP_STYLES.map((s) => (
            <label key={s} className={`chip ${style === s ? "on" : ""}`}>
              <input type="radio" name="flip-style" value={s} checked={style === s} onChange={() => setStyle(s)} /> {FLIP_LABEL[s]}
            </label>
          ))}
        </fieldset>
        <p className="small">
          <label>Tempo van je riff (BPM), als je dat weet: <input inputMode="decimal" size={5} value={tempo} onChange={(e) => setTempo(e.target.value)} placeholder="auto" data-testid="flip-tempo" /></label>
        </p>
        <p className="row">
          <button type="button" className="primary" disabled={!samples || busy} onClick={() => void flip()} data-testid="flip-go">{busy ? "Bezig…" : "Maak de flip"}</button>
          {result && <button type="button" className="ghost" disabled={busy} onClick={() => void flip(true)}>Andere variant</button>}
        </p>
        {error && <p className="notice" role="alert">{error}</p>}

        {result && url && (
          <div className="notice" data-testid="flip-result">
            <p><b>{FLIP_LABEL[result.plan.style]}</b> · {result.plan.bpm} BPM · {NOTE[result.plan.root]} {result.plan.color === "dark" ? "mineur" : "majeur"} · {Math.round(result.seconds)} s</p>
            <p className="muted small">
              {result.riff.bpm === null
                ? `Geen duidelijke beat gevonden: je riff is passend gemaakt op ${result.plan.riffBars} ${result.plan.riffBars === 1 ? "maat" : "maten"}. Klopt het niet? Vul het tempo in en probeer opnieuw.`
                : `Je riff: ${result.riff.bpm} BPM, ${result.plan.riffBars} ${result.plan.riffBars === 1 ? "maat" : "maten"} per herhaling${Math.abs(result.plan.stretch - 1) > 0.01 ? `, ${result.plan.stretch > 1 ? "vertraagd" : "versneld"} met ${Math.round(Math.abs(1 / result.plan.stretch - 1) * 100)}%` : ""}.`}
            </p>
            <audio controls src={url} data-testid="flip-audio" />
            <p><a className="button" href={url} download={`flip-${result.plan.style}-${result.plan.bpm}bpm.wav`}>Download WAV</a></p>
          </div>
        )}
        <p className="muted small"><Link href="/music">Muziek maken</Link> · <Link href="/music/mix">Mix met eigen opnames</Link></p>
      </section>
    </main>
  );
}
