"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { advance, challengeCode, parseChallenge, remix, RULES, RULE_LABELS, currentCard, namesFromInput, newGame, playerIndex, restoreGame, ROUND_COUNT, type Challenge, type Rule, type Mode, type Theme, type PartyGame } from "./game";
import "./party.css";

const KEY = "promptplay-party-v1";
function createSeed(): number {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return values[0]!;
}

export function PartyGameView() {
  const [previousGame, setPreviousGame] = useState<PartyGame | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [selectedRule, setSelectedRule] = useState<Rule>("fast");
  const [shareUrl, setShareUrl] = useState("");
  const [shareMessage, setShareMessage] = useState("");
  const [ready, setReady] = useState(false);
  const [game, setGame] = useState<PartyGame | null>(null);
  const [names, setNames] = useState("");
  const [mode, setMode] = useState<Mode>("mix");
  const [theme, setTheme] = useState<Theme>("classic");
  const [toast, setToast] = useState(false);
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [invalidLink, setInvalidLink] = useState(false);

  useEffect(() => {
    try {
      const code = new URLSearchParams(window.location.search).get("c");
      const incoming = parseChallenge(code);
      setInvalidLink(code !== null && !incoming);
      setChallenge(incoming);
      const saved = restoreGame(localStorage.getItem(KEY));
      setPreviousGame(code !== null ? saved : null);
      setGame(code !== null ? null : saved);
      setSeconds(code !== null ? 0 : saved ? currentCard(saved)?.seconds ?? 0 : 0);
    } catch { /* storage unavailable */ }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready || previousGame) return;
    try {
      if (game) localStorage.setItem(KEY, JSON.stringify(game));
      else localStorage.removeItem(KEY);
    } catch { /* game still works without persistence */ }
  }, [game, ready, previousGame]);
  useEffect(() => {
    if (!timerRunning || deadline === null) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(left);
      if (left === 0) { setTimerRunning(false); setDeadline(null); }
    };
    tick();
    const timer = window.setInterval(tick, 250);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [timerRunning, deadline]);
  function toggleTimer() {
    if (timerRunning) {
      setTimerRunning(false);
      setDeadline(null);
    } else if (seconds > 0) {
      setDeadline(Date.now() + seconds * 1000);
      setTimerRunning(true);
    }
  }

  function start() {
    try {
      const list = namesFromInput(names);
      const next = newGame(list, challenge?.mode ?? mode, challenge?.seed ?? createSeed(), Date.now(), toast, challenge?.rules ?? [], challenge?.generation ?? 0, challenge?.theme ?? theme);
      setGame(next);
      setSeconds(currentCard(next)?.seconds ?? 0);
      setTimerRunning(false);
      setDeadline(null);
      setError("");
      setShareUrl("");
      setPreviousGame(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Controleer de namen."); }
  }
  function next(success: boolean) {
    if (!game) return;
    const updated = advance(game, success);
    setGame(updated);
    setSeconds(currentCard(updated)?.seconds ?? 0);
    setTimerRunning(false);
    setDeadline(null);
  }
  function restart() {
    if (game && game.round < ROUND_COUNT && !window.confirm("Je huidige spel stopt. Wil je opnieuw beginnen?")) return;
    setGame(null);
    setChallenge(null);
    setShareUrl("");
    window.history.replaceState(null, "", "/party");
    setTimerRunning(false);
    setDeadline(null);
    setError("");
  }

  function makeRemix() {
    if (!game) return;
    const next = remix(game, selectedRule);
    const url = window.location.origin + "/party?c=" + challengeCode(next);
    setShareUrl(url);
    setShareMessage("");
  }
  async function share() {
    if (!shareUrl) return;
    try {
      if (navigator.share) await navigator.share({title:"Speel onze PromptPlay variant",url:shareUrl});
      else { await navigator.clipboard.writeText(shareUrl); setShareMessage("Link gekopieerd."); }
    } catch (error) {
      if ((error as Error).name !== "AbortError") setShareMessage("Selecteer de link hieronder en kopieer hem.");
    }
  }
  if (!ready) return <main className="party-shell"><p>Spel laden…</p></main>;
  const card = game ? currentCard(game) : null;
  const finished = !!game && game.round === ROUND_COUNT;
  const leaders = finished ? Math.max(...game.points) : 0;
  const activeTheme = game?.theme ?? challenge?.theme ?? theme;
  return (
    <main className={`party-shell ${activeTheme === "christmas" ? "party-christmas" : ""}`}>
      <header className="party-head">
        <Link href="/" className="party-back">← PromptPlay</Link>
        <span>Samen spelen</span>
      </header>
      {!game && <section className="party-panel">
        <p className="party-eyebrow">Direct een spel op één telefoon</p>
        <h1>{activeTheme === "christmas" ? "Kerstspel voor jullie groep" : "Een ronde voor jullie groep"}</h1>
        {invalidLink && <p role="alert" className="party-error">Deze spellink is ongeldig. Start een nieuw spel of vraag om een nieuwe link.</p>}
        {challenge && <div className="party-challenge"><strong>Uitdaging versie {challenge.generation}</strong><p>Speel deze variant met je eigen groep. Thema: {challenge.theme === "christmas" ? "Kerst" : "Klassiek"}. Regels: {challenge.rules.length ? challenge.rules.map(rule => RULE_LABELS[rule]).join(", ") : "standaard"}.</p></div>}
        <p>Vul twee tot acht namen in. Je krijgt tien verschillende opdrachten. Geef de telefoon door als de volgende speler aan de beurt is.</p>
        {previousGame && <button className="secondary" onClick={() => {setGame(previousGame);setSeconds(currentCard(previousGame)?.seconds ?? 0);setChallenge(null);setPreviousGame(null);window.history.replaceState(null,"","/party");}}>Hervat je vorige spel</button>}
        <label htmlFor="party-names">Namen, één per regel</label>
        <textarea id="party-names" value={names} onChange={e => setNames(e.target.value)} maxLength={200} rows={5} placeholder={"Tom\nAlex\nSam"} />
        {!challenge && <fieldset className="party-options">
          <legend>Kies een thema</legend>
          <label><input type="radio" name="theme" checked={theme === "classic"} onChange={() => setTheme("classic")} /> Klassiek</label>
          <label><input type="radio" name="theme" checked={theme === "christmas"} onChange={() => setTheme("christmas")} /> Kerst, met eigen opdrachten</label>
        </fieldset>}
        {!challenge && <fieldset className="party-options">
          <legend>Kies je spel</legend>
          <label><input type="radio" name="mode" checked={mode === "mix"} onChange={() => setMode("mix")} /> Actie en raadspel</label>
          <label><input type="radio" name="mode" checked={mode === "talk"} onChange={() => setMode("talk")} /> Praatspel</label>
        </fieldset>}
        <label className="party-check"><input type="checkbox" checked={toast} onChange={e => setToast(e.target.checked)} /> Toon optioneel een proostmoment na een ronde</label>
        <p className="party-note">Een drankje is nooit nodig. Iedereen kiest zelf wat die drinkt of slaat over. Namen blijven op deze telefoon.</p>
        {error && <p className="party-error" role="alert">{error}</p>}
        <button className="party-main" onClick={start}>Start het spel</button>
      </section>}
      {game && card && <section className="party-panel" aria-live="polite">
        {game.theme === "christmas" && <p className="party-eyebrow">Kersteditie</p>}
        {!!game.rules?.length && <p className="party-note">Versie {game.generation}: {game.rules.map(rule => RULE_LABELS[rule]).join(", ")}</p>}
        <div className="party-progress"><span>Ronde {game.round + 1} van {ROUND_COUNT}</span><span>{card.kind}</span></div>
        <div className="party-bar"><span style={{ width: `${(game.round / ROUND_COUNT) * 100}%` }} /></div>
        <p className="party-eyebrow">Geef de telefoon aan</p>
        <h1>{game.names[playerIndex(game)]}</h1>
        <p className="party-card">{card.text}</p>
        <div className="party-timer">
          <span aria-label={`${seconds} seconden over`}>{seconds}s</span>
          <button className="secondary" onClick={toggleTimer} disabled={seconds === 0}>{timerRunning ? "Pauzeer" : "Start timer"}</button>
          <button className="secondary" onClick={() => { setSeconds(card.seconds); setTimerRunning(false); setDeadline(null); }}>Opnieuw</button>
        </div>
        <p className="party-note">De groep beslist of de opdracht gelukt is. Overslaan mag altijd.</p>
        <div className="party-actions"><button className="party-main" onClick={() => next(true)}>Gelukt, volgend</button><button className="secondary" onClick={() => next(false)}>Sla over</button></div>
        {game.toast && <p className="party-note">Na de ronde mag je samen proosten, ook zonder alcohol. Dit geeft geen punten.</p>}
        <button className="party-reset" onClick={restart}>Spel stoppen</button>
      </section>}
      {finished && <section className="party-panel">
        <p className="party-eyebrow">Tien rondes gespeeld</p>
        <h1>Goed gespeeld</h1>
        <p>{game.names.filter((_, i) => game.points[i] === leaders).join(" en ")} {game.names.filter((_, i) => game.points[i] === leaders).length === 1 ? "heeft" : "hebben"} de meeste punten.</p>
        <ul className="party-scores">{game.names.map((name, i) => <li key={i}><span>{name}</span><strong>{game.points[i]} punten</strong></li>)}</ul>
        <div className="party-remix">
          <h2>Geef dit spel door</h2>
          <p>Verander één regel. De volgende groep krijgt een nieuwe versie en speelt met eigen namen.</p>
          <fieldset className="party-options"><legend>Kies een regel om aan of uit te zetten</legend>
            {RULES.map(rule => <label key={rule}><input type="radio" name="remix-rule" checked={selectedRule === rule} onChange={() => {setSelectedRule(rule);setShareUrl("");}} /> {RULE_LABELS[rule]} {game.rules?.includes(rule) ? "(nu aan)" : ""}</label>)}
          </fieldset>
          <button className="party-main" onClick={makeRemix}>Maak de volgende versie</button>
          {shareUrl && <div className="party-share"><p>Versie {Math.min(9999,(game.generation ?? 0)+1)} is klaar. Stuur deze link naar een andere groep.</p>
            <input aria-label="Deelbare spellink" value={shareUrl} readOnly onFocus={e => e.currentTarget.select()} />
            <button className="secondary" onClick={share}>Deel of kopieer link</button>
            {shareMessage && <p role="status">{shareMessage}</p>}
            <button className="secondary" onClick={() => {const next = remix(game,selectedRule);const again = newGame(game.names,next.mode,next.seed,Date.now(),game.toast,next.rules,next.generation,next.theme ?? "classic");setGame(again);setSeconds(currentCard(again)?.seconds ?? 0);setTimerRunning(false);setDeadline(null);setShareUrl("");}}>Test deze versie zelf</button>
          </div>}
        </div>
        <button className="party-main" onClick={() => { const again = newGame(game.names, game.mode, createSeed(), Date.now(), game.toast, game.rules ?? [], game.generation ?? 0, game.theme ?? "classic"); setGame(again); setSeconds(currentCard(again)?.seconds ?? 0); setTimerRunning(false); setDeadline(null); }}>Speel nog een keer</button>
        <button className="party-reset" onClick={restart}>Andere spelers</button>
      </section>}
    </main>
  );
}
