"use client";

import { useEffect, useState } from "react";
import type { GameSpec } from "@/spec/schema";
import { goalText } from "@/spec/describe";
import { GameRules } from "./GameRules";
import { GameView } from "./GameView";
import { gameFromCode } from "./share-game";
import { createLiveRoom } from "./create-live-room";
import { continueShared, loadHistory, loadSaved, saveHistory, saveSaved } from "./history";
import { prefersTouchControls } from "./touch";
import { decodeMusic, musicLabel as musicLabelText, type MusicSettings } from "@/music/settings";
import { musicPlayer } from "@/music/player";
import { t } from "@/i18n/lang";

export function SharedGame() {
  const [spec, setSpec] = useState<GameSpec | null>(null);
  const [status, setStatus] = useState<"loading" | "invalid" | "ready">("loading");
  const [playing, setPlaying] = useState(false);
  const [run, setRun] = useState(0);
  const [touch, setTouch] = useState(false);
  const [liveError, setLiveError] = useState("");
  const [music, setMusic] = useState<MusicSettings | null>(null);
  useEffect(() => {
    setTouch(prefersTouchControls(window));
    let active = true;
    const load = async () => {
      const params = new URLSearchParams(window.location.hash.slice(1));
      const code = params.get("g") ?? "";
      const parsed = await gameFromCode(code);
      if (!active) return;
      // Invalid or missing music settings just mean a game without music.
      setMusic(decodeMusic(params.get("m")));
      setSpec(parsed);
      setStatus(parsed ? "ready" : "invalid");
    };
    void load();
    return () => { active = false; };
  }, []);
  return (
    <main className="page studio">
      <header className="studio-top"><p className="eyebrow"><a href="/">PromptPlay</a></p></header>
      {status === "loading" && <p role="status">{t("Game laden...", "Loading game...")}</p>}
      {status === "invalid" && <div className="notice" role="alert">{t("Deze gamelink klopt niet of werkt niet meer.", "This game link is invalid or no longer works.")} <a href="/party">{t("Speel het groepsspel", "Play the group game")}</a>.</div>}
      {status === "ready" && spec && (
        <>
          <section className="result">
            <div className="result-head">
              <div><h1>{spec.meta.title}</h1><p className="desc">{goalText(spec)}</p></div>
              <button className="primary-lg" onClick={() => { if (music) musicPlayer().unlock(); setPlaying(true); setRun(n => n + 1); }}>{playing ? t("Opnieuw", "Restart") : t("Speel nu", "Play now")}</button>
            </div>
            <div className="row">
              <button onClick={() => void createLiveRoom(spec, music).catch(e => setLiveError(e.message))}>{t("Speel samen online", "Play together online")}</button>
              <button
                data-testid="shared-continue"
                onClick={() => {
                  const next = continueShared(loadHistory(), loadSaved(), spec, music);
                  if (!saveHistory(next.history) || !saveSaved(next.saved)) { setLiveError(t("Je browser kan de game niet bewaren (privémodus?).", "Your browser cannot keep the game (private mode?).")); return; }
                  window.location.assign("/");
                }}
              >{t("Verder bewerken", "Keep editing")}</button>
            </div>
            <p className="muted small">{t("Verder bewerken zet deze game in je studio op dit apparaat, bijvoorbeeld thuis na school. Je eigen open game gaat naar je opgeslagen games. Daarvoor heb je je code nodig.", "Keep editing puts this game in your studio on this device, for example at home after school. Your own open game goes to your saved games. You need your code for this.")}</p>
            {liveError && <p role="alert">{liveError}</p>}
            {music && <p className="muted small" data-testid="shared-music">{t("Met muziek", "With music")}: {musicLabelText(music)}</p>}
            <GameRules spec={spec} />
          </section>
          {playing && <GameView key={run} spec={spec} touchControls={touch} revealArenaOnTouch music={music} />}
        </>
      )}
    </main>
  );
}
