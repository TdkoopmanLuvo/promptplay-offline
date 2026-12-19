/// <reference types="vite/client" />
import { useMemo, useState } from "react";
import { GameView, type RoundResult } from "@/ui/GameView";
import { prefersTouchControls } from "@/ui/touch";
import { GameSpecSchema, type GameSpec } from "@/spec/schema";
import { musicFromDescription, parseMusic, type MusicSettings, type MusicStyle } from "@/music/settings";
import { t, type Lang } from "@/i18n/lang";
import { BRAND } from "./brand";

/**
 * Vloer Valt: ten levels whose design comes from PromptPlay's own local AI (see design.ai.ts and levels/).
 * Everything runs in the browser. Only progress (unlocked level, best points) is kept, in this browser's
 * localStorage; nothing is sent anywhere.
 */
const specFiles = import.meta.glob<GameSpec>("./levels/[0-9][0-9].json", { eager: true, import: "default" });
const musicFiles = import.meta.glob<unknown>("./levels/[0-9][0-9].music.json", { eager: true, import: "default" });
const STYLES: MusicStyle[] = ["synthwave", "chiptune", "dance", "techno", "dnb", "synthwave", "chiptune", "dance", "techno", "dnb"];

interface Level { n: number; spec: GameSpec; music: MusicSettings }
const LEVELS: Level[] = Object.keys(specFiles).sort().map((path, i) => {
  const spec = GameSpecSchema.parse(specFiles[path]);
  const n = i + 1; // levels are numbered in file order, so a missing file leaves no gap
  const ai = parseMusic(musicFiles[path.replace(".json", ".music.json")]);
  return { n, spec, music: ai ?? musicFromDescription(STYLES[i % STYLES.length]!, spec.meta.description) };
});

interface Progress { unlocked: number; best: Record<number, number> }
const KEY = BRAND.storageKey;
const load = (): Progress => {
  try { const p = JSON.parse(localStorage.getItem(KEY) ?? "") as Progress; if (p && typeof p.unlocked === "number") return p; } catch { /* nothing kept yet */ }
  return { unlocked: 1, best: {} };
};
const save = (p: Progress) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: progress lasts this visit */ } };

export function App({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  const [progress, setProgress] = useState<Progress>(load);
  // Always open on the start screen: one click on "Play" gives the game frame focus, so level 1 starts
  // running instead of opening on the pause screen (inside a portal iframe the page has no focus yet).
  const [level, setLevel] = useState<number | null>(null);
  const [run, setRun] = useState(0);
  const [result, setResult] = useState<{ level: number; r: RoundResult; record: boolean } | null>(null);
  const touch = useMemo(() => prefersTouchControls(typeof window === "undefined" ? undefined : window), []);
  const total = Object.values(progress.best).reduce((a, b) => a + b, 0);
  const current = LEVELS.find((l) => l.n === level) ?? null;

  const start = (n: number) => { setResult(null); setLevel(n); setRun((r) => r + 1); };
  const ended = (r: RoundResult) => {
    if (level === null) return;
    const points = r.arcade?.points ?? r.score;
    const passedIt = r.arcade?.passed ?? r.won;
    const record = points > (progress.best[level] ?? 0);
    const next: Progress = {
      unlocked: passedIt ? Math.max(progress.unlocked, Math.min(LEVELS.length, level + 1)) : progress.unlocked,
      best: record ? { ...progress.best, [level]: points } : progress.best,
    };
    setProgress(next); save(next);
    setResult({ level, r, record });
  };

  return (
    <main className="vv">
      <header className="vv-head">
        <h1>{t(BRAND.title.nl, BRAND.title.en)}</h1>
        <button className="vv-lang" onClick={() => setLang(lang === "nl" ? "en" : "nl")} aria-label={t("Switch to English", "Nederlands")}>{lang === "nl" ? "EN" : "NL"}</button>
      </header>

      {current && (
        <section className="vv-play">
          <p className="vv-levelbar">{t(`Level ${current.n} van ${LEVELS.length}`, `Level ${current.n} of ${LEVELS.length}`)} · <button className="vv-link" onClick={() => { setLevel(null); setResult(null); }}>{t("Menu", "Menu")}</button></p>
          <GameView key={`${run}-${current.n}`} spec={current.spec} music={current.music} palette={BRAND.palette} touchControls={touch} revealArenaOnTouch arcade={{ level: current.n, onContinue: (r) => {
            if ((r.arcade?.passed ?? r.won) && current.n < LEVELS.length) start(current.n + 1);
            else document.getElementById("vv-result")?.scrollIntoView({ behavior: "smooth", block: "center" });
          } }} onRoundEnd={ended} />
          {result && result.level === current.n && (
            <div className="vv-result" id="vv-result" role="status">
              <p className="vv-points">{result.r.arcade?.points ?? result.r.score} {t("punten", "points")}{result.record ? t(" · nieuw record!", " · new best!") : ""}</p>
              <p>{(result.r.arcade?.passed ?? result.r.won) ? (current.n === LEVELS.length ? t(`Je hebt alle ${LEVELS.length} levels gehaald!`, `You cleared all ${LEVELS.length} levels!`) : t("Level gehaald!", "Level passed!")) : t("Net niet. Nog een keer?", "So close. Try again?")}</p>
              <div className="vv-actions">
                <button onClick={() => start(current.n)}>{t("Opnieuw", "Retry")}</button>
                {(result.r.arcade?.passed ?? result.r.won) && current.n < LEVELS.length && <button className="vv-primary" onClick={() => start(current.n + 1)}>{t("Volgend level", "Next level")}</button>}
              </div>
            </div>
          )}
        </section>
      )}

      {!current && (
        <section className="vv-menu">
          <p className="vv-lead">{t(BRAND.lead.nl, BRAND.lead.en)}</p>
          <p className="vv-controls">{touch ? t("Besturen: de knoppen op het scherm.", "Controls: the on-screen buttons.") : t("Besturen: WASD of pijltjes · Q = sprint · E = springen", "Controls: WASD or arrow keys · Q = dash · E = jump")}</p>
          <button className="vv-primary vv-big" onClick={() => start(Math.min(progress.unlocked, LEVELS.length))}>{progress.unlocked > 1 ? t(`Verder met level ${progress.unlocked}`, `Continue level ${progress.unlocked}`) : t("Speel", "Play")}</button>
          <ol className="vv-levels">
            {LEVELS.map((l) => {
              const open = l.n <= progress.unlocked;
              return (
                <li key={l.n}>
                  <button disabled={!open} onClick={() => start(l.n)} aria-label={open ? t(`Speel level ${l.n}`, `Play level ${l.n}`) : t(`Level ${l.n} nog dicht`, `Level ${l.n} locked`)}>
                    <span className="vv-n">{l.n}</span>
                    <span className="vv-best">{open ? (progress.best[l.n] ? `${progress.best[l.n]}` : t("open", "open")) : t("dicht", "locked")}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {total > 0 && <p className="vv-total">{t(`Totaal: ${total} punten`, `Total: ${total} points`)}</p>}
          {BRAND.cta && <p><a className="vv-cta" href={BRAND.cta.href} target="_blank" rel="noopener">{t(BRAND.cta.nl, BRAND.cta.en)}</a></p>}
          <p className="vv-small">{t(BRAND.footer.nl, BRAND.footer.en)}
            {/* Portals such as CrazyGames forbid links to other platforms: build with VITE_VV_PORTAL=1 to leave it out. */}
            {import.meta.env.VITE_VV_PORTAL !== "1" && BRAND.id === "promptplay" && <> <a href="https://play.getluvo.nl" target="_blank" rel="noopener">PromptPlay</a></>}</p>
        </section>
      )}
    </main>
  );
}
