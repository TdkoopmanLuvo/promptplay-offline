import "server-only";
import { FAN_LINKS, playable, type ClickKind, type FanMeta, weekKey } from "./store";
import type { AccessRequest } from "@/server/alpha/accounts";
import type { MakerStats } from "@/ui/maker-level";

/**
 * Kerncijfers (6 Dec 2026): the numbers that show whether PromptPlay grows, for the admin, a partner or a buyer.
 * Counts only: no e-mail addresses, no names of fans, nothing per person.
 */
export interface Kerncijfers {
  makers: number;
  games: { total: number; playable: number; listed: number; music: number; photo: number; dance: number };
  plays: number;
  returning: number;
  /** Clicks on the maker's own links (Spotify, Instagram, …) and on "Luister het hele nummer". */
  followClicks: number;
  /** Of those, clicks to music services: Spotify, Apple Music, YouTube and the song link. */
  musicClicks: number;
  byLink: Record<string, number>;
  /** Fans who tapped "Maak er zelf een": the way PromptPlay spreads. */
  makeClicks: number;
  /** Follow clicks per 100 plays. */
  clicksPer100Plays: number;
  weeks: { week: string; plays: number; newGames: number }[];
  access: { requests: number; pending: number; approved: number } | null;
}

const MUSIC: ClickKind[] = ["spotify", "apple", "youtube", "song"];
const FOLLOW: ClickKind[] = [...FAN_LINKS, "song", "dance", "credit0", "credit1", "credit2"];

/** Clicks to the maker on one game: their links, the song and dance links, credits. */
export function followClicksOf(m: FanMeta): number {
  return FOLLOW.reduce((n, k) => n + (m.clicks?.[k] ?? 0), 0);
}

/** One maker's numbers for their level (src/ui/maker-level.ts). */
export function makerStats(games: FanMeta[], speellijstIds: Set<string>): MakerStats {
  return {
    games: games.filter(playable).length,
    plays: games.reduce((n, m) => n + m.plays, 0),
    returning: games.reduce((n, m) => n + (m.returning ?? 0), 0),
    followClicks: games.reduce((n, m) => n + followClicksOf(m), 0),
    inSpeellijst: games.some((m) => speellijstIds.has(m.id)),
  };
}

/** The last `count` ISO weeks up to the week of `at`, oldest first. */
export function lastWeeks(at: number, count: number): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const key = weekKey(at - i * 7 * 86_400_000);
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

export function kerncijfers(games: FanMeta[], at: number, requests: AccessRequest[] | null = null, weekCount = 8): Kerncijfers {
  const sum = (kinds: ClickKind[]) => games.reduce((n, m) => n + kinds.reduce((k, kind) => k + (m.clicks?.[kind] ?? 0), 0), 0);
  const plays = games.reduce((n, m) => n + m.plays, 0);
  const followClicks = sum(FOLLOW);
  const byLink: Record<string, number> = {};
  for (const kind of [...FAN_LINKS, "song"] as ClickKind[]) byLink[kind] = sum([kind]);
  const role = (r: string) => games.filter((m) => (m.role ?? "music") === r).length;
  return {
    makers: new Set(games.map((m) => m.owner)).size,
    games: {
      total: games.length,
      playable: games.filter(playable).length,
      listed: games.filter((m) => m.listed === true).length,
      music: role("music"), photo: role("photo"), dance: role("dance"),
    },
    plays,
    returning: games.reduce((n, m) => n + (m.returning ?? 0), 0),
    followClicks,
    musicClicks: sum(MUSIC),
    byLink,
    makeClicks: sum(["make"]),
    clicksPer100Plays: plays ? Math.round((followClicks / plays) * 1000) / 10 : 0,
    weeks: lastWeeks(at, weekCount).map((week) => ({
      week,
      plays: games.reduce((n, m) => n + (m.weeks?.[week] ?? 0), 0),
      newGames: games.filter((m) => weekKey(m.created) === week).length,
    })),
    access: requests ? {
      requests: requests.length,
      pending: requests.filter((r) => r.status === "pending").length,
      approved: requests.filter((r) => r.status === "approved").length,
    } : null,
  };
}
