"use client";

import { useCallback, useEffect, useState } from "react";
import neonEscape from "@/spec/examples/neon-escape.json";
import { locallyValidSpec } from "@/pipeline/local-check";
import { GameView } from "./GameView";

/**
 * Sponsor-pilot preview (not part of the tester flow, not linked from the Studio).
 * One short sponsor message after "Spelen", then the game without interruptions.
 * Replays in the same browser session skip the message. The counters below are a
 * local, per-session test count shown on screen: nothing is sent or stored on the server.
 */

/** Fictional sponsor for the test only. */
export const TEST_SPONSOR = {
  name: "Pixelhoek",
  kind: "gamewinkel",
  line: "Deze game wordt je gratis aangeboden door Pixelhoek, de gamewinkel om de hoek.",
} as const;
export const SPONSOR_SECONDS = 5;
const SEEN_KEY = "pp-sponsor-seen";
const COUNT_KEY = "pp-sponsor-count";

export interface PilotCount { reached: number; started: number; finished: number }
const ZERO: PilotCount = { reached: 0, started: 0, finished: 0 };

function read<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode or storage blocked: the preview still works, the message may show again */
  }
}

type Phase = "start" | "sponsor" | "playing";

/** Parsed once: a new object per render would restart the game on every render. */
const SPEC = locallyValidSpec(neonEscape);

/**
 * CI-only fixed setup: Neon Escape without drones, so a test can survive the full round.
 * Arena, player, lives, timer, win condition and countdown stay exactly as in the game.
 */
export function calmSetup(spec: typeof neonEscape) {
  return { ...spec, events: [], enemies: spec.enemies.map((e) => ({ ...e, count: 0 })) };
}
const CALM = locallyValidSpec(calmSetup(neonEscape));

export function SponsorPreview({ setup = null }: { setup?: "calm" | null }) {
  const spec = setup === "calm" ? CALM : SPEC;
  const [phase, setPhase] = useState<Phase>("start");
  const [left, setLeft] = useState(SPONSOR_SECONDS);
  const [run, setRun] = useState(0);
  const [count, setCount] = useState<PilotCount>(ZERO);

  useEffect(() => setCount(read(COUNT_KEY, ZERO)), []);
  const bump = useCallback((k: keyof PilotCount) => {
    const next = { ...read(COUNT_KEY, ZERO) };
    next[k] += 1;
    write(COUNT_KEY, next);
    setCount(next);
  }, []);

  function play() {
    if (read(SEEN_KEY, false)) {
      setRun((n) => n + 1);
      setPhase("playing");
      return;
    }
    write(SEEN_KEY, true);
    bump("reached");
    setLeft(SPONSOR_SECONDS);
    setPhase("sponsor");
  }

  // One fixed 5-second timer decides when the game starts; the countdown text only displays.
  useEffect(() => {
    if (phase !== "sponsor") return;
    const end = Date.now() + SPONSOR_SECONDS * 1000;
    const tick = setInterval(() => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000))), 250);
    const done = setTimeout(() => {
      setRun((n) => n + 1);
      setPhase("playing");
    }, SPONSOR_SECONDS * 1000);
    return () => {
      clearInterval(tick);
      clearTimeout(done);
    };
  }, [phase]);

  if (!spec) return <main className="studio"><p>Neon Escape kon niet worden geladen.</p></main>;

  return (
    // Bottom padding keeps the docked touch buttons from covering the page end.
    <main className="studio" style={{ paddingBottom: 96 }}>
      <header className="studio-header">
        <p className="muted small">PROMPTPLAY · SPONSORPILOT (PREVIEW){setup === "calm" ? " · QA-OPSTELLING ZONDER DRONES" : ""}</p>
        <h1>{spec.meta.title}</h1>
        <p>{spec.meta.description}</p>
      </header>

      {phase === "start" && (
        <section>
          <button onClick={play} data-testid="sponsor-play">Spelen</button>
        </section>
      )}

      {phase === "sponsor" && (
        <section role="dialog" aria-label="Sponsorboodschap" data-testid="sponsor-message" className="game-over" style={{ position: "static", padding: 24, borderRadius: 16 }}>
          <p className="small" data-testid="sponsor-label" style={{ color: "#fff", fontWeight: 700, letterSpacing: 1 }}>GESPONSORD · fictieve sponsor voor deze test</p>
          <p className="game-over-title">{TEST_SPONSOR.name}</p>
          <p>{TEST_SPONSOR.line}</p>
          <p className="small" style={{ color: "#fff" }}>Daarna speel je zonder reclameonderbrekingen. De game start over {left} s.</p>
        </section>
      )}

      {phase === "playing" && (
        <>
          <GameView key={run} spec={spec} touchControls onRoundStart={() => bump("started")} onRoundEnd={() => bump("finished")} />
          <p><button className="secondary" onClick={() => setPhase("start")}>Terug</button></p>
        </>
      )}

      <aside className="muted small" data-testid="pilot-count" style={{ marginTop: 24 }}>
        Testteller (alleen deze browsersessie): sponsorboodschap bereikt {count.reached} · rondes gestart {count.started} · rondes uitgespeeld {count.finished}
      </aside>
    </main>
  );
}
