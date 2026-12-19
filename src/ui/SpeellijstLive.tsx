"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LIVE_AUTO_MS, LIVE_BOARD_MS, LIVE_CHART_MS, liveLink, points, startIndex, stepIndex } from "./speellijst-live";

export interface LiveEntry { place: number; id: string; title: string; artist: string; plays: number; songTitle: string | null }
interface BoardRow { name: string; points: number; level: number }

/**
 * The big-screen view of De Speellijst, for a live stream. One game at a time: its place, title and artist, the
 * link viewers type to play along on their phone, and its ranking, which updates every few seconds while they
 * play. ← and → (or the buttons) switch games; "Auto" moves on by itself. Only public data is shown: the chart,
 * and the made-up names on the ranking.
 */
export function SpeellijstLive({ week, entries, initial }: { week: string; entries: LiveEntry[]; initial: string | null }) {
  const router = useRouter();
  const [index, setIndex] = useState(() => startIndex(entries.map((e) => e.id), initial));
  const [auto, setAuto] = useState(false);
  const [board, setBoard] = useState<BoardRow[] | null>(null);
  const [rankable, setRankable] = useState(true);
  const [origin, setOrigin] = useState("play.getluvo.nl");
  const game = entries[Math.min(index, Math.max(0, entries.length - 1))];

  useEffect(() => { setOrigin(window.location.host); }, []);
  const go = useCallback((delta: number) => setIndex((i) => stepIndex(i, delta, entries.length)), [entries.length]);

  // Keys for whoever runs the stream: ← → switch, A toggles auto.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key.toLowerCase() === "a") setAuto((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  useEffect(() => {
    if (!auto || entries.length < 2) return;
    const t = setInterval(() => go(1), LIVE_AUTO_MS);
    return () => clearInterval(t);
  }, [auto, go, entries.length]);

  // The chart (places, plays) refreshes now and then; the ranking of the game on screen every few seconds.
  useEffect(() => {
    const t = setInterval(() => router.refresh(), LIVE_CHART_MS);
    return () => clearInterval(t);
  }, [router]);
  const gameId = game?.id ?? null;
  useEffect(() => {
    if (!gameId) return;
    let stop = false;
    setBoard(null);
    const load = () => fetch(`/api/fan-public/${encodeURIComponent(gameId)}/board`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : r.status === 404 ? { rankable: false } : null))
      .then((d: { rankable?: boolean; board?: BoardRow[] } | null) => {
        if (stop || !d) return;
        setRankable(d.rankable !== false);
        setBoard(Array.isArray(d.board) ? d.board : []);
      })
      .catch(() => { /* keep the last ranking on screen */ });
    void load();
    const t = setInterval(load, LIVE_BOARD_MS);
    return () => { stop = true; clearInterval(t); };
  }, [gameId]);

  if (!game) {
    return (
      <main className="live" data-testid="live-empty">
        <p className="live-brand">PromptPlay · De Speellijst LIVE</p>
        <h1 className="live-title">Deze week is er nog niet gespeeld.</h1>
        <p className="live-sub">Maak een game van je nummer op {origin}/maak</p>
      </main>
    );
  }

  return (
    <main className="live" data-testid="live">
      <header className="live-head">
        <span className="live-brand">PromptPlay · De Speellijst LIVE</span>
        <span className="live-week">{week.replace("-W", " · week ")}</span>
      </header>
      <section className="live-main">
        <div className="live-now">
          <p className="live-place" data-testid="live-place">#{game.place}</p>
          <h1 className="live-title" data-testid="live-title">{game.songTitle ?? game.title}</h1>
          <p className="live-sub">{game.artist} · {game.plays} keer gespeeld deze week</p>
          <div className="live-join">
            <p>Speel mee op je telefoon</p>
            <p className="live-link" data-testid="live-link">{liveLink(origin, game.id)}</p>
            <p className="live-small">Gratis, zonder account. Haal punten en kom op de ranglijst.</p>
          </div>
        </div>
        <aside className="live-board" data-testid="live-board">
          <h2>Ranglijst</h2>
          {!rankable ? <p className="live-small">Deze game heeft geen ranglijst.</p>
            : board === null ? <p className="live-small">Laden…</p>
            : board.length === 0 ? <p className="live-small">Nog niemand. Jij bent de eerste!</p>
            : (
              <ol>
                {board.slice(0, 8).map((r, i) => (
                  <li key={`${r.name}-${i}`}><span>{r.name}</span><b>{points(r.points)}</b><small>lvl {r.level}</small></li>
                ))}
              </ol>
            )}
        </aside>
      </section>
      <footer className="live-foot">
        <ol className="live-top">
          {entries.map((e, i) => (
            <li key={e.id} className={i === index ? "on" : ""}><button type="button" onClick={() => setIndex(i)}>{e.place}. {e.songTitle ?? e.title}</button></li>
          ))}
        </ol>
        <span className="live-controls">
          <button type="button" onClick={() => go(-1)} aria-label="Vorige">←</button>
          <button type="button" onClick={() => go(1)} aria-label="Volgende">→</button>
          <button type="button" onClick={() => setAuto((v) => !v)} aria-pressed={auto}>{auto ? "Auto aan" : "Auto uit"}</button>
        </span>
      </footer>
    </main>
  );
}
