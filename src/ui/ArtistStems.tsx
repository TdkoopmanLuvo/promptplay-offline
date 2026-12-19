"use client";

import { useState, useSyncExternalStore } from "react";
import { musicPlayer } from "@/music/player";
import { encodeMusic, type MusicSettings } from "@/music/settings";
import { adaptivePackFor, onAdaptivePacks, setAdaptivePack } from "@/music/adaptive";
import { ARTIST_RIGHTS, artistPackFrom, guessBpm, setArtistSource, type ArtistLayer } from "@/music/artist-stems";
import { EngineExport } from "./AiSoundtrack";
import { t } from "@/i18n/lang";

/**
 * "Je eigen nummer": an artist loads their own song (one full mix, or a calm, normal and intense version) and
 * the game plays it as the soundtrack that moves with the round, switching on the beat. Decoded and kept on
 * this device only (src/music/artist-stems.ts).
 */
const SLOTS: { key: ArtistLayer | "fill" | "ending"; nl: string; en: string }[] = [
  { key: "normal", nl: "Volledige mix (nodig)", en: "Full mix (needed)" },
  { key: "calm", nl: "Rustige versie (bijv. alleen gitaar en zang)", en: "Calm version (e.g. only guitar and vocals)" },
  { key: "intense", nl: "Intense versie (bijv. extra drums of solo)", en: "Intense version (e.g. extra drums or a solo)" },
  { key: "fill", nl: "Fill: één maat die op een spelmoment uitkomt", en: "Fill: one bar that lands on a game moment" },
  { key: "ending", nl: "Slot", en: "Ending" },
];

export function ArtistStems({ value, onReady, startOpen = false }: { value: MusicSettings; onReady: () => void; startOpen?: boolean }) {
  const code = encodeMusic(value);
  const pack = useSyncExternalStore(onAdaptivePacks, () => adaptivePackFor(code), () => null);
  const [open, setOpen] = useState(startOpen);
  const [files, setFiles] = useState<Partial<Record<(typeof SLOTS)[number]["key"], File>>>({});
  const [bpm, setBpm] = useState("");
  const [own, setOwn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [notes, setNotes] = useState<string[]>([]);

  if (pack && !pack.artist) return null;

  async function load() {
    setMessage("");
    setNotes([]);
    setBusy(true);
    musicPlayer().unlock();
    try {
      const ctx = musicPlayer().audioContext();
      if (!ctx) throw new Error("no audio");
      const decoded: Partial<Record<ArtistLayer | "fill" | "ending", AudioBuffer>> = {};
      for (const s of SLOTS) {
        const f = files[s.key];
        if (f) decoded[s.key] = await musicPlayer().decode(await f.arrayBuffer());
      }
      const rate = decoded.normal?.sampleRate ?? ctx.sampleRate;
      const tempo = Number(bpm.replace(",", ".")) || (decoded.normal ? guessBpm(decoded.normal.length, rate) ?? NaN : NaN);
      const plan = artistPackFrom(ctx, decoded, tempo);
      if (!plan.ok) { setMessage(plan.message); return; }
      if (!bpm) setBpm(String(tempo));
      const name = files.normal?.name.replace(/\.[a-z0-9]+$/i, "") ?? "";
      setArtistSource(code, { files, bpm: tempo });
      setAdaptivePack(code, { buffers: plan.buffers, accents: plan.accents, bpm: tempo, bars: plan.bars, label: t(`Eigen muziek: ${name}`, `Own music: ${name}`), artist: true });
      setNotes(plan.notes);
      onReady();
    } catch {
      setMessage(t("Een bestand kon niet worden gelezen. Gebruik WAV, MP3 of M4A.", "A file could not be read. Use WAV, MP3 or M4A."));
    } finally { setBusy(false); }
  }

  if (pack) {
    return (
      <div className="notes" data-testid="artist-stems-ready">
        <p className="small"><strong>{pack.label}</strong> · {pack.bars} {t("maten", "bars")}, {pack.bpm} BPM{pack.accents?.fill ? t(", met fill", ", with fill") : ""}{pack.accents?.ending ? t(", met slot", ", with ending") : ""}.</p>
        {notes.length > 0 && <ul className="muted small">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <p className="muted small">{t("Alleen op dit apparaat: niets is geüpload en een live-kamer hoort de gewone soundtrack.", "Only on this device: nothing was uploaded and a live room hears the normal soundtrack.")}</p>
        <div className="row">
          <button type="button" className="secondary" onClick={() => { setArtistSource(code, null); setAdaptivePack(code, null); }}>{t("Gebruik de gewone soundtrack", "Use the normal soundtrack")}</button>
        </div>
        <EngineExport pack={pack} rights={ARTIST_RIGHTS} />
      </div>
    );
  }

  return (
    <div className="notes" data-testid="artist-stems">
      {!open ? (
        <button type="button" className="secondary" data-testid="artist-stems-open" onClick={() => setOpen(true)}>{t("Gebruik je eigen nummer", "Use your own song")}</button>
      ) : (
        <>
          <p className="small"><strong>{t("Je eigen nummer als soundtrack die meebeweegt", "Your own song as a soundtrack that moves with the game")}</strong></p>
          <p className="muted small">{t("Exporteer uit je eigen project hetzelfde stuk van je nummer, beginnend op de eerste tel van een maat. Eén volledige mix is genoeg; met een rustige en een intense versie wisselt de game op de tel tussen de drie. Je bestanden blijven op dit apparaat.", "Export the same part of your song from your own project, starting on the first beat of a bar. One full mix is enough; with a calm and an intense version the game switches between the three on the beat. Your files stay on this device.")}</p>
          {SLOTS.map((s) => (
            <label key={s.key} className="row small">
              <span>{t(s.nl, s.en)}</span>
              <input type="file" accept="audio/*" data-testid={`artist-file-${s.key}`} onChange={(e) => { const f = e.target.files?.[0]; setFiles((p) => { const n = { ...p }; if (f) n[s.key] = f; else delete n[s.key]; return n; }); }} />
            </label>
          ))}
          <label className="row small">
            <span>{t("Tempo (BPM)", "Tempo (BPM)")}</span>
            <input type="text" inputMode="decimal" data-testid="artist-bpm" value={bpm} placeholder={t("bijv. 120; leeg = schatten", "e.g. 120; empty = guess")} onChange={(e) => setBpm(e.target.value)} />
          </label>
          <label className="row small">
            <input type="checkbox" data-testid="artist-own" checked={own} onChange={(e) => setOwn(e.target.checked)} />
            {t("Dit is mijn eigen muziek, of ik heb toestemming om hem zo te gebruiken.", "This is my own music, or I have permission to use it this way.")}
          </label>
          <div className="row">
            <button type="button" data-testid="artist-load" disabled={busy || !files.normal || !own} onClick={() => void load()}>{busy ? t("Laden…", "Loading…") : t("Zet in de game", "Put it in the game")}</button>
          </div>
          {message && <p className="muted small" role="alert">{message}</p>}
        </>
      )}
    </div>
  );
}
