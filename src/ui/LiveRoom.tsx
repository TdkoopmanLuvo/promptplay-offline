"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { drawWorld } from "@/render/canvas-renderer";
import { TICK_HZ, type World } from "@/engine";
import { musicPlayer } from "@/music/player";
import { encodeMusic, type MusicSettings } from "@/music/settings";
import { adaptivePackFor, onAdaptivePacks, setAdaptivePack, splitAccents, splitPack } from "@/music/adaptive";
import { finaleSeconds } from "@/music/soundtrack";
import { MusicControls } from "./MusicControls";
import { MusicPicker } from "./MusicPicker";
import { t } from "@/i18n/lang";
import { roomStandings, recordBest } from "./room-ambition";

type RoomState = { roomId: string; playerId: number; playerCount: number; series: { round: number; wins: number[]; target?: number; number?: number; champion?: number | null }; simplified?: boolean; title?: string; status: "waiting" | "playing" | "ended"; rush: { votes: number; needed: number; hasVoted: boolean; activated: boolean; secondsLeft: number }; music: MusicSettings | null; musicStartAt: number | null; serverNow: number; musicPack: { code: string; layerFrames: number; rate?: number; bpm: number; bars: number; label: string; accents?: { fill?: number; ending?: number } } | null; roundSec: number; world: (Omit<World, "floor" | "warning" | "rng"> & { floor: number[]; warning: number[] }) | null };
type Joined = { roomId: string; token: string; playerId: number; state: RoomState };
/** Local monotonic clock in ms (not affected by system clock changes). */
const localNow = () => performance.timeOrigin + performance.now();
/**
 * Server-time estimate from the room responses we already poll (no extra
 * requests): offset = serverNow − midpoint of the request. The sample with the
 * lowest round trip wins; its error is at most half that round trip.
 */
const serverClock = { offset: 0, rtt: Infinity, now: () => localNow() + serverClock.offset };
function observe(sentAt: number, receivedAt: number, serverNow: unknown) {
  if (typeof serverNow !== "number") return;
  const rtt = receivedAt - sentAt;
  if (rtt >= serverClock.rtt - 5) return;
  serverClock.rtt = rtt;
  serverClock.offset = serverNow - (sentAt + receivedAt) / 2;
  musicPlayer().resync();
}
const request = async (body: Record<string, unknown>) => {
  const sentAt = localNow();
  const res = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const result = await res.json();
  if (!res.ok) throw new Error(String(result.error ?? "unavailable"));
  observe(sentAt, localNow(), (result.state ?? result).serverNow);
  return result;
};

export function LiveRoom() {
  const [joined, setJoined] = useState<Joined | null>(null);
  const [state, setState] = useState<RoomState | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [voting, setVoting] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const keys = useRef(new Set<string>());
  const inFlight = useRef(false);
  const joinedRef = useRef<Joined | null>(null);
  useEffect(() => {
    let active = true;
    const url = new URL(window.location.href);
    const roomId = url.searchParams.get("r");
    let stored: string | null = null;
    try { stored = roomId ? localStorage.getItem(`promptplay.room.${roomId}`) : null; } catch { /* Private browsing may block storage. */ }
    const resume = new URLSearchParams(url.hash.slice(1)).get("resume") ?? stored;
    void request(roomId ? { action: "join", roomId, ...(resume ? { token: resume } : {}) } : { action: "create" })
      .then((result: Joined) => {
        if (!active) return;
        try { localStorage.setItem(`promptplay.room.${result.roomId}`, result.token); } catch { /* The private resume link still works. */ }
        window.history.replaceState(null, "", `/room?r=${result.roomId}`);
        joinedRef.current = result;
        setJoined(result);
        setState(result.state);
      }).catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
      keys.current.add(e.key.toLowerCase());
    };
    const up = (e: KeyboardEvent) => { keys.current.delete(e.key.toLowerCase()); };
    const clear = () => keys.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", clear); document.removeEventListener("visibilitychange", clear); };
  }, []);

  useEffect(() => {
    if (!joined) return;
    const interval = state?.status === "playing" ? 120 : 1000;
    const timer = window.setInterval(() => {
      if (inFlight.current || !joinedRef.current) return;
      inFlight.current = true;
      const k = keys.current;
      const input = {
        dx: Number(k.has("arrowright") || k.has("d")) - Number(k.has("arrowleft") || k.has("a")),
        dy: Number(k.has("arrowdown") || k.has("s")) - Number(k.has("arrowup") || k.has("w")),
        dash: k.has(" "), jump: k.has("j"), fire: k.has("f"),
      };
      void request({ action: "tick", roomId: joinedRef.current.roomId, token: joinedRef.current.token, input })
        .then((next: RoomState) => { setState(next); setError(""); })
        .catch((e) => { if (e.message === "forbidden" || e.message === "not_found") joinedRef.current = null; setError(e.message); })
        .finally(() => { inFlight.current = false; });
    }, interval);
    return () => window.clearInterval(timer);
  }, [joined, state?.status]);

  useEffect(() => {
    if (!state?.world || !canvas.current) return;
    const ctx = canvas.current.getContext("2d");
    if (!ctx) return;
    const w = { ...state.world, floor: Uint8Array.from(state.world.floor), warning: Uint8Array.from(state.world.warning), rng: { events: { s: 0 }, spawn: { s: 0 }, bots: { s: 0 }, enemies: { s: 0 } } } as World;
    const tile = Math.floor(Math.min(640 / w.width, 560 / w.height));
    canvas.current.width = w.width * tile;
    canvas.current.height = w.height * tile;
    drawWorld(ctx, w, tile);
  }, [state]);

  // Shared adaptive AI soundtrack: the maker shares their pack; every phone fetches it once and plays it on the
  // same server-time grid, so the layer changes (start, boost, finale, end) happen on the same beat everywhere.
  const code = state?.music ? encodeMusic(state.music) : "";
  const pack = useSyncExternalStore(onAdaptivePacks, () => (code ? adaptivePackFor(code) : null), () => null);
  const [packNote, setPackNote] = useState("");
  const sharing = useRef("");
  useEffect(() => {
    const source = pack?.jobId ? { jobId: pack.jobId } : pack?.libraryId ? { libraryId: pack.libraryId } : null;
    if (!joined || joined.playerId !== 0 || !state?.music || state.status === "playing" || !pack || !source) return;
    const key = pack.jobId ?? `library:${pack.libraryId}`;
    if (state.musicPack?.code === code || sharing.current === key) return;
    sharing.current = key;
    void request({ action: "set_music_pack", roomId: joined.roomId, token: joined.token, ...source })
      .then((next: RoomState) => { setState(next); setPackNote(t("Je AI-soundtrack is gedeeld met de kamer.", "Your AI soundtrack is shared with the room.")); })
      .catch(() => { sharing.current = ""; setPackNote(t("De AI-soundtrack kon niet gedeeld worden; de kamer speelt de gewone soundtrack.", "The AI soundtrack could not be shared; the room plays the normal soundtrack.")); });
  }, [joined, state?.music, state?.musicPack?.code, state?.status, pack, code]);
  const fetching = useRef("");
  useEffect(() => {
    const shared = state?.musicPack;
    if (!joined || !shared || shared.code !== code || adaptivePackFor(code) || fetching.current === code) return;
    fetching.current = code;
    void (async () => {
      try {
        const res = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "music_pack", roomId: joined.roomId, token: joinedRef.current?.token ?? joined.token }), cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const all = await musicPlayer().decode(await res.arrayBuffer());
        const ctx = musicPlayer().audioContext();
        if (!ctx) throw new Error("audio");
        setAdaptivePack(code, { buffers: splitPack(ctx, all, shared.layerFrames, shared.rate), accents: splitAccents(ctx, all, shared.layerFrames, shared.accents, shared.rate), bpm: shared.bpm, bars: shared.bars, label: shared.label });
        setPackNote(t("De AI-soundtrack van de maker is binnen: alle telefoons wisselen samen van laag.", "The maker's AI soundtrack has arrived: all phones switch layers together."));
      } catch { fetching.current = ""; setPackNote(t("De AI-soundtrack kon niet geladen worden; je hoort de gewone soundtrack.", "The AI soundtrack could not be loaded; you hear the normal soundtrack.")); }
    })();
  }, [joined, state?.musicPack, code]);

  // Music: every device plays the same settings on the same server-time grid.
  const heardTick = useRef(-1);
  useEffect(() => {
    const player = musicPlayer();
    const music = state?.music;
    const roundKey = joined && state ? `room:${joined.roomId}:${state.series.round}` : null;
    if (!music || !state || !roundKey || state.musicStartAt === null || state.status === "waiting") {
      if (player.status().key?.startsWith("room:")) player.stop();
      return;
    }
    const current = player.status().key;
    // The shared AI pack arrived after this round's music had started (late join, reload): switch to it, in step.
    if (current === roundKey && pack && !player.status().ai && state.status === "playing") player.stop();
    if (player.status().key !== roundKey && state.status === "playing") {
      player.play(music, { key: roundKey, clock: serverClock.now, startAt: state.musicStartAt });
      heardTick.current = state.world?.tick ?? 0;
    }
    if (player.status().key !== roundKey) return;
    const w = state.world;
    if (w && w.feed.some((f) => f.kind === "pickup" && f.tick > heardTick.current)) player.pickup();
    if (w) heardTick.current = w.tick;
    player.setRush(state.rush.activated && state.rush.secondsLeft > 0);
    // The last seconds of the round: the busy groove (or the intense AI layer), on every phone at once.
    if (w && w.phase === "playing" && (w.tick - w.playStartTick) / TICK_HZ >= state.roundSec - finaleSeconds(state.roundSec)) player.setFinale(true);
    if (state.status === "ended") player.end();
  }, [state, joined, pack]);
  useEffect(() => () => { if (musicPlayer().status().key?.startsWith("room:")) musicPlayer().stop(); }, []);

  async function chooseMusic(music: MusicSettings | null) {
    if (!joined) return;
    try { setState(await request({ action: "set_music", roomId: joined.roomId, token: joined.token, music })); setError(""); }
    catch (e) { setError((e as Error).message); }
  }

  async function start() {
    musicPlayer().unlock();
    if (!joined) return;
    try { setState(await request({ action: "start", roomId: joined.roomId, token: joined.token })); setError(""); }
    catch (e) { setError((e as Error).message); }
  }
  async function vote() {
    if (state?.music) musicPlayer().unlock();
    if (!joined || voting) return;
    setVoting(true);
    try { setState(await request({ action: "vote_rush", roomId: joined.roomId, token: joined.token })); setError(""); }
    catch (e) { setError((e as Error).message); }
    finally { setVoting(false); }
  }
  async function copy(link: string) {
    try { await navigator.clipboard.writeText(link); setCopied(true); }
    catch { setError(t("Kopieer de link uit de adresbalk.", "Copy the link from the address bar.")); }
  }
  const invite = joined ? `${typeof window === "undefined" ? "" : window.location.origin}/room?r=${joined.roomId}` : "";
  const resume = joined ? `${invite}#resume=${joined.token}` : "";
  const world = state?.world;
  const remaining = world ? Math.max(0, Math.ceil((world.spec.round.maxDurationSec * TICK_HZ - Math.max(0, world.tick - world.playStartTick)) / TICK_HZ)) : 0;
  const controls = [
    { label: "↑", key: "arrowup" }, { label: "←", key: "arrowleft" },
    { label: "↓", key: "arrowdown" }, { label: "→", key: "arrowright" },
  ];
  const me = joined?.playerId ?? -1;
  const standing = world && state ? roomStandings(world.players.map((p) => p.points), me, state.status === "ended") : null;
  const target = state?.series.target ?? 3;
  const champion = state?.series.champion ?? null;
  const roundWinners = world?.result?.winners ?? [];
  const best = state?.status === "ended" && world && me >= 0 ? recordBest(state.title ?? "live", state.series.round, world.players[me]?.points ?? 0) : null;
  return <main className="page studio live-room">
    <header className="studio-top"><p className="eyebrow"><a href="/">PromptPlay</a> · {t("samen spelen", "play together")}</p></header>
    <section className="result">
      <h1>{state?.title ?? "Live Coin Race"}</h1>
      <p>{t(`Iedereen speelt tegelijk op een eigen telefoon of pc. Verzamel de meeste munten. Wie het eerst ${target} rondes wint, is kampioen van de kamer.`, `Everyone plays at the same time on their own phone or computer. Collect the most coins. The first to win ${target} rounds is champion of the room.`)}</p>
      {state?.simplified && <p className="muted small" data-testid="room-simplified">{t("Online spelen jullie de muntenrace van deze game: zelfde arena en munten, zonder vijanden, valkuilen en extra regels.", "Online you play this game's coin race: same arena and coins, without enemies, traps and extra rules.")}</p>}
      {!joined && !error && <p role="status">{t("Kamer openen...", "Opening room...")}</p>}
      {error && <p className="notice" role="alert">{error === "not_found" ? t("Deze kamer is verlopen. Open een nieuwe ronde.", "This room has expired. Open a new round.") : `${t("Kamer niet beschikbaar", "Room not available")}: ${error}`}</p>}
      {error && !joined && <p><a href="/room">{t("Nieuwe kamer openen", "Open a new room")}</a></p>}
      {joined && <>
        <p>{t(`Jij bent speler ${joined.playerId + 1}. ${state?.playerCount ?? 1} van 4 spelers in de kamer.`, `You are player ${joined.playerId + 1}. ${state?.playerCount ?? 1} of 4 players in the room.`)}</p>
        <p>{t("Stuur deze link naar vrienden.", "Send this link to friends.")} <button onClick={() => void copy(invite)}>{t("Kopieer uitnodiging", "Copy invitation")}</button> {copied ? t("Gekopieerd", "Copied") : ""}</p>
        <p><a href={invite}>{invite}</a></p>
        <p>{t("Verder spelen op een ander apparaat.", "Continue on another device.")} <button onClick={() => void copy(resume)}>{t("Kopieer jouw privé vervolg-link", "Copy your private resume link")}</button></p>
        {state?.music && <MusicControls music={state.music} />}
        {joined.playerId === 0 && state?.status !== "playing" && <MusicPicker value={state?.music ?? null} onChange={(m) => void chooseMusic(m)} />}
        {joined.playerId !== 0 && !state?.music && <p className="muted small">{t("Deze kamer speelt zonder muziek.", "This room plays without music.")}</p>}
        {state?.musicPack && <p className="muted small" data-testid="room-ai-soundtrack"><strong>{state.musicPack.label}</strong> · {t("AI-soundtrack die meebeweegt, gedeeld met de kamer", "AI soundtrack that moves with the game, shared with the room")}{pack ? t(" · geladen", " · loaded") : t(" · wordt geladen…", " · loading…")}</p>}
        {packNote && <p className="muted small" role="status">{packNote}</p>}
        {state?.status === "waiting" && joined.playerId === 0 && <button className="primary-lg" disabled={(state.playerCount ?? 0) < 2} onClick={() => void start()}>{t("Start ronde", "Start round")}</button>}
        {state?.status === "waiting" && joined.playerId !== 0 && <p role="status">{t("Wacht tot de maker de ronde start.", "Wait until the maker starts the round.")}</p>}
        {state?.status === "ended" && joined.playerId === 0 && <button className="primary-lg" onClick={() => void start()}>{champion !== null ? t("Nieuwe reeks starten", "Start a new series") : t("Speel nog een ronde", "Play another round")}</button>}
        {state?.status === "ended" && joined.playerId !== 0 && <p role="status">{t("Wacht tot de maker een nieuwe ronde start.", "Wait until the maker starts a new round.")}</p>}
        {state && state.playerCount > 1 && <div className="room-series" data-testid="room-series">
          <p className="room-series-title">{t(`Reeks ${state.series.number ?? 1} · eerst ${target} rondes gewonnen`, `Series ${state.series.number ?? 1} · first to ${target} round wins`)}</p>
          <ol>
            {state.series.wins.map((wins, player) => <li key={player} className={player === me ? "me" : ""}>
              <span>{player === me ? t(`Jij (speler ${player + 1})`, `You (player ${player + 1})`) : t(`Speler ${player + 1}`, `Player ${player + 1}`)}</span>
              <span aria-label={t(`${wins} van ${target} rondes`, `${wins} of ${target} rounds`)}>{"🏆".repeat(Math.min(wins, target))}{"·".repeat(Math.max(0, target - wins))}</span>
            </li>)}
          </ol>
        </div>}
        {champion !== null && state?.status === "ended" && <p className="room-champion" role="status" data-testid="room-champion">{champion === me ? t("🏆 Jij bent kampioen van de kamer!", "🏆 You are champion of the room!") : t(`🏆 Speler ${champion + 1} is kampioen van de kamer! Volgende reeks: neem revanche.`, `🏆 Player ${champion + 1} is champion of the room! Next series: get your revenge.`)}</p>}
        {world && <>
          <p>{t("Ronde", "Round")} {state?.series.round}</p>
          <p role="status">{state?.status === "ended" ? (champion !== null ? t("Reeks voorbij.", "Series over.") : t(`Ronde voorbij. Nog ${target - Math.max(...(state?.series.wins ?? [0]))} ronde(s) tot een kampioen.`, `Round over. ${target - Math.max(...(state?.series.wins ?? [0]))} more round win(s) to a champion.`)) : t(`Nog ${remaining} seconden`, `${remaining} seconds left`)}</p>
          <div className="ideas" data-testid="rush-vote">
            <p>{t("Stem samen voor 10 seconden versnelling. Een meerderheid beslist, één keer per ronde.", "Vote together for 10 seconds of speed-up. A majority decides, once per round.")}</p>
            {state?.rush.activated ? <p role="status">{state.rush.secondsLeft > 0 ? t(`Versnelling actief, nog ${state.rush.secondsLeft} seconden.`, `Speed-up active, ${state.rush.secondsLeft} seconds left.`) : t("Versnelling gebruikt.", "Speed-up used.")}</p> : <>
              <p role="status">{state?.rush.votes ?? 0} {t("van", "of")} {state?.rush.needed ?? 0} {t("stemmen", "votes")}.</p>
              <button className="secondary" disabled={voting || state?.rush.hasVoted || world.phase !== "playing"} onClick={() => void vote()}>
                {state?.rush.hasVoted ? t("Jouw stem is geteld", "Your vote is counted") : t("Stem voor versnelling", "Vote for speed-up")}
              </button>
            </>}
          </div>
          <div className="game"><canvas ref={canvas} style={{ maxWidth: "100%", height: "auto", display: "block", margin: "auto" }} aria-label="Live arena" /></div>
          {standing && <p className="room-standing" data-testid="room-standing">{standing.text}</p>}
          <p className="muted small">{world.players.map((p) => p.id === me ? t(`Jij: ${p.points}`, `You: ${p.points}`) : t(`Speler ${p.id + 1}: ${p.points}`, `Player ${p.id + 1}: ${p.points}`)).join(" · ")}</p>
          {world.result && <p className="room-winner" role="status">{roundWinners.includes(me) ? t("🎉 Jij wint deze ronde!", "🎉 You win this round!") : t(`Speler ${roundWinners.map((n) => n + 1).join(" en ")} wint deze ronde.`, `Player ${roundWinners.map((n) => n + 1).join(" and ")} wins this round.`)}</p>}
          {best && best.best > 0 && <p className="muted small" data-testid="room-best">{best.isNew ? t(`Nieuw record op dit apparaat: ${best.best} munten!`, `New record on this device: ${best.best} coins!`) : t(`Jouw record: ${best.best} munten. Kun je het verbreken?`, `Your record: ${best.best} coins. Can you beat it?`)}</p>}
          <p>{t("Pc: WASD of pijltjes. Telefoon: knoppen hieronder.", "Computer: WASD or arrow keys. Phone: buttons below.")}</p>
          <div data-testid="live-touch-controls" style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "center" }}>
            {controls.map(c => <button key={c.key} style={{ minWidth: 64, minHeight: 64, touchAction: "none" }}
              onPointerDown={(e) => { e.preventDefault(); keys.current.add(c.key); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* WebKit: not capturable */ } }}
              onPointerUp={() => keys.current.delete(c.key)} onPointerCancel={() => keys.current.delete(c.key)}>{c.label}</button>)}
          </div>
        </>}
      </>}
    </section>
  </main>;
}
