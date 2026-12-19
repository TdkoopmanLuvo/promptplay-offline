"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createWorld, DT, InputRecorder, levelBonus, multiplierFor, newArcade, passed, score, step, TICK_HZ, trackArcade, type FeedItem, type World } from "@/engine";
import { drawWorld } from "@/render/canvas-renderer";
import { GameFx } from "@/render/fx";
import { brandPalette } from "./brand";
import { bindingLabel, isTypingTarget, KeyboardInput, KEY_BINDINGS } from "@/render/input";
import { PALETTES, type Palette } from "@/render/themes";
import type { GameSpec } from "@/spec/schema";
import { actionLabel, scoreText } from "./labels";
import { musicPlayer } from "@/music/player";
import { encodeMusic, type MusicSettings } from "@/music/settings";
import { CUE_SECONDS, finaleSeconds } from "@/music/soundtrack";
import { MusicControls } from "./MusicControls";
import { t } from "@/i18n/lang";

interface HudPlayer {
  id: number;
  controller: "human" | "bot";
  binding: string | null;
  alive: boolean;
  lives: number;
  score: number;
  shield: boolean;
}

interface Hud {
  phase: World["phase"];
  timeLabel: string;
  nextEvent: string | null;
  humansOut: boolean;
  players: HudPlayer[];
  feed: FeedItem[];
  winners: number[] | null;
  reason: string | null;
  /** Fan games: level points and the current combo multiplier. */
  arcade: { points: number; multiplier: number } | null;
}

function timeLabel(w: World): string {
  const elapsed = Math.max(0, w.tick - w.playStartTick) / TICK_HZ;
  const wc = w.spec.winCondition;
  const limit = wc.type === "last_alive" ? w.spec.round.maxDurationSec : wc.seconds;
  const left = Math.max(0, Math.ceil(limit - elapsed));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

function nextEventLabel(w: World): string | null {
  let best: { tick: number; label: string } | null = null;
  w.spec.events.forEach((e, i) => {
    const t = w.nextEffect[i]!;
    if (t >= 0 && (!best || t < best.tick)) best = { tick: t, label: actionLabel(e.action) };
  });
  if (!best) return null;
  const { tick, label } = best;
  return `${label} in ${Math.max(0, Math.ceil((tick - w.tick) / TICK_HZ))}s`;
}

function snapshot(w: World, humanIds: number[], arcade: { points: number; chain: number } | null = null): Hud {
  return {
    arcade: arcade ? { points: arcade.points, multiplier: multiplierFor(arcade.chain) } : null,
    phase: w.phase,
    timeLabel: timeLabel(w),
    nextEvent: w.phase === "ended" ? null : nextEventLabel(w),
    humansOut: humanIds.length > 0 && humanIds.every((id) => !w.players[id]!.alive),
    players: w.players.map((p) => {
      const k = humanIds.indexOf(p.id);
      return {
        id: p.id,
        controller: p.controller,
        binding: k >= 0 ? bindingLabel(k, w.spec.players.abilities, w.spec.players.attack !== null, humanIds.length) : null,
        alive: p.alive,
        lives: p.lives,
        score: score(w, p),
        shield: p.shield,
      };
    }),
    feed: w.feed.slice(-4).reverse(),
    winners: w.result?.winners ?? null,
    reason: w.result?.reason ?? null,
  };
}

/** Optional round hooks (used by the sponsor-pilot preview for a local test count; no analytics). */
/** What the first human player achieved in a round (for the fan page's result card; nothing is sent anywhere). */
export interface RoundResult {
  won: boolean;
  score: number;
  seconds: number;
  /** Fan games (levels): points with combos and the level bonus, and the recorded keys for the ranking check. */
  arcade?: { points: number; bonus: number; bestChain: number; passed: boolean; inputs: string };
}

export interface RoundHooks {
  onRoundStart?: () => void;
  onRoundEnd?: (result: RoundResult) => void;
}

/** On-screen touch buttons: the Neon Escape challenge and sponsor preview always; the studio on touch screens (src/ui/touch.ts). */
export interface ViewOptions extends RoundHooks {
  touchControls?: boolean;
  revealArenaOnTouch?: boolean;
  /** Music chosen for this game; absent or null means a silent game, exactly as before. */
  music?: MusicSettings | null;
  /** A maker's photo shown behind the arena (fan games by photographers); the floor is drawn see-through. */
  backdrop?: string | null;
  /** The artist's colour ("#rrggbb"): floor, edges and background are tinted with it. */
  brand?: string | null;
  /** Branded games: colours and coin look that replace the theme's (applied after `brand`). */
  palette?: Partial<Palette> | null;
  /** Fan games: arcade points and levels. The keys are recorded (only to check a ranking score; nothing else). */
  arcade?: { level: number; onContinue?: (result: RoundResult) => void } | null;
}

let localRound = 0;

export function GameView({ spec, onRoundStart, onRoundEnd, touchControls: showTouch = false, revealArenaOnTouch = false, music = null, backdrop = null, brand = null, palette = null, arcade = null }: { spec: GameSpec } & ViewOptions) {
  const arcadeLevel = arcade?.level ?? 0;
  const arcadeRef = useRef(arcade);
  arcadeRef.current = arcade;
  const lastResult = useRef<RoundResult | null>(null);
  const musicKey = music ? encodeMusic(music) : null;
  const hooks = useRef<RoundHooks>({});
  hooks.current = { onRoundStart, onRoundEnd };
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [runId, setRunId] = useState(0);
  const [hud, setHud] = useState<Hud | null>(null);
  const [paused, setPaused] = useState(false);
  const touchKeys = useRef(new Map<number, string>());
  const songRef = useRef<string | null>(null);
  const worldRef = useRef<World | null>(null);
  const pausedRef = useRef(false);
  const resetClockRef = useRef(true);
  const pauseGame = useCallback((value: boolean) => {
    touchKeys.current.clear();
    pausedRef.current = value;
    resetClockRef.current = true;
    setPaused(value);
    if (songRef.current && musicPlayer().status().key === songRef.current) musicPlayer().setPaused(value);
    if (!value) canvasRef.current?.focus({ preventScroll: true });
  }, []);
  const tile = Math.floor(Math.min(640 / spec.arena.width, 560 / spec.arena.height));
  // Draw at the screen's pixel density (max 2) so the arena is sharp on phones and retina screens.
  const [dpr, setDpr] = useState(1);
  useEffect(() => setDpr(Math.min(2, Math.max(1, Math.round((window.devicePixelRatio || 1) * 2) / 2))), []);
  const drawTile = tile * dpr;
  // Read by the running round each frame: a change in pixel density (set after mount) must not restart the round,
  // or the music would keep following the old round's clock (seen on phones in CI, 4 Dec).
  const drawTileRef = useRef(drawTile);
  drawTileRef.current = drawTile;
  const repaintRef = useRef<(() => void) | null>(null);
  // Resizing the canvas clears it: paint once at the new density (also while paused).
  useEffect(() => {
    const frame = requestAnimationFrame(() => repaintRef.current?.());
    return () => cancelAnimationFrame(frame);
  }, [drawTile]);
  const basePal = brand ? brandPalette(PALETTES[spec.arena.theme], brand) : PALETTES[spec.arena.theme];
  const pal = palette ? { ...basePal, ...palette } : basePal;
  const hasBackdrop = Boolean(backdrop);
  const touchBinding = KEY_BINDINGS[0];
  const touchControls: { label: string; name: string; key: string }[] = [
    { label: "↑", name: t("Omhoog", "Up"), key: touchBinding.up },
    { label: "←", name: t("Links", "Left"), key: touchBinding.left },
    { label: "↓", name: t("Omlaag", "Down"), key: touchBinding.down },
    { label: "→", name: t("Rechts", "Right"), key: touchBinding.right },
  ];
  if (spec.players.abilities.includes("dash")) touchControls.push({ label: "⚡", name: t("Sprint", "Dash"), key: touchBinding.dash });
  if (spec.players.abilities.includes("jump")) touchControls.push({ label: t("Spring", "Jump"), name: t("Springen", "Jump"), key: touchBinding.jump });
  if (spec.players.attack) touchControls.push({ label: t("Vuur", "Fire"), name: t("Schieten", "Fire"), key: touchBinding.fire });

  // The docked touch buttons cover the bottom of the screen: leave that much room at the end of the page,
  // so the last text and links can still be scrolled above them (seen in the iPhone simulation, 28 Nov).
  const docked = showTouch && spec.players.controllers.filter((controller) => controller === "human").length === 1;
  useEffect(() => {
    if (!docked) return;
    document.body.classList.add("has-touch-dock");
    return () => document.body.classList.remove("has-touch-dock");
  }, [docked]);
  useEffect(() => {
    if (!showTouch || !revealArenaOnTouch) return;
    const frame = requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      const dock = canvas?.closest(".game")?.querySelector('[data-testid="touch-dock"]');
      if (!canvas || !dock) return;
      const arena = canvas.getBoundingClientRect();
      const availableHeight = dock.getBoundingClientRect().top;
      if (arena.bottom <= availableHeight && arena.top >= 0) return;
      const targetTop = Math.max(12, (availableHeight - arena.height) / 2);
      window.scrollBy({ top: arena.top - targetTop, behavior: "auto" });
    });
    return () => cancelAnimationFrame(frame);
  }, [showTouch, revealArenaOnTouch]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const world = createWorld(spec);
    hooks.current.onRoundStart?.();
    const humanIds = world.players.filter((p) => p.controller === "human").map((p) => p.id);
    const input = new KeyboardInput();
    const detach = input.attach();
    worldRef.current = world;
    let heardTick = world.tick;
    const timedSec = spec.winCondition.type === "last_alive" ? null : Math.min(spec.round.maxDurationSec, spec.winCondition.seconds);
    pauseGame(document.hidden || !document.hasFocus());
    const me = arcadeLevel > 0 ? humanIds[0] : undefined;
    const tally = me !== undefined ? newArcade() : null;
    const recorder = new InputRecorder();
    const fx = new GameFx(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    const paint = (dt: number) => {
      const drawTile = drawTileRef.current;
      fx.update(world, drawTile, dt);
      const o = fx.offset();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.translate(o.x, o.y);
      drawWorld(ctx, world, drawTile, { backdrop: hasBackdrop, palette: pal, beforePlayers: () => fx.drawTrails(ctx, world, drawTile) });
      fx.drawOver(ctx, world, drawTile);
      ctx.restore();
    };
    paint(0);
    repaintRef.current = () => paint(0);
    setHud(snapshot(world, humanIds, tally));
    if (process.env.NODE_ENV === "development") {
      // Dev-only inspection handle for manual testing; never in production builds.
      (window as unknown as { __promptplayWorld?: World }).__promptplayWorld = world;
    }
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let lastHudTick = -1;
    let endedAt: number | null = null; // after the end, effects (confetti) play on for a moment

    const frame = (now: number) => {
      if (resetClockRef.current) {
        last = now;
        acc = 0;
        resetClockRef.current = false;
      }
      if (pausedRef.current) {
        last = now;
        raf = requestAnimationFrame(frame);
        return;
      }
      const dt = Math.min(0.25, (now - last) / 1000);
      acc += dt;
      last = now;
      while (acc >= DT) {
        const frames = input.frames(humanIds, world.players.length, [...touchKeys.current.values()]);
        if (world.phase !== "ended") {
          if (tally) recorder.push(frames[me!]);
          step(world, frames);
          if (tally) trackArcade(world, tally, me!);
        }
        acc -= DT;
      }
      paint(dt);
      if (songRef.current && endedAt === null) {
        const player = musicPlayer();
        if (world.feed.some((f) => f.kind === "pickup" && f.tick > heardTick)) player.pickup();
        heardTick = world.tick;
        player.setRush(world.speedMultiplier > 1 && world.speedUntil > world.tick);
        // A game moment (floor change, enemies, more hazards) within a few seconds: the music builds up to it.
        player.setCue(world.phase === "playing" && world.nextEffect.some((t) => t > world.tick && t - world.tick <= CUE_SECONDS * TICK_HZ));
        // Last seconds of a timed round: the music goes to its finale.
        if (timedSec !== null && world.phase === "playing" && (world.tick - world.playStartTick) / TICK_HZ >= timedSec - finaleSeconds(timedSec)) player.setFinale(true);
        if (world.phase === "ended") player.end();
      }
      if (endedAt === null && (world.tick - lastHudTick >= 6 || world.phase === "ended")) {
        lastHudTick = world.tick;
        setHud(snapshot(world, humanIds, tally));
      }
      if (world.phase !== "ended") raf = requestAnimationFrame(frame);
      else if (endedAt !== null) {
        if (now - endedAt < 2600) raf = requestAnimationFrame(frame);
      } else { // runs once per round, when it ends
        endedAt = now;
        raf = requestAnimationFrame(frame);
        const first = humanIds.length ? world.players[humanIds[0]!] : undefined;
        const bonus = tally ? levelBonus(world, me!, arcadeLevel) : 0;
        const result: RoundResult = {
          won: Boolean(world.result?.winners.some((id) => humanIds.includes(id))),
          score: first ? score(world, first) : 0,
          seconds: Math.round(Math.max(0, world.tick - world.playStartTick) / TICK_HZ),
          ...(tally ? { arcade: { points: tally.points + bonus, bonus, bestChain: tally.bestChain, passed: passed(world, me!), inputs: recorder.encode() } } : {}),
        };
        lastResult.current = result;
        hooks.current.onRoundEnd?.(result);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      detach();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- pal follows spec and brand
  }, [spec, runId, tile, pauseGame, hasBackdrop, brand, palette, arcadeLevel]);

  // Music follows game time (world ticks), so pausing the game pauses the music on the same beat.
  // Its own effect: changing the music does not restart the round, and each round starts it once.
  const musicRef = useRef(music);
  musicRef.current = music;
  useEffect(() => {
    const world = worldRef.current;
    const m = musicRef.current;
    if (!musicKey || !m || !world) return;
    const song = `local:${musicKey}:${++localRound}`;
    songRef.current = song;
    const player = musicPlayer();
    player.play(m, { key: song, clock: () => (world.tick * 1000) / TICK_HZ, startAt: (world.playStartTick * 1000) / TICK_HZ });
    player.setPaused(pausedRef.current);
    if (world.phase === "ended") player.end();
    return () => {
      if (musicPlayer().status().key === song) musicPlayer().stop();
      if (songRef.current === song) songRef.current = null;
    };
  }, [musicKey, spec, runId, tile]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      if (event.code === "KeyP" && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        pauseGame(!pausedRef.current);
      }
    };
    const onBlur = () => pauseGame(true);
    const onFocusIn = (event: FocusEvent) => {
      // A slider (the music volume) is not typing: adjusting it must not pause the round.
      const slider = event.target instanceof HTMLInputElement && event.target.type === "range";
      if (isTypingTarget(event.target) && !slider) pauseGame(true);
    };
    const onVisibility = () => {
      if (document.hidden) pauseGame(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focusin", onFocusIn);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pauseGame]);

  return (
    <div className="game">
      <div className="game-stage" data-testid={backdrop ? "game-backdrop" : undefined} style={backdrop ? { backgroundColor: pal.background, backgroundImage: `url("${backdrop}")`, backgroundSize: "cover", backgroundPosition: "center" } : { background: pal.background }}>
        <canvas
          ref={canvasRef}
          tabIndex={0}
          width={spec.arena.width * drawTile}
          height={spec.arena.height * drawTile}
          style={{ width: spec.arena.width * tile }}
          aria-label={`${t("Speelveld", "Game arena")}: ${spec.meta.title}`}
        />
        {hud?.arcade && (
          <div className="arcade-bar" data-testid="arcade-bar" aria-hidden="true">
            <span>{t(`Level ${arcadeLevel}`, `Level ${arcadeLevel}`)}</span>
            <strong data-testid="arcade-points">{hud.arcade.points}</strong>
            {hud.arcade.multiplier > 1 && <span className="arcade-combo">×{hud.arcade.multiplier}</span>}
          </div>
        )}
        {paused && !hud?.winners && (
          <div className="game-over">
            <p className="game-over-title">{t("Gepauzeerd", "Paused")}</p>
            <p>{showTouch ? t("Kies Verder als je klaar bent.", "Choose Resume when you are ready.") : t("Druk op P of kies Verder als je klaar bent.", "Press P or choose Resume when you are ready.")}</p>
            <button onClick={() => { if (music) musicPlayer().unlock(); pauseGame(false); }}>{t("Verder", "Resume")}</button>
          </div>
        )}
        {hud?.humansOut && !hud.winners && !paused && (
          <div className="out-banner">
            {t("Je bent af — de bots spelen door.", "You are out — the bots play on.")}
            <button onClick={() => { if (music) musicPlayer().unlock(); setRunId((n) => n + 1); }}>{t("Opnieuw", "Restart")}</button>
          </div>
        )}
        {hud?.winners && (
          <div className="game-over">
            <p className="game-over-title">
              {hud.players.length === 1 && hud.reason === "most_points"
                ? t(`Tijd is om! Je score: ${hud.players[0]!.score}`, `Time is up! Your score: ${hud.players[0]!.score}`)
                : hud.players.length === 1 && hud.reason === "all_eliminated"
                ? t("Je bent af — probeer het nog eens!", "You are out — try again!")
                : hud.reason === "reached_exit" && hud.winners.length === 1 && hud.players[hud.winners[0]!]?.controller === "human"
                ? t(`Ontsnapt! Speler ${hud.winners[0]! + 1} vond de uitgang`, `Escaped! Player ${hud.winners[0]! + 1} found the exit`)
                : hud.players.length === 1 && hud.reason === "time_up" && hud.winners.length === 0 && spec.winCondition.type === "reach_exit"
                ? t("De tijd is om voordat je de uitgang vond. Probeer het nog eens!", "Time ran out before you found the exit. Try again!")
                : hud.reason === "survived" && hud.winners.length > 0
                ? t(`Overleefd! ${hud.winners.map((id) => `Speler ${id + 1}`).join(" & ")} ${hud.winners.length === 1 ? "heeft" : "hebben"} het gehaald`, `Survived! ${hud.winners.map((id) => `Player ${id + 1}`).join(" & ")} made it`)
                : hud.winners.length === 0
                ? t("Niemand wint", "Nobody wins")
                : hud.winners.length === 1
                  ? t(`Speler ${hud.winners[0]! + 1}${hud.players[hud.winners[0]!]?.controller === "bot" ? " (bot)" : ""} wint!`, `Player ${hud.winners[0]! + 1}${hud.players[hud.winners[0]!]?.controller === "bot" ? " (bot)" : ""} wins!`)
                  : t(`Gedeelde winst: ${hud.winners.map((id) => `Speler ${id + 1}`).join(", ")}`, `Shared win: ${hud.winners.map((id) => `Player ${id + 1}`).join(", ")}`)}
            </p>
            {lastResult.current?.arcade && arcade && (
              <p data-testid="arcade-result">
                {lastResult.current.arcade.passed
                  ? t(`Level ${arcadeLevel} gehaald! +${lastResult.current.arcade.bonus} bonus`, `Level ${arcadeLevel} cleared! +${lastResult.current.arcade.bonus} bonus`)
                  : t(`${lastResult.current.arcade.points} punten in level ${arcadeLevel}`, `${lastResult.current.arcade.points} points in level ${arcadeLevel}`)}
              </p>
            )}
            {arcade?.onContinue && lastResult.current?.arcade ? (
              <button data-testid="arcade-continue" onClick={() => { if (music) musicPlayer().unlock(); arcadeRef.current?.onContinue?.(lastResult.current!); }}>
                {lastResult.current.arcade.passed ? t("Volgend level", "Next level") : t("Bekijk je score", "See your score")}
              </button>
            ) : (
              <button onClick={() => { if (music) musicPlayer().unlock(); setRunId((n) => n + 1); }}>{t("Nog een keer", "Play again")}</button>
            )}
          </div>
        )}
      </div>

      <aside className="hud">
        {showTouch && spec.players.controllers.filter((controller) => controller === "human").length === 1 && (
          // Docked to the bottom of the screen so the arena and the buttons fit on one phone screen.
          <div
            role="group"
            aria-label={t("Aanraakknoppen", "Touch controls")}
            data-testid="touch-dock"
            style={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 20, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 8, padding: "10px 8px calc(10px + env(safe-area-inset-bottom))", background: "#0e0e1a" }}
          >
            <span data-testid="touch-timer" aria-hidden="true" style={{ color: "#fff", fontWeight: 700, minWidth: 44, textAlign: "center" }}>
              {hud?.timeLabel ?? "–:––"}
            </span>
            {touchControls.map(({ key, label, name }) => (
              <button
                key={key}
                type="button"
                className="secondary"
                aria-label={name}
                disabled={paused || hud?.phase === "ended"}
                style={{ width: 52, height: 52, minWidth: 52, padding: 0, fontSize: 20, fontWeight: 700, color: "#fff", background: "#2d2b55", border: "2px solid #8f8cff", borderRadius: 12, touchAction: "none", userSelect: "none", WebkitUserSelect: "none" }}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  // WebKit can refuse capture for a synthetic or already-ended touch (NotFoundError); the button works without it.
                  try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
                  touchKeys.current.set(event.pointerId, key);
                }}
                onPointerUp={(event) => { touchKeys.current.delete(event.pointerId); }}
                onPointerCancel={(event) => { touchKeys.current.delete(event.pointerId); }}
                onLostPointerCapture={(event) => { touchKeys.current.delete(event.pointerId); }}
                onContextMenu={(event) => event.preventDefault()}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="hud-row">
          <span className="hud-timer" title={t("Resterende tijd", "Time left")}>
            {hud?.timeLabel ?? "–:––"}
          </span>
          <span className="hud-buttons">
            <button className="secondary" onClick={() => { if (music) musicPlayer().unlock(); pauseGame(!pausedRef.current); }} disabled={!!hud?.winners}>
              {paused ? t("Verder", "Resume") : t("Pauze", "Pause")}
            </button>
            <button className="secondary" onClick={() => { if (music) musicPlayer().unlock(); setRunId((n) => n + 1); }}>
              {t("Opnieuw", "Restart")}
            </button>
          </span>
        </div>
        {music && <MusicControls music={music} />}
        {hud?.nextEvent && <p className="next-event">{t("Hierna", "Next")}: {hud.nextEvent}</p>}
        <ul className="players">
          {hud?.players.map((p) => (
            <li key={p.id} className={p.alive ? "" : "out"}>
              <span className="swatch" style={{ background: pal.players[p.id] }} />
              <span className="pname">
                {t("Speler", "Player")} {p.id + 1} {p.controller === "bot" ? "· bot" : ""}
                {p.binding && !showTouch && <small>{p.binding}</small>}
              </span>
              <span className="pstat">
                <span className="lives" title={t(`nog ${p.lives} ${p.lives === 1 ? "leven" : "levens"}`, `${p.lives} ${p.lives === 1 ? "life" : "lives"} left`)}>
                  {p.alive ? "♥".repeat(p.lives) : t("af", "out")}
                </span>
                {p.shield ? <span title={t("Schild", "Shield")}>{" 🛡"}</span> : null}
                {scoreText(spec, p.score) !== null ? <span className="score">{` ${scoreText(spec, p.score)}`}</span> : null}
              </span>
            </li>
          ))}
        </ul>
        <ul className="feed" aria-live="polite">
          {hud?.feed.map((f) => (
            <li key={`${f.tick}-${f.message}`} className={`feed-${f.kind}`}>
              {f.message}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
