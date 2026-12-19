"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { GameSpec } from "@/spec/schema";
import { runGameRequest, type GameResult, type ProgressStage } from "./api";
import { GameRules } from "./GameRules";
import { BotTest } from "./BotTest";
import { GameView } from "./GameView";
import { prefersTouchControls } from "./touch";
import { changeIdeas } from "./change-ideas";
import { LangSwitch } from "@/i18n/LangRoot";
import {
  archive,
  canRedo,
  canUndo,
  current,
  emptyHistory,
  loadHistory,
  loadSaved,
  push,
  redo,
  reopen,
  reset,
  saveHistory,
  saveSaved,
  undo,
  withMusic,
  type History,
  type SavedGame,
} from "./history";
import { HowToPlay } from "./HowToPlay";
import { goalText } from "@/spec/describe";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { locallyValidSpec } from "@/pipeline/local-check";
import { GameChoice } from "./GameChoice";
import { shareCode } from "./share-game";
import { createLiveRoom } from "./create-live-room";
import { gameChoiceFor, gameReferencesFor } from "./game-choice";
import { MusicPicker } from "./MusicPicker";
import { FanPublish } from "./FanPublish";
import { useYouth } from "./youth";
import { GAME_PRESETS, MUSIC_PRESETS, musicPresetHref, type GamePreset } from "./quick-start";
import { musicPlayer } from "@/music/player";
import { encodeMusic, type MusicSettings } from "@/music/settings";
import { unsupportedRequest } from "@/pipeline/scope";
import { gameEditFor } from "@/pipeline/game-edits";
import { exampleFromHash, type StartExample } from "./start-examples";
import { errorHelp, SAYS_IT_ALREADY, WAITS } from "./error-help";

/** Offline badge: the server reports offline mode in /api/health (see src/offline.ts). */
function useOfflineMode(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: unknown) => { if (alive && d && typeof d === "object" && "offline" in d && d.offline === true) setOffline(true); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return offline;
}
import { lang, t } from "@/i18n/lang";

/**
 * Mechanics PromptPlay does not have are named before anything is sent (the server checks the same again).
 * Such a request then costs no AI time and does not count towards the limit.
 */
function scopeStop(text: string, mode: "create" | "modify"): { message: string; suggestion?: string } | null {
  if (mode === "modify" && gameEditFor(text)) return null;
  const stop = unsupportedRequest(text, mode);
  return stop ? { message: stop.message, ...(stop.suggestion ? { suggestion: stop.suggestion } : {}) } : null;
}

// These are whole-request supported routes. Gameplay is validated and playtested by the pipeline.
const EXAMPLE_IDEAS_NL = [
  "Een muntenspel voor één speler, zonder vijanden. Verzamel zoveel mogelijk munten in 60 seconden.",
  "Een muntenrace tegen 2 bots. Wie in 1 minuut de meeste munten heeft, wint. Voeg vallende blokken om te ontwijken en snelheids- en schildbonussen toe.",
  "Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden met schilden.",
  "Maak een spel waarin ik robots wegzap en 45 seconden overleef met schilden.",
];
/** The same four routes in English (tests/ui/english-studio.test.ts checks they take the exact routes). */
export const EXAMPLE_IDEAS_EN = [
  "A one-player coin collection game, no enemies. Most coins in 60 seconds wins.",
  "A coin race against 2 bots. Most coins in 1 minute wins. Add falling blocks to dodge and speed and shield pickups.",
  "Make a game where I dodge falling blocks for 60 seconds with shields.",
  "Make a game where I zap robots and survive for 45 seconds with shields.",
];
const exampleIdeas = () => (lang() === "en" ? EXAMPLE_IDEAS_EN : EXAMPLE_IDEAS_NL);


const STEPS: { stage: ProgressStage; readonly label: string }[] = [
  { stage: "checking_request", get label() { return t("Je idee lezen en controleren", "Reading and checking your idea"); } },
  { stage: "generating", get label() { return t("De spelregels maken", "Making the rules"); } },
  { stage: "validating", get label() { return t("De game controleren", "Checking the game"); } },
  { stage: "testing", get label() { return t("De game testspelen", "Test-playing the game"); } },
  { stage: "done", get label() { return t("Klaar om te spelen", "Ready to play"); } },
];

/**
 * Progress bar position (0–100) from the pipeline stage and the time spent so far. Each stage has a band;
 * inside "generating", the slow AI step, the bar keeps creeping towards the end of its band so a long wait
 * never looks frozen, but it never claims the next stage before the server reports it. A repair round
 * starts the band again a little further on. Only "done" reaches 100.
 */
const BANDS: Partial<Record<ProgressStage, [number, number]>> = {
  checking_request: [2, 12],
  generating: [12, 72],
  validating: [72, 84],
  testing: [84, 97],
};
export function progressPercent(stage: ProgressStage | "waiting", elapsedSec: number, attempt = 1): number {
  if (stage === "done") return 100;
  const band = stage === "waiting" ? undefined : BANDS[stage];
  if (!band) return 0;
  const [from, to] = band;
  const start = stage === "generating" ? Math.min(from + (attempt - 1) * 8, to - 10) : from;
  // Half of the remaining band per ~60 s: always moving, never reaching the end.
  const share = 1 - Math.pow(0.5, Math.max(0, elapsedSec) / 60);
  return Math.round(start + (to - start) * share);
}

interface Working {
  mode: "create" | "modify";
  stage: ProgressStage;
  attempt: number;
}

function Progress({ working, onCancel }: { working: Working; onCancel: () => void }) {
  const startedAt = useRef(Date.now());
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const effective = working.stage === "repairing" ? "generating" : working.stage;
  const activeIndex = STEPS.findIndex((s) => s.stage === effective);
  // The bar never moves back, also not when a repair round returns to "generating".
  const highest = useRef(0);
  highest.current = Math.max(highest.current, progressPercent(effective, elapsed, working.attempt));
  const percent = highest.current;
  return (
    <div className="progress" role="status" aria-live="polite">
      <p className="progress-note">{working.stage === "waiting" ? t("De lokale AI is bezig met een ander verzoek. Jouw verzoek wacht op zijn beurt. Laat deze pagina open, of stop met wachten.", "The local AI is busy with another request. Yours is waiting for its turn. Keep this page open, or stop waiting.") : `${working.mode === "create" ? WAITS.game : WAITS.change} ${t("Laat deze pagina open terwijl je game wordt gemaakt en getest.", "Keep this page open while your game is made and tested.")}`}</p>
      {working.stage === "waiting" && <button className="secondary" onClick={onCancel}>{t("Stop met wachten", "Stop waiting")}</button>}
      {working.stage !== "waiting" && (
        <div className="progress-bar" role="progressbar" aria-label={t("Voortgang", "Progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} data-testid="progress-bar">
          <span style={{ width: `${percent}%` }} />
        </div>
      )}
      <p className="progress-note" aria-hidden="true">{t("Verstreken tijd", "Elapsed time")}: {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</p>
      {working.stage === "waiting" ? <p data-testid="queue-place">{working.attempt > 1
        ? t(`Er ${working.attempt - 1 === 1 ? "is nog 1 verzoek" : `zijn nog ${working.attempt - 1} verzoeken`} voor je (ongeveer ${Math.max(1, Math.round((working.attempt - 1) * 120 / 60))} min).`, `${working.attempt - 1} request${working.attempt - 1 === 1 ? " is" : "s are"} ahead of you (about ${Math.max(1, Math.round((working.attempt - 1) * 120 / 60))} min).`)
        : t("Jij bent de volgende.", "You are next.")}</p> : (
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.stage} className={i < activeIndex ? "done" : i === activeIndex ? "active" : ""}>
              <span className="dot" aria-hidden />
              {s.label}
            </li>
          ))}
        </ol>
      )}
      {working.attempt > 1 && working.stage !== "waiting" && <p className="progress-note">{t(`De controle vond een probleem — dat wordt hersteld (poging ${working.attempt} van 3)…`, `The check found a problem — it is being fixed (attempt ${working.attempt} of 3)…`)}</p>}
    </div>
  );
}

export function Studio() {
  const offline = useOfflineMode();
  const [history, setHistory] = useState<History>(emptyHistory);
  const [loaded, setLoaded] = useState(false);
  const [storageError, setStorageError] = useState(false);
  // Phones have no keyboard: without the on-screen buttons a made game cannot be played there.
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(prefersTouchControls(window)), []);
  /** Which route made the current game: a fixed game plan (instant) or the local AI (with its time). */
  const [route, setRoute] = useState<{ kind: "preset"; prompt: string } | { kind: "ai"; seconds: number; builtBy?: "ai" | "rules" } | null>(null);
  /** Who made the latest change (only for the version on screen right after it was made). */
  const [editRoute, setEditRoute] = useState<{ versionId: number; seconds: number; builtBy?: "ai" | "rules" } | null>(null);
  const [idea, setIdea] = useState("");
  const [change, setChange] = useState("");
  const [working, setWorking] = useState<Working | null>(null);
  const [error, setError] = useState<{ kind: string; mode: "create" | "modify"; message: string; devHint?: string; suggestion?: string } | null>(null);
  const [saved, setSaved] = useState<SavedGame[]>([]);
  const [playing, setPlaying] = useState(false);
  const [playRun, setPlayRun] = useState(0);
  const [shareLink, setShareLink] = useState("");
  const [copied, setCopied] = useState(false);
  const youth = useYouth();
  const [shareError, setShareError] = useState("");
  /** Music picked in the create form, applied to the game that is made. */
  const [draftMusic, setDraftMusic] = useState<MusicSettings | null>(null);
  const inFlight = useRef(false);
  const requestController = useRef<AbortController | null>(null);
  useEffect(() => () => requestController.current?.abort(), []);
  const changeRef = useRef<HTMLInputElement>(null);
  const ideaRef = useRef<HTMLTextAreaElement>(null);
  const gameChoice = gameChoiceFor(idea);
  const gameChoices = gameReferencesFor(idea);
  const changeChoices = gameReferencesFor(change);

  /** An example from the start guide (#voorbeeld=id): filled in once the saved state has loaded. */
  const [example, setExample] = useState<StartExample | null>(null);
  useEffect(() => {
    setHistory(loadHistory());
    setSaved(loadSaved());
    setLoaded(true);
    setExample(exampleFromHash(window.location.hash, ["game", "soundtrack"]));
  }, []);
  useEffect(() => {
    if (loaded && !saveHistory(history)) setStorageError(true);
  }, [history, loaded]);
  useEffect(() => {
    if (loaded && !saveSaved(saved)) setStorageError(true);
  }, [saved, loaded]);

  const version = current(history);
  const music = history.music ?? null;
  const musicCode = music ? encodeMusic(music) : "";
  useEffect(() => { setShareLink(""); setShareError(""); setCopied(false); }, [version?.id, musicCode]);

  async function shareCurrentGame() {
    if (!version) return;
    try {
      const code = await shareCode(version.spec);
      const link = window.location.origin + "/shared#g=" + code + (music ? "&m=" + encodeMusic(music) : "");
      setShareLink(link);
      setShareError("");
      if (navigator.share) {
        try { await navigator.share({ title: version.spec.meta.title, url: link }); return; }
        catch { /* The visible link remains available after a cancelled share sheet. */ }
      }
      try { await navigator.clipboard.writeText(link); }
      catch { /* Manual copy is available below. */ }
    } catch {
      setShareError(t("Deze game kan niet gedeeld worden. Probeer een andere game.", "This game can't be shared. Try another game."));
    }
  }


  async function submit(mode: "create" | "modify", override?: string) {
    const text = (override ?? (mode === "create" ? idea : change)).trim();
    if (!text || working || inFlight.current) return;
    if (gameChoiceFor(text)) return;
    if (mode === "modify" && !version) return;
    const stop = scopeStop(text, mode);
    if (stop) {
      setError({ kind: "unsupported_request", mode, message: stop.message, suggestion: stop.suggestion });
      return;
    }
    inFlight.current = true;
    const started = performance.now();
    const controller = new AbortController();
    requestController.current = controller;
    try {
      setError(null);
      setWorking({ mode, stage: "checking_request", attempt: 1 });
      const result: GameResult = await runGameRequest(
        mode === "create" ? { action: "create", prompt: text } : { action: "modify", spec: version!.spec as GameSpec, request: text },
        (stage, attempt) => setWorking({ mode, stage, attempt }),
        controller.signal,
      );
      if (!result.ok) {
        if (result.kind === "cancelled") return;
        // The previous valid game (if any) stays exactly as it was.
        setError({ kind: result.kind, mode, message: result.message, devHint: result.devHint, suggestion: result.suggestion });
        return;
      }
      const v = {
        spec: result.spec,
        summary: result.summary,
        assumptions: result.assumptions,
        unsupported: result.unsupported,
        changes: result.changes,
        missing: result.missing,
        ...(result.playtest ? { playtest: result.playtest } : {}),
        kind: mode === "create" ? ("created" as const) : ("modified" as const),
      };
      const seconds = Math.round((performance.now() - started) / 1000);
      // The editor is locked while a request runs, so `history` is still the version the request started from.
      const next = mode === "create" ? reset(v, draftMusic) : push(history, v);
      setHistory(next);
      const made = current(next);
      if (mode === "modify" && made) setEditRoute({ versionId: made.id, seconds, builtBy: result.builtBy });
      if (mode === "create") { setRoute({ kind: "ai", seconds, builtBy: result.builtBy }); setEditRoute(null); }
      setPlaying(false);
      // A new game starts with an empty change box; a successful change clears it too.
      if (mode === "create") setIdea("");
      setChange("");
    } catch {
      setError({ kind: "ai_unavailable", mode, message: t("De gamebouwer kon dit verzoek niet afmaken. Je huidige game en tekst zijn veilig. Probeer het opnieuw.", "The game builder could not finish this request. Your current game and text are safe. Please try again.") });
    } finally {
      inFlight.current = false;
      requestController.current = null;
      setWorking(null);
    }
  }

  function play() {
    if (music) musicPlayer().unlock();
    setPlaying(true);
    setPlayRun((n) => n + 1);
  }

  function step(fn: (h: History) => History) {
    setHistory(fn);
    setPlaying(false);
    setError(null);
  }

  /** Puts the current game aside under "Your games" (it is not deleted) and opens an empty editor. */
  function newGame() {
    setRoute(null);
    setSaved((list) => archive(list, history));
    setHistory(emptyHistory());
    setChange("");
    setPlaying(false);
    setError(null);
  }

  const busy = working !== null;

  useEffect(() => {
    if (!loaded || !example) return;
    // The current game stays under "Your games"; the editor opens empty with the example filled in.
    if (current(history)) newGame();
    setIdea(example.prompt);
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    window.setTimeout(() => {
      const target = example.kind === "soundtrack" ? document.querySelector('[data-testid="music-fit-game"]') : ideaRef.current;
      target?.scrollIntoView({ block: "center" });
      if (example.kind !== "soundtrack") ideaRef.current?.focus();
    }, 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, example]);

  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  function openSaved(i: number) {
    const r = reopen(saved, i);
    if (!r) return;
    setSaved(r.saved);
    setRoute(null);
    setHistory(r.history);
    setPlaying(false);
    setIdea("");
    setChange("");
    setError(null);
  }

  function useSuggestion(text: string, mode: "create" | "modify") {
    if (mode === "create") {
      setIdea(text);
      ideaRef.current?.focus();
    } else {
      setChange(text);
      changeRef.current?.focus();
    }
    setError(null);
  }

  /** One tap: the idea is filled in and its fixed game plan is playable at once (no AI, no waiting). */
  function startPreset(p: GamePreset) {
    if (busy) return;
    if (!loadSpec(p.spec)) return;
    setRoute({ kind: "preset", prompt: p.prompt });
    setIdea(p.prompt); // the idea is filled in, ready for an AI version

  }

  function loadExample(key: string) {
    if (loadSpec(EXAMPLE_SPECS[key])) setRoute(null);
  }

  function loadSpec(raw: unknown): boolean {
    const spec = locallyValidSpec(raw);
    if (!spec) return false;
    const v = {
      spec,
      summary: spec.meta.description,
      assumptions: [],
      unsupported: [],
      changes: [],
      kind: "created" as const,
    };
    setHistory(reset(v, draftMusic));
    setPlaying(false);
    setIdea("");
    setChange("");
    setError(null);
    return true;
  }

  return (
    <main className="page studio">
      <header className="studio-top">
        {/* The start guide, music maker and party game are Dutch only: the English studio does not link to them. */}
        {lang() === "en" ? <p className="eyebrow">promptplay</p> : <p className="eyebrow">promptplay · <Link href="/start" prefetch={false}>Startgids</Link> · <Link href="/party" prefetch={false}>Speel samen op één telefoon</Link> · <Link href="/music" prefetch={false}>Muziek maken</Link>{!youth && <> · <Link href="/artiest" prefetch={false} data-testid="studio-artist-link">Voor artiesten, fotografen en dansers</Link></>}</p>}
        <LangSwitch />
        {version && (
          <div className="new-game">
            <button className="secondary" onClick={newGame} disabled={busy} aria-describedby="new-game-note">
              {t("Nieuwe game", "New game")}
            </button>
            <span id="new-game-note" className="muted small">
              {t("Begint leeg. Deze game blijft bewaard onder Jouw games.", "Starts empty. This game stays saved under Your games.")}
            </span>
          </div>
        )}
      </header>

      {storageError && <div className="notice" role="alert"><p>{t("Je browser kan games nu niet opslaan. Je kunt doorspelen, maar dit spel kan verdwijnen als je dit tabblad sluit of herlaadt. Maak opslagruimte vrij en probeer opnieuw.", "Your browser can't save games right now. You can keep playing, but this game may disappear when you close or reload this tab. Free up storage and try again.")}</p></div>}
      {!version && (
        <section className="create">
          <h1>{t("Beschrijf je game", "Describe your game")}</h1>
          <p className="lede">{t("Vertel in gewone taal wat voor game je wilt. De lokale AI kiest de onderdelen, PromptPlay bouwt en test de game — jij speelt hem.", "Say in plain words what game you want. The local AI picks the parts, PromptPlay builds and tests the game — you play it.")}</p>
          {offline && (
            <p className="offline-badge" role="status">
              {t("Offline-modus: de AI draait op deze computer. Je idee en je game verlaten dit apparaat niet.", "Offline mode: the AI runs on this computer. Your idea and your game never leave this device.")}
            </p>
          )}
          {example ? (
            <p className="start-banner" data-testid="example-filled">
              {t("Voorbeeld ingevuld", "Example filled in")}: <b>{example.label}</b>.{" "}
              {example.kind === "soundtrack"
                ? t("Tik hieronder op “🎮 Passend bij deze game” voor de muziek, en daarna op Maak game.", "Tap “🎮 Fits this game” below for the music, then Make game.")
                : `${t("Druk op Maak game.", "Press Make game.")} ${WAITS.game}`}
            </p>
          ) : lang() === "en" ? null : (
            <p className="start-banner"><Link href="/start" prefetch={false}>Nieuw hier? Lees de startgids</Link> — voorbeelden die werken, met één tik ingevuld.</p>
          )}
          <div className="quick-start" data-testid="quick-start">
            <h2>{t("Snel beginnen: één tik, direct speelbaar", "Quick start: one tap, ready to play")}</h2>
            <p className="muted small">{t("Games starten met een vast spelplan, zonder wachten op de AI. Daarna kun je de AI een eigen versie laten maken.", "Games start from a fixed game plan, without waiting for the AI. Then you can let the AI make its own version.")}</p>
            <div className="quick-row" role="group" aria-label={t("Snelle games", "Quick games")}>
              {GAME_PRESETS.map((p) => (
                <button key={p.id} className="quick-btn" onClick={() => startPreset(p)} disabled={busy} data-preset={p.id}>
                  <strong>{p.label}</strong><span>{p.prompt}</span>
                </button>
              ))}
            </div>
            {lang() !== "en" && <div className="quick-row" role="group" aria-label="Snelle muziek">
              {MUSIC_PRESETS.map((p) => (
                <Link key={p.id} className="quick-btn" href={musicPresetHref(p)} prefetch={false} data-preset={`music-${p.id}`}>
                  <strong>♪ {p.label}</strong><span>{p.prompt}</span>
                </Link>
              ))}
            </div>}
          </div>
          {lang() !== "en" && <Link className="party-entry" href="/verhalen" prefetch={false} data-testid="to-stories"><strong>Nieuw: je eigen wekelijkse verhaal</strong><span>Bedenk een held. Elke week een nieuwe aflevering, en jij kiest hoe het verdergaat.</span></Link>}
          <Link className="party-entry" href="/room" prefetch={false}><strong>{t("Speel live met vrienden op eigen telefoons", "Play live with friends on your own phones")}</strong><span>{t("Deel een kamerlink en speel tegelijk op telefoon of pc. Geen AI wachttijd.", "Share a room link and play at the same time on phone or computer. No AI wait.")}</span></Link>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit("create");
            }}
          >
            <textarea
              ref={ideaRef}
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              placeholder={exampleIdeas()[0]}
              rows={4}
              maxLength={600}
              disabled={busy}
              aria-label={t("Beschrijf je game", "Describe your game")}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit("create");
              }}
            />
            <MusicPicker value={draftMusic} onChange={setDraftMusic} disabled={busy} idea={idea} />
            <div className="row">
              <button type="submit" className="primary-lg" disabled={busy || !idea.trim() || gameChoice !== null}>
                {working?.mode === "create" ? t("Bezig…", "Working…") : t("Maak game", "Make game")}
              </button>
              <span className="muted small">{idea.length}/600</span>
            </div>
            <p className="muted small">{t("Typ geen namen, adressen of contactgegevens.", "Don't type names, addresses or contact details.")}</p>
          </form>
          {gameChoice && !busy && (
            <GameChoice choices={gameChoices} onOriginal={(prompt) => {
              setIdea(prompt);
              setError(null);
              ideaRef.current?.focus();
            }} />
          )}
          <p className="muted small">{t("Maak kleine 2D-arenagames (van boven gezien). Deel je game, of speel samen in een live kamer op eigen telefoons.", "Make small 2D arena games (seen from above). Share your game, or play together in a live room on your own phones.")}</p>
          {!busy && (
            <div className="ideas">
              <p className="muted small">{t("Een idee nodig?", "Need an idea?")}</p>
              {exampleIdeas().map((text) => (
                <button key={text} className="chip-btn" onClick={() => setIdea(text)}>
                  {text}
                </button>
              ))}
            </div>
          )}
          {saved.length > 0 && (
            <div className="ideas saved-games" aria-label={t("Jouw games", "Your games")}>
              <p className="muted small">{t("Jouw games (bewaard in deze browser)", "Your games (saved in this browser)")}</p>
              {saved.map((g, i) => {
                const v = current(g.history)!;
                return (
                  <button key={`${g.savedAt}-${i}`} className="chip-btn" onClick={() => openSaved(i)} disabled={busy}>
                    {v.spec.meta.title} — {t("versie", "version")} {g.history.index + 1} {t("van", "of")} {g.history.versions.length}
                  </button>
                );
              })}
            </div>
          )}
          <div className="ideas">
            <p className="muted small">{t("Of probeer een voorbeeldgame", "Or try an example game")}</p>
            <button className="chip-btn" onClick={() => loadExample("floor-frenzy")} disabled={busy}>
              Floor Frenzy — {t("overleven op een verschuivende vloer", "survive on a shifting floor")}
            </button>
            <button className="chip-btn" onClick={() => loadExample("coin-rush")} disabled={busy}>
              Coin Rush — {t("munten pakken, gevaren ontwijken", "grab coins, dodge dangers")}
            </button>
            <button className="chip-btn" onClick={() => loadExample("slime-blaster")} disabled={busy}>
              Slime Blaster — {t("zap de slijmpjes", "zap the slimes")}
            </button>
            <button className="chip-btn" onClick={() => loadExample("sweeper-survival")} disabled={busy}>
              Sweeper Survival — {t("samen met 2 spelers", "together with 2 players")}
            </button>
          </div>
        </section>
      )}

      {working && <Progress working={working} onCancel={() => requestController.current?.abort()} />}

      {error && (
        <div className="notice" role="alert" data-kind={error.kind}>
          <p>{error.message}</p>
          {errorHelp(error.kind) && !SAYS_IT_ALREADY.has(error.kind) && (
            <p className="muted small" data-testid="error-help">{errorHelp(error.kind)!.what} {errorHelp(error.kind)!.next}</p>
          )}
          {error.suggestion && (
            <p>
              <q>{error.suggestion}</q>{" "}
              {!busy && (
                <button className="secondary" onClick={() => useSuggestion(error.suggestion!, error.mode)}>
                  {t("Gebruik dit", "Use this")}
                </button>
              )}
            </p>
          )}
          {!busy && !["request_timeout", "unsupported_request", "not_applied", "existing_game"].includes(error.kind) && (
            <button onClick={() => void submit(error.mode)}>{t("Probeer opnieuw", "Try again")}</button>
          )}
          {error.devHint && <p className="muted small">{error.devHint}</p>}
        </div>
      )}

      {version && (
        <>
          <section className="result">
            <div className="result-head">
              <div>
                {/* All AI and creator text is rendered as plain text. */}
                <h1>{version.spec.meta.title}</h1>
                <p className="desc">{goalText(version.spec)}</p>
                {route?.kind === "preset" && (
                  <p className="route-note" data-testid="game-route" data-route="preset">
                    Route: <b>{t("vast spelplan", "fixed game plan")}</b> — {t("direct speelbaar, zonder AI. Idee", "ready at once, without AI. Idea")}: “{route.prompt}”{" "}
                    <button className="link-btn" onClick={() => void submit("create", route.prompt)} disabled={busy}>{t("Laat de lokale AI een eigen versie maken (meestal 25–60 s)", "Let the local AI make its own version (usually 25–60 s)")}</button>
                  </p>
                )}
                {route?.kind === "ai" && route.builtBy !== "rules" && (
                  <p className="route-note" data-testid="game-route" data-route="ai">Route: <b>{t("lokale AI", "local AI")}</b> — {t("gemaakt in", "made in")} {route.seconds} s.</p>
                )}
                {route?.kind === "ai" && route.builtBy === "rules" && (
                  <p className="route-note" data-testid="game-route" data-route="rules">Route: <b>{t("vast spelplan", "fixed game plan")}</b> {t("uit je woorden (hiervoor was geen AI nodig) — gemaakt en gecontroleerd in", "from your words (no AI was needed) — made and checked in")} {route.seconds} s.</p>
                )}
              </div>
              {!playing && (
                <button className="primary-lg" onClick={play} disabled={busy}>
                  {version.kind === "modified" ? t("Speel opnieuw", "Play again") : t("Speel", "Play")}
                </button>
              )}
            </div>
            <div className="notes">
              <button className="secondary" onClick={() => void shareCurrentGame()}>{t("Deel deze game", "Share this game")}</button>
              <button className="secondary" onClick={() => void createLiveRoom(version.spec, music).catch(e => setShareError(e.message))}>{t("Speel samen online", "Play together online")}</button>
              {shareLink && (
                <div className="share-box" data-testid="share-box">
                  <p className="muted small">{t("Iedereen met deze link kan spelen. Met je code kun je de game via deze link ook op een ander apparaat verder bewerken, bijvoorbeeld thuis. Pas je de game later aan? Deel dan opnieuw: een oude link toont de oude versie.", "Anyone with this link can play. With your code you can also use it to keep editing the game on another device, for example at home. Change the game later? Share again: an old link shows the old version.")}</p>
                  <input className="share-link" aria-label={t("Link naar de game", "Game link")} readOnly value={shareLink} onFocus={(e) => e.currentTarget.select()} />
                  <div className="row">
                    <button className="primary" data-testid="share-copy" onClick={() => { void navigator.clipboard?.writeText(shareLink).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? t("Gekopieerd", "Copied") : t("Kopieer link", "Copy link")}</button>
                    {typeof navigator !== "undefined" && "share" in navigator && <button className="secondary" onClick={() => { void navigator.share({ title: version.spec.meta.title, url: shareLink }).catch(() => {}); }}>{t("Deel via…", "Share via…")}</button>}
                  </div>
                </div>
              )}
              {youth ? <p className="muted small" data-testid="youth-note">{t("Je speelt met een schoolcode: delen gaat alleen met een privélink, niet openbaar.", "You use a school code: you share by private link only, not in public.")}</p> : <FanPublish spec={version.spec} music={music} />}
              {shareError && <p role="alert">{shareError}</p>}
            </div>
            <MusicPicker value={music} onChange={(m) => setHistory((h) => withMusic(h, m))} disabled={busy} game={version.spec} />
            {version.kind === "modified" && version.changes.length > 0 && (
              <div className="notes">
                <h2>{t("Wat er veranderde", "What changed")}</h2>
                {editRoute?.versionId === version.id && (
                  <p className="route-note" data-testid="edit-route" data-route={editRoute.builtBy ?? "unknown"}>
                    {editRoute.builtBy === "rules"
                      ? <>{t("Exacte aanpassing met een", "Exact change by a")} <b>{t("vaste regel", "fixed rule")}</b> {t("(geen AI nodig), daarna dezelfde veiligheids- en speltest", "(no AI needed), then the same safety check and test play")} — {editRoute.seconds} s.</>
                      : editRoute.builtBy === "ai" ? <>{t("Aangepast door de", "Changed by the")} <b>{t("lokale AI", "local AI")}</b>{t(", daarna veiligheids- en speltest", ", then safety check and test play")} — {editRoute.seconds} s.</> : <>{t("Aangepast en gecontroleerd in", "Changed and checked in")} {editRoute.seconds} s.</>}
                  </p>
                )}
                <ul>
                  {version.changes.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
            {(version.missing?.length ?? 0) > 0 && (
              <div className="notice" role="note">
                <h2>{t("Niet in deze game", "Not in this game")}</h2>
                {/* Deterministic check of the request against the game; model notes are not shown. */}
                <ul>
                  {(version.missing ?? []).map((m) => (
                    <li key={`m-${m}`}>{t("Gevraagd maar niet toegevoegd", "Asked for but not added")}: {m}.</li>
                  ))}
                </ul>
              </div>
            )}
            <GameRules spec={version.spec} />
            {version.playtest && <BotTest result={version.playtest} />}
          </section>

          {playing && <GameView key={`${version.id}-${playRun}`} spec={version.spec} touchControls={touch} revealArenaOnTouch music={music} />}

          <section className="change">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit("modify");
              }}
            >
              <label htmlFor="change-input">{t("Wat moet er anders?", "What should change?")}</label>
              <div className="row">
                <input
                  id="change-input"
                  ref={changeRef}
                  value={change}
                  onChange={(e) => setChange(e.target.value)}
                  placeholder={t("bijv. Laat de munten bewegen", "e.g. Make the coins move")}
                  maxLength={300}
                  disabled={busy}
                />
                <button type="submit" disabled={busy || !change.trim() || changeChoices.length > 0}>
                  {working?.mode === "modify" ? t("Bezig…", "Working…") : t("Pas aan", "Change")}
                </button>
              </div>
            </form>
            {changeChoices.length > 0 && !busy && (
              <GameChoice choices={changeChoices} mode="modify" onOriginal={() => {
                setChange("");
                setError(null);
                changeRef.current?.focus();
              }} />
            )}
            {!busy && (
              <div className="ideas inline">
                {changeIdeas().map((text) => (
                  <button
                    key={text}
                    className="chip-btn"
                    onClick={() => {
                      setChange(text);
                      changeRef.current?.focus();
                    }}
                  >
                    {text}
                  </button>
                ))}
              </div>
            )}
            <div className="row history-row">
              <button className="secondary" onClick={() => step(undo)} disabled={busy || !canUndo(history)}>
                ↶ {t("Terug", "Back")}
              </button>
              <button className="secondary" onClick={() => step(redo)} disabled={busy || !canRedo(history)}>
                {t("Vooruit", "Forward")} ↷
              </button>
              <span className="muted small">
                {t("Versie", "Version")} {history.index + 1} {t("van", "of")} {history.versions.length}
              </span>
            </div>
          </section>

          <HowToPlay spec={version.spec} touch={touch} />

          {process.env.NODE_ENV === "development" && (
            <details className="spec">
              <summary>Developer: GameSpec JSON</summary>
              <pre>{JSON.stringify(version.spec, null, 2)}</pre>
            </details>
          )}
        </>
      )}
      <p className="muted small">
        <a href="/privacy">Privacy</a>
      </p>
    </main>
  );
}
