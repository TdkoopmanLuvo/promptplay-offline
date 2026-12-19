"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  buildEpisode, episodesAvailable, heroNameProblem, HERO_KINDS, newSeries, nextEpisodeAt, parseSeries, POWERS, SIDEKICKS, WORLDS,
  type Hero, type Scene, type Series,
} from "@/story/story";

/** Wekelijkse verhalen: a hero of your own and a new episode every week (src/story/story.ts). Kept on this device only. */
const STORAGE_KEY = "pp_story_series_v1";

const SKY: Record<Hero["world"], [string, string, string]> = {
  ruimte: ["#0b1030", "#2a1f5c", "#3b3b55"],
  jungle: ["#1f6b3a", "#9ad66b", "#3f7a2a"],
  onderwater: ["#0b4f7a", "#3fb4d9", "#d8c48a"],
  wolkenstad: ["#7fb6ff", "#e6f0ff", "#ffffff"],
  ijsland: ["#a9d8ff", "#f3fbff", "#e8f4ff"],
  snoepbos: ["#ff9ad5", "#ffe1f3", "#b86bff"],
};

function SceneArt({ scene, hero }: { scene: Scene; hero: Hero }) {
  const [top, bottom, ground] = SKY[scene.world];
  const id = `sky-${scene.world}`;
  return (
    <svg viewBox="0 0 320 180" role="img" aria-label={`${hero.name} ${scene.mood === "feest" ? "viert feest" : scene.mood === "spannend" ? "beleeft iets spannends" : "is in de buurt"}`} className="st-scene">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={top} />
          <stop offset="1" stopColor={bottom} />
        </linearGradient>
      </defs>
      <rect width="320" height="180" fill={`url(#${id})`} />
      {scene.world === "ruimte" && [20, 70, 130, 200, 260, 300].map((x, i) => <circle key={x} cx={x} cy={20 + (i * 37) % 80} r="2" fill="#fff" />)}
      <ellipse cx="160" cy="185" rx="220" ry="45" fill={ground} />
      <g transform="translate(140 92)">
        <circle r="26" fill="#ffd45c" stroke="#222" strokeWidth="2" />
        <circle cx="-9" cy="-5" r="3" fill="#222" />
        <circle cx="9" cy="-5" r="3" fill="#222" />
        <path d={scene.mood === "spannend" ? "M -8 10 Q 0 4 8 10" : "M -10 7 Q 0 16 10 7"} stroke="#222" strokeWidth="2.5" fill="none" />
        <text y="50" textAnchor="middle" fontSize="14" fontWeight="800" fill="#fff" stroke="#222" strokeWidth="3" paintOrder="stroke">{hero.name}</text>
      </g>
      {scene.showSidekick && <circle cx="200" cy="118" r="12" fill="#8fd3ff" stroke="#222" strokeWidth="2" />}
      {scene.mood === "feest" && [40, 90, 230, 280, 60, 250].map((x, i) => <rect key={`${x}-${i}`} x={x} y={18 + (i * 23) % 60} width="7" height="7" fill={["#ff5c8a", "#ffd45c", "#5cffb0"][i % 3]} transform={`rotate(${i * 30} ${x} 30)`} />)}
    </svg>
  );
}

function HeroForm({ onDone }: { onDone: (hero: Hero) => void }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Hero["kind"]>("kat");
  const [power, setPower] = useState<Hero["power"]>("vliegen");
  const [sidekick, setSidekick] = useState<Hero["sidekick"]>("een pratende uil");
  const [world, setWorld] = useState<Hero["world"]>("ruimte");
  const [error, setError] = useState<string | null>(null);
  const chips = <T extends string,>(label: string, values: readonly T[], value: T, set: (v: T) => void) => (
    <fieldset className="st-field">
      <legend>{label}</legend>
      <div className="st-chips">
        {values.map((v) => <button key={v} type="button" className="st-chip" aria-pressed={v === value} onClick={() => set(v)}>{v}</button>)}
      </div>
    </fieldset>
  );
  return (
    <form
      className="st-card"
      onSubmit={(e) => {
        e.preventDefault();
        const problem = heroNameProblem(name);
        if (problem) { setError(problem); return; }
        onDone({ name: name.normalize("NFKC").trim(), kind, power, sidekick, world });
      }}
    >
      <h2>Maak je held</h2>
      <label className="st-field">
        <span>Hoe heet je held?</span>
        <input value={name} maxLength={20} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder="Bijvoorbeeld Pip" autoComplete="off" data-testid="hero-name" />
      </label>
      <p className="st-hint">Gebruik een verzonnen naam, niet je eigen naam.</p>
      {chips("Wat voor held?", HERO_KINDS, kind, setKind)}
      {chips("Superkracht", POWERS, power, setPower)}
      {chips("Maatje", SIDEKICKS, sidekick, setSidekick)}
      {chips("Waar woont je held?", WORLDS, world, setWorld)}
      {error && <p className="st-error" role="alert">{error}</p>}
      <button type="submit" className="st-primary" data-testid="hero-start">Start mijn serie</button>
    </form>
  );
}

export function Stories() {
  const [series, setSeries] = useState<Series | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(0);
  const [reading, setReading] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [storageOk, setStorageOk] = useState(true);

  useEffect(() => {
    try { setSeries(parseSeries(window.localStorage.getItem(STORAGE_KEY))); } catch { setStorageOk(false); }
    setNow(Date.now());
    setLoaded(true);
  }, []);

  const save = (s: Series | null) => {
    setSeries(s);
    try {
      if (s) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch { setStorageOk(false); }
  };

  const available = series ? episodesAvailable(series, now) : 0;
  const episode = useMemo(() => (series && reading ? buildEpisode(series.hero, reading, series.choices) : null), [series, reading]);

  if (!loaded) return <main className="page stories"><p>Even laden…</p></main>;

  return (
    <main className="page stories">
      <header className="st-top">
        <p className="eyebrow"><Link href="/" prefetch={false}>PromptPlay games</Link> · <Link href="/music" prefetch={false}>Muziek maken</Link> · <strong>Verhalen</strong></p>
        <h1>Wekelijkse verhalen</h1>
        <p className="st-lede">Bedenk een held. Elke week verschijnt er een nieuwe aflevering, en jij kiest hoe het verdergaat.</p>
        {!storageOk && <p className="st-error">Deze browser bewaart niets. Je serie verdwijnt als je de pagina sluit.</p>}
      </header>

      {!series && <HeroForm onDone={(hero) => { const s = newSeries(hero, Date.now()); save(s); setNow(Date.now()); setReading(1); setPage(0); }} />}

      {series && !episode && (
        <section className="st-card">
          <h2>De serie van {series.hero.name}</h2>
          <SceneArt hero={series.hero} scene={{ world: series.hero.world, mood: "rustig", showSidekick: true }} />
          <ol className="st-list">
            {Array.from({ length: available }, (_, i) => i + 1).map((n) => (
              <li key={n}>
                <button type="button" className="st-link" onClick={() => { setReading(n); setPage(0); }}>{buildEpisode(series.hero, n, series.choices).title}</button>
                {n === available && n > series.choices.length && <span className="st-new"> nieuw</span>}
              </li>
            ))}
          </ol>
          {available <= series.choices.length && (
            <p className="st-hint">De volgende aflevering verschijnt op {new Date(nextEpisodeAt(series)).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" })}.</p>
          )}
          <details className="st-reset">
            <summary>Opnieuw beginnen met een andere held</summary>
            <button type="button" className="st-ghost" onClick={() => { save(null); setReading(null); }}>Ja, wis deze serie</button>
          </details>
        </section>
      )}

      {series && episode && (
        <article className="st-card" aria-live="polite">
          <h2>{episode.title}</h2>
          <SceneArt hero={series.hero} scene={episode.pages[page]!.scene} />
          <p className="st-text" data-testid="story-page">{episode.pages[page]!.text}</p>
          <p className="st-count">Bladzijde {page + 1} van {episode.pages.length}</p>
          <div className="st-actions">
            {page > 0 && <button type="button" className="st-ghost" onClick={() => setPage(page - 1)}>Terug</button>}
            {page < episode.pages.length - 1 && <button type="button" className="st-primary" onClick={() => setPage(page + 1)} data-testid="story-next">Verder</button>}
          </div>
          {page === episode.pages.length - 1 && (
            <div className="st-choice">
              <p><strong>{episode.choice.question}</strong></p>
              {series.choices.length >= episode.number ? (
                <p>Je koos: {series.choices[episode.number - 1] === "a" ? episode.choice.a : episode.choice.b}</p>
              ) : (
                <div className="st-actions">
                  {(["a", "b"] as const).map((c) => (
                    <button key={c} type="button" className="st-primary" data-testid={`choice-${c}`} onClick={() => { save({ ...series, choices: [...series.choices, c] }); setNow(Date.now()); }}>
                      {c === "a" ? episode.choice.a : episode.choice.b}
                    </button>
                  ))}
                </div>
              )}
              <p className="st-more">
                <Link href={`/music#idee=${encodeURIComponent(episode.songIdea)}`} prefetch={false}>Maak het lied van dit avontuur</Link>
                {" · "}
                <Link href="/" prefetch={false}>Maak er een game van</Link>
              </p>
              <button type="button" className="st-ghost" onClick={() => setReading(null)}>Naar alle afleveringen</button>
            </div>
          )}
        </article>
      )}
    </main>
  );
}
