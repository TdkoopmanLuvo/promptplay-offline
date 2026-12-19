"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { GameSpec } from "@/spec/schema";
import { goalText } from "@/spec/describe";
import { GameRules } from "./GameRules";
import { GameView, type RoundResult } from "./GameView";
import { LINK_KINDS, linkLabel, roleLabel, shareText, type LinkKind, type MakerRole } from "./fan-links";
import { prefersTouchControls } from "./touch";
import { decodeMusic, type MusicSettings } from "@/music/settings";
import { musicPlayer } from "@/music/player";
import { loadFanSong } from "./fan-song";
import { t } from "@/i18n/lang";
import { levelSpec, MAX_LEVEL } from "@/spec/levels";
import { randomBoardName, type BoardEntry } from "@/spec/board-names";

/** A fan plays an artist's game with the artist's own song (src/server/fan/store.ts). No code, no making. */
type FanGameData = { id: string; title: string; artist: string; spec: GameSpec; music: string; bpm: number; files: Record<string, { bytes: number }>; links?: Partial<Record<LinkKind, string>>; songTitle?: string; songLink?: string; artistScore?: number; role?: MakerRole; credits?: { role: MakerRole; name: string; link?: string }[]; photo?: { bytes: number }; danceLink?: string; danceMove?: string; brandColor?: string };

/** On this device only: that this game was played before, and the best score (never sent to the server). */
const memKey = (id: string) => `pp_fan_${id}`;
function readMem(id: string): { played: boolean; best: number } {
  try { const m = JSON.parse(localStorage.getItem(memKey(id)) ?? "null") as { best?: number } | null; return { played: Boolean(m), best: Number(m?.best) || 0 }; } catch { return { played: false, best: 0 }; }
}
function writeMem(id: string, best: number) { try { localStorage.setItem(memKey(id), JSON.stringify({ best })); } catch { /* private mode */ } }

export function FanGame({ id }: { id: string }) {
  const [game, setGame] = useState<FanGameData | null>(null);
  const [state, setState] = useState<"loading" | "missing" | "ready" | "music" | "playing">("loading");
  const [music, setMusic] = useState<MusicSettings | null>(null);
  const [run, setRun] = useState(0);
  const [touch, setTouch] = useState(false);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<RoundResult | null>(null);
  const [shared, setShared] = useState("");
  const [mem, setMem] = useState<{ played: boolean; best: number }>({ played: false, best: 0 });
  const [counted, setCounted] = useState(false);
  // Levels: a run starts at level 1; passing a level opens the next (same game, a bit harder). Points add up.
  const [level, setLevel] = useState(1);
  const runLevels = useRef<{ points: number; inputs: string; passed: boolean }[]>([]);
  const [run_, setRunTotal] = useState<{ points: number; level: number; over: boolean; bestChain: number }>({ points: 0, level: 1, over: false, bestChain: 0 });
  const [board, setBoard] = useState<{ rankable: boolean; list: BoardEntry[] } | null>(null);
  const [name, setName] = useState("");
  const [sent, setSent] = useState<"idle" | "sending" | "done" | "error" | "youth">("idle");
  const [place, setPlace] = useState(0);
  const resultRef = useRef<HTMLElement>(null);

  const loadBoard = useCallback((gameId: string) => {
    fetch(`/api/fan-public/${encodeURIComponent(gameId)}/board`).then((r) => (r.ok ? r.json() : null))
      .then((j: { rankable?: boolean; board?: BoardEntry[] } | null) => { if (j) setBoard({ rankable: Boolean(j.rankable), list: j.board ?? [] }); }).catch(() => {});
  }, []);
  useEffect(() => { setName(randomBoardName()); }, []);
  useEffect(() => { if (game) loadBoard(game.id); }, [game, loadBoard]);

  useEffect(() => {
    setTouch(prefersTouchControls(window));
    let live = true;
    fetch(`/api/fan-public/${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : null)).then((j: { game?: FanGameData } | null) => {
      if (!live) return;
      if (!j?.game) { setState("missing"); return; }
      setGame(j.game);
      setMem(readMem(j.game.id));
      setMusic(decodeMusic(j.game.music));
      setState("ready");
    }).catch(() => { if (live) setState("missing"); });
    return () => { live = false; };
  }, [id]);

  async function play() {
    if (!game || !music) return;
    musicPlayer().unlock();
    setResult(null); setShared(""); setSent("idle"); setPlace(0);
    runLevels.current = []; setLevel(1); setRunTotal({ points: 0, level: 1, over: false, bestChain: 0 });
    if (state === "playing") { setRun((n) => n + 1); return; }
    setState("music");
    // A photographer's or dancer's game without a song plays its own music: nothing to load.
    if (!(await loadFanSong(game))) setNote(t("Het nummer kon niet geladen worden; je speelt met de gewone muziek.", "The song could not be loaded; you play with the normal music."));
    // A play; the first one on this visit says whether this device played the game before (a counter only).
    void fetch(`/api/fan-public/${game.id}${!counted && mem.played ? "?again=1" : ""}`, { method: "POST" }).catch(() => {});
    setCounted(true);
    if (!mem.played) { writeMem(game.id, mem.best); setMem((m) => ({ ...m, played: true })); }
    setState("playing");
    setRun((n) => n + 1);
  }

  /** A level ended: keep its keys and points (the keys only go to the server if the fan puts the run on the ranking). */
  function levelEnded(r: RoundResult) {
    if (!game) return;
    if (r.arcade) runLevels.current[level - 1] = { points: r.arcade.points, inputs: r.arcade.inputs, passed: r.arcade.passed };
    runLevels.current.length = level;
    const points = runLevels.current.reduce((n, l) => n + l.points, 0);
    const over = !r.arcade?.passed || level >= MAX_LEVEL;
    setRunTotal((prev) => ({ points, level, over, bestChain: Math.max(prev.bestChain, r.arcade?.bestChain ?? 0) }));
    setResult(r);
    const best = r.arcade ? points : r.score;
    if (best > mem.best) { writeMem(game.id, best); setMem({ played: true, best }); }
  }

  /** "Volgend level" (or, after the last level or a loss, to the score card). */
  function next() {
    if (!result?.arcade?.passed || level >= MAX_LEVEL) { setRunTotal((r) => ({ ...r, over: true })); resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    musicPlayer().unlock();
    setResult(null);
    setLevel((n) => n + 1);
    setRun((n) => n + 1);
  }

  async function submit() {
    if (!game || sent === "sending") return;
    setSent("sending");
    try {
      const r = await fetch(`/api/fan-public/${game.id}/board`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, levels: runLevels.current.map((l) => l.inputs) }) });
      const j = (await r.json()) as { ok?: boolean; place?: number; board?: BoardEntry[]; error?: string };
      if (r.status === 403 && j.error === "youth_not_public") { setSent("youth"); return; }
      if (!r.ok || !j.ok) throw new Error();
      setPlace(j.place ?? 0);
      setBoard((b) => ({ rankable: true, list: j.board ?? b?.list ?? [] }));
      setSent("done");
    } catch { setSent("error"); }
  }

  async function share() {
    if (!game || !result) return;
    const shown = result.arcade ? { won: false, score: run_.points, seconds: result.seconds } : result;
    const text = shareText(game.artist, game.title, shown, game.songTitle, game.role ?? "music") + (result.arcade ? t(` (level ${run_.level})`, ` (level ${run_.level})`) : "");
    const url = window.location.href;
    try {
      if (navigator.share) { await navigator.share({ title: game.title, text, url }); return; }
      await navigator.clipboard.writeText(`${text} ${url}`);
      setShared(t("Gekopieerd: plak het in je verhaal of chat.", "Copied: paste it in your story or chat."));
    } catch { /* closed the share sheet */ }
  }

  const art = game?.photo ? `/api/fan-public/${game.id}/image?v=${game.photo.bytes}` : null;
  const brand = game?.brandColor && /^#[0-9a-f]{6}$/i.test(game.brandColor) ? game.brandColor : null;
  return (
    <main className="studio fan-page" style={brand ? ({ "--brand": brand } as CSSProperties) : undefined}>
      {state === "loading" && <p role="status">{t("Game laden...", "Loading game...")}</p>}
      {state === "missing" && <div className="notice" role="alert">{t("Deze game bestaat niet (meer).", "This game does not exist (any more).")}</div>}
      {game && state !== "missing" && state !== "loading" && (
        <>
          <section className={`result${art || brand ? " fan-hero" : ""}`} data-testid="fan-game">
            <div className="result-head">
              {art && game.role !== "photo" && (
                // eslint-disable-next-line @next/next/no-img-element -- the artist's cover, served by our own API
                <img className="fan-cover" src={art} alt={t(`Hoes van ${game.songTitle ?? game.title} door ${game.artist}`, `Cover of ${game.songTitle ?? game.title} by ${game.artist}`)} data-testid="fan-cover" />
              )}
              <div>
                <p className="muted small">{game.artist}</p><h1>{game.title}</h1>
                {game.role === "dance" && <p className="small" data-testid="fan-dance-challenge"><strong>{game.danceMove ? t(`Dans-uitdaging van ${game.artist}: ${game.danceMove}`, `Dance challenge by ${game.artist}: ${game.danceMove}`) : t(`Dans-uitdaging van ${game.artist}`, `Dance challenge by ${game.artist}`)}</strong></p>}
                {game.songTitle && <p className="small" data-testid="fan-song">♪ {game.songTitle} · {game.artist}</p>}
                {game.artistScore ? <p className="small" data-testid="fan-challenge"><strong>{t(`Kun jij ${game.artist} verslaan? Score om te halen: ${game.artistScore}`, `Can you beat ${game.artist}? Score to beat: ${game.artistScore}`)}</strong></p> : null}
                <p className="desc">{goalText(game.spec)}</p>
              </div>
              <button className="primary-lg" data-testid="fan-play" disabled={state === "music"} onClick={() => void play()}>{state === "music" ? t("Muziek laden…", "Loading music…") : state === "playing" ? t("Opnieuw", "Restart") : t("Speel nu", "Play now")}</button>
            </div>
            <p className="muted small">{byline(game)}</p>
            {game.photo && game.role === "photo" && <p className="muted small" data-testid="fan-photo-credit">📷 {t(`Foto: ${game.artist}. Hij staat achter het speelveld.`, `Photo: ${game.artist}. It is behind the arena.`)}</p>}
            {note && <p className="muted small" role="status">{note}</p>}
            <GameRules spec={game.spec} />
          </section>
          {result && (
            <section ref={resultRef} className={`result${brand ? " fan-hero" : ""}`} data-testid="fan-result" aria-live="polite">
              {art && game.role !== "photo" && (
                // eslint-disable-next-line @next/next/no-img-element -- the artist's cover, served by our own API
                <img className="fan-cover fan-cover-small" src={art} alt="" aria-hidden="true" />
              )}
              {result.arcade ? (
                <>
                  <h2>{!run_.over ? t(`Level ${level} gehaald!`, `Level ${level} cleared!`) : t(`${run_.points} punten`, `${run_.points} points`)}</h2>
                  <p data-testid="fan-run">{!run_.over
                    ? t(`Je staat op ${run_.points} punten. Level ${level + 1} is sneller en lastiger.`, `You have ${run_.points} points. Level ${level + 1} is faster and harder.`)
                    : t(`Je kwam tot level ${run_.level}${run_.bestChain >= 3 ? `, met een combo van ${run_.bestChain} op rij` : ""}.`, `You reached level ${run_.level}${run_.bestChain >= 3 ? `, with a combo of ${run_.bestChain} in a row` : ""}.`)}
                    {mem.best > run_.points ? t(` Jouw beste: ${mem.best}.`, ` Your best: ${mem.best}.`) : ""}</p>
                  {!run_.over && (
                    <div className="row">
                      <button type="button" data-testid="fan-next-level" onClick={next}>{t(`Speel level ${level + 1}`, `Play level ${level + 1}`)}</button>
                      <button type="button" className="secondary" data-testid="fan-stop" onClick={() => setRunTotal((r) => ({ ...r, over: true }))}>{t("Stoppen en score bewaren", "Stop and keep score")}</button>
                    </div>
                  )}
                  {run_.over && board?.rankable && (
                    <div className="notes" data-testid="fan-submit">
                      {sent === "done"
                        ? <p className="small" role="status"><strong>{place > 0 ? t(`Je staat op plek ${place} als ${name}!`, `You are number ${place} as ${name}!`) : t("Je score telt, maar haalt de top niet. Nog een keer?", "Your score counts but did not make the top. Again?")}</strong></p>
                        : <>
                            <p className="small">{t(`Op de ranglijst als `, `On the ranking as `)}<strong data-testid="fan-board-name">{name}</strong>{" "}
                              <button type="button" className="secondary" onClick={() => setName(randomBoardName())}>{t("Andere naam", "Other name")}</button></p>
                            <button type="button" data-testid="fan-board-submit" disabled={sent === "sending"} onClick={() => void submit()}>{sent === "sending" ? t("Controleren…", "Checking…") : t("Zet op de ranglijst", "Put on the ranking")}</button>
                            {sent === "youth" && <p className="small" role="status" data-testid="board-youth">{t("Met een schoolcode speel je mee, maar je score komt niet op de openbare ranglijst.", "With a school code you can play, but your score does not go on the public ranking.")}</p>}
                            {sent === "error" && <p className="small" role="alert">{t("Dat lukte niet. Probeer het zo nog eens.", "That did not work. Try again in a moment.")}</p>}
                            <p className="muted small">{t("Je kiest geen eigen naam: zo staat er niets over jou op de lijst.", "You do not type a name: that way nothing about you is on the list.")}</p>
                          </>}
                    </div>
                  )}
                </>
              ) : (<>
              <h2>{result.won ? t("Gewonnen!", "You won!") : t("Ronde voorbij", "Round over")}</h2>
              <p>{result.score > 0 ? t(`Je haalde ${result.score} punten.`, `You scored ${result.score} points.`) : t(`Je hield het ${result.seconds} seconden vol.`, `You lasted ${result.seconds} seconds.`)}{mem.best > result.score ? t(` Jouw beste: ${mem.best}.`, ` Your best: ${mem.best}.`) : ""}</p>
              </>)}
              {game.artistScore ? <p data-testid="fan-versus"><strong>{result.score > game.artistScore ? t(`Je verslaat ${game.artist}! (${game.artistScore})`, `You beat ${game.artist}! (${game.artistScore})`) : result.score === game.artistScore ? t(`Gelijk met ${game.artist}!`, `A tie with ${game.artist}!`) : t(`${game.artist} haalde ${game.artistScore}. Nog ${game.artistScore - result.score} te gaan.`, `${game.artist} got ${game.artistScore}. ${game.artistScore - result.score} to go.`)}</strong></p> : null}
              <Listen game={game} />
              <Dance game={game} after />
              <div className="row">
                <button type="button" data-testid="fan-again" onClick={() => void play()}>{t("Nog een keer", "Play again")}</button>
                <button type="button" className="secondary" data-testid="fan-share" onClick={() => void share()}>{t("Deel je score", "Share your score")}</button>
              </div>
              {shared && <p className="muted small" role="status">{shared}</p>}
              {result.arcade && run_.over && <Board board={board} me={sent === "done" ? name : null} />}
              <Follow game={game} />
              <Credits game={game} />
            </section>
          )}
          {state === "playing" && <GameView key={`${run}-${level}`} spec={levelSpec(game.spec, level)} touchControls={touch} revealArenaOnTouch music={music} backdrop={art} brand={brand}
            arcade={{ level, onContinue: () => next() }} onRoundEnd={levelEnded} />}
          {!result && <><Dance game={game} /><Listen game={game} /><Follow game={game} /><Credits game={game} /><Board board={board} me={null} /></>}
          <MakeYourOwn game={game} />
          <p className="muted small">{t("Gemaakt met PromptPlay. Er wordt niets over jou opgeslagen; we tellen alleen hoe vaak deze game gespeeld is. Zet je je score op de ranglijst, dan bewaren we alleen de verzonnen naam, je punten, je level en de dag.", "Made with PromptPlay. Nothing about you is stored; we only count how often this game is played. If you put your score on the ranking, we keep only the made-up name, your points, your level and the day.")} <a href="/privacy">{t("Privacy", "Privacy")}</a></p>
        </>
      )}
    </main>
  );
}


/** "Volg <artist>": the artist's own links; a click is counted (only a number) and opens the service. */
function Follow({ game }: { game: FanGameData }) {
  const kinds = LINK_KINDS.filter((k) => game.links?.[k]);
  if (!kinds.length) return null;
  return (
    <div className="notes" data-testid="fan-follow">
      <p className="small"><strong>{t(`Volg ${game.artist}`, `Follow ${game.artist}`)}</strong>{game.role && game.role !== "music" ? <span className="muted"> · {roleLabel(game.role)}</span> : null}</p>
      <div className="row">
        {kinds.map((k) => (
          <a key={k} className="follow-btn" data-testid={`fan-follow-${k}`} href={game.links![k]} target="_blank" rel="noopener noreferrer"
            onClick={() => { void fetch(`/api/fan-public/${game.id}?click=${k}`, { method: "POST", keepalive: true }).catch(() => {}); }}>
            {linkLabel(k)}
          </a>
        ))}
      </div>
    </div>
  );
}

/** "Listen to the whole song": straight to the song on Spotify, Apple Music or YouTube (counted as a click). */
function Listen({ game }: { game: FanGameData }) {
  if (!game.songLink) return null;
  return (
    <div className="row">
      <a className="follow-btn" data-testid="fan-listen" href={game.songLink} target="_blank" rel="noopener noreferrer"
        onClick={() => { void fetch(`/api/fan-public/${game.id}?click=song`, { method: "POST", keepalive: true }).catch(() => {}); }}>
        ▶ {t(`Luister het hele nummer${game.songTitle ? `: ${game.songTitle}` : ""}`, `Listen to the whole song${game.songTitle ? `: ${game.songTitle}` : ""}`)}
      </a>
    </div>
  );
}

/** Under the title: who made what. A photographer's or dancer's game without a song plays PromptPlay's own music. */
function byline(game: FanGameData): string {
  const song = Object.keys(game.files).length > 0;
  const musician = game.credits?.find((c) => c.role === "music")?.name;
  if (game.role === "photo") return song ? t(`Met foto's van ${game.artist}${musician ? ` en muziek van ${musician}` : ""}.`, `With photos by ${game.artist}${musician ? ` and music by ${musician}` : ""}.`) : t(`Met foto's van ${game.artist}.`, `With photos by ${game.artist}.`);
  if (game.role === "dance") return t(`Speel de game en doe daarna de dans van ${game.artist} na.`, `Play the game, then copy ${game.artist}'s dance.`);
  return t(`Met muziek van ${game.artist}. De muziek beweegt mee met het spel.`, `With music by ${game.artist}. The music moves with the game.`);
}

/** "Bekijk de dans": the dancer's own video (TikTok, Instagram or YouTube), counted as a click. */
function Dance({ game, after = false }: { game: FanGameData; after?: boolean }) {
  if (game.role !== "dance" || !game.danceLink) return null;
  return (
    <div className="row">
      <a className="follow-btn" data-testid={after ? "fan-dance-after" : "fan-dance"} href={game.danceLink} target="_blank" rel="noopener noreferrer"
        onClick={() => { void fetch(`/api/fan-public/${game.id}?click=dance`, { method: "POST", keepalive: true }).catch(() => {}); }}>
        💃 {after ? t(`Nu de dans: kijk hoe ${game.artist} hem doet`, `Now the dance: see how ${game.artist} does it`) : t(`Bekijk de dans van ${game.artist}`, `Watch ${game.artist}'s dance`)}
      </a>
    </div>
  );
}

/** "Samen gemaakt met": everyone the maker credited, each with their own follow button (counted per person). */
function Credits({ game }: { game: FanGameData }) {
  if (!game.credits?.length) return null;
  return (
    <div className="notes" data-testid="fan-credits">
      <p className="small"><strong>{t("Samen gemaakt met", "Made together with")}</strong></p>
      <div className="row">
        {game.credits.map((c, i) => c.link ? (
          <a key={i} className="follow-btn" data-testid={`fan-credit-${i}`} href={c.link} target="_blank" rel="noopener noreferrer"
            onClick={() => { void fetch(`/api/fan-public/${game.id}?click=credit${i}`, { method: "POST", keepalive: true }).catch(() => {}); }}>
            {roleLabel(c.role)}: {c.name}
          </a>
        ) : <span key={i} className="small" data-testid={`fan-credit-${i}`}>{roleLabel(c.role)}: {c.name}</span>)}
      </div>
    </div>
  );
}

/** "Ranglijst": the top of this game (made-up names only). Shown before playing and after a run. */
function Board({ board, me }: { board: { rankable: boolean; list: BoardEntry[] } | null; me: string | null }) {
  if (!board?.rankable) return null;
  return (
    <div className="notes" data-testid="fan-board">
      <p className="small"><strong>{t("Ranglijst", "Ranking")}</strong></p>
      {board.list.length === 0
        ? <p className="muted small">{t("Nog niemand op de lijst. Word de eerste!", "Nobody on the list yet. Be the first!")}</p>
        : <ol className="board">
            {board.list.map((e, i) => (
              <li key={`${e.name}-${i}`} className={e.name === me ? "me" : undefined}>
                <span className="place">{i + 1}</span><span className="name">{e.name}</span>
                <span className="muted small">{t(`level ${e.level}`, `level ${e.level}`)}</span><strong>{e.points}</strong>
              </li>
            ))}
          </ol>}
    </div>
  );
}

/** "Maak er zelf een": every fan page invites the next maker (counted as a click for the maker; nothing about the fan). */
function MakeYourOwn({ game }: { game: { id: string } }) {
  return (
    <div className="notes make-own" data-testid="fan-make-own">
      <p className="small"><strong>{t("Zelf muziek, foto's of dans?", "Make music, photos or dance yourself?")}</strong>{" "}
        {t("Maak er in een paar minuten zelf een game van, met je eigen ranglijst.", "Turn it into a game in a few minutes, with your own ranking.")}</p>
      <a className="button" href={`/maak?van=${encodeURIComponent(game.id)}`}
        onClick={() => { void fetch(`/api/fan-public/${game.id}?click=make`, { method: "POST", keepalive: true }).catch(() => {}); }}>
        {t("Maak er zelf een", "Make your own")}
      </a>
    </div>
  );
}
