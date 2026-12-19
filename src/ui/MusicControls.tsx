"use client";

import { useEffect, useSyncExternalStore } from "react";
import { musicPlayer, type MusicStatus } from "@/music/player";
import { musicLabel, type MusicSettings } from "@/music/settings";
import { t } from "@/i18n/lang";

const serverStatus: MusicStatus = { supported: false, unlocked: false, contextState: "none", enabled: true, volume: 0.7, playing: false, key: null, style: null, bpm: null, schedulers: 0, notesScheduled: 0, rush: false, finale: false, ended: false, endScreen: false, startAt: null, elapsedSec: null, ai: null };

export function useMusicStatus(): MusicStatus {
  return useSyncExternalStore(
    (fn) => musicPlayer().subscribe(fn),
    () => musicPlayer().getSnapshot(),
    () => serverStatus,
  );
}

/** Music on/off and volume, for the device you are playing on. */
export function MusicControls({ music }: { music: MusicSettings }) {
  const status = useMusicStatus();
  const waiting = status.supported && status.enabled && !status.unlocked;
  // Browsers (iPhone in particular) only start sound after a tap: any tap on the page unlocks it.
  useEffect(() => {
    if (!waiting) return;
    const tap = () => { musicPlayer().unlock(); musicPlayer().resync(); };
    const events = ["touchend", "click", "keydown"] as const;
    for (const e of events) document.addEventListener(e, tap, { capture: true, passive: true });
    return () => { for (const e of events) document.removeEventListener(e, tap, { capture: true }); };
  }, [waiting]);
  if (!status.supported) return <p className="muted small" data-testid="music-controls">{t("Muziek wordt niet ondersteund in deze browser.", "Music is not supported in this browser.")}</p>;
  const needsTap = status.enabled && !status.unlocked;
  return (
    <div className="music-controls" data-testid="music-controls" role="group" aria-label={t("Muziek", "Music")}>
      <button
        type="button"
        className="secondary"
        aria-pressed={status.enabled}
        onClick={() => musicPlayer().setEnabled(!status.enabled)}
      >
        {status.enabled ? t("🔊 Muziek aan", "🔊 Music on") : t("🔇 Muziek uit", "🔇 Music off")}
      </button>
      <label className="music-volume">
        Volume
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={Math.round(status.volume * 100)}
          onChange={(e) => musicPlayer().setVolume(Number(e.target.value) / 100)}
          // Hand the keyboard back to the game after dragging, so the arrow keys move the player again.
          onPointerUp={(e) => e.currentTarget.blur()}
          disabled={!status.enabled}
          aria-label={t("Muziekvolume", "Music volume")}
        />
      </label>
      {needsTap && (
        <button type="button" className="secondary" onClick={() => { musicPlayer().unlock(); musicPlayer().resync(); }}>
          {t("Tik om muziek te starten", "Tap to start the music")}
        </button>
      )}
      <span className="muted small">{musicLabel(music)} · {t("instrumentaal, in je browser gemaakt", "instrumental, made in your browser")}</span>
    </div>
  );
}
