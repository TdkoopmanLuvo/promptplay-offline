"use client";

import { useState } from "react";
import neonEscape from "@/spec/examples/neon-escape.json";
import { locallyValidSpec } from "@/pipeline/local-check";
import { GameView } from "./GameView";

/**
 * Public Neon Escape challenge (one fixed game, no invitation code).
 * Runs entirely in the browser: no AI request, no account, no sponsor message,
 * nothing sent to or stored on the server. For this first trial the player
 * confirms being 18 or older before playing; the confirmation is not stored.
 */

/** Parsed once: a new object per render would restart the game on every render. */
const SPEC = locallyValidSpec(neonEscape);

export function NeonChallenge() {
  const [adult, setAdult] = useState(false);
  const [playing, setPlaying] = useState(false);

  if (!SPEC) return <main className="studio"><p>Neon Escape kon niet worden geladen.</p></main>;

  return (
    // Bottom padding keeps the docked touch buttons from covering the page end.
    <main className="studio" style={{ paddingBottom: 96 }}>
      <header className="studio-header">
        <p className="muted small">PROMPTPLAY · CHALLENGE</p>
        <h1 style={playing ? { fontSize: 22, margin: "0 0 8px" } : undefined}>{SPEC.meta.title}</h1>
        {!playing && (
          <>
            <p>{SPEC.meta.description}</p>
            <p className="muted small">Ontwijk de drones en houd het 45 seconden vol. Op je telefoon houd je de knoppen onderaan het scherm ingedrukt.</p>
          </>
        )}
      </header>

      {!playing ? (
        <section data-testid="challenge-start">
          <p>
            <label>
              <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} data-testid="challenge-adult" />{" "}
              Ik ben 18 jaar of ouder / I am 18 or older
            </label>
          </p>
          <button onClick={() => setPlaying(true)} disabled={!adult} data-testid="challenge-play">Spelen</button>
          <p className="muted small">
            Deze challenge maakt geen account aan en slaat niets over jou op. Zie <a href="/privacy">privacy</a>.
          </p>
        </section>
      ) : (
        <GameView spec={SPEC} touchControls />
      )}
    </main>
  );
}
