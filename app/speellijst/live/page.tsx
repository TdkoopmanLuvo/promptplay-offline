import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fanPagesEnabled } from "@/server/alpha/guard";
import { fanStore } from "@/server/fan/store";
import { SpeellijstLive } from "@/ui/SpeellijstLive";
import { LIVE_TOP } from "@/ui/speellijst-live";

/**
 * /speellijst/live (8 Dec 2026): De Speellijst on a big screen, for a live stream (OBS browser source 1920×1080).
 * The top of this week's chart, one game at a time, with the link to play along and its ranking. Public like
 * /speellijst while fan pages are on; it shows nothing that the chart and the game pages do not already show.
 */
export const metadata: Metadata = {
  title: "De Speellijst LIVE | PromptPlay",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function SpeellijstLivePage({ searchParams }: { searchParams: Promise<{ game?: string | string[] }> }) {
  if (!fanPagesEnabled()) notFound();
  const { week, entries } = fanStore().speellijst();
  const wanted = (await searchParams).game;
  const top = entries.slice(0, LIVE_TOP).map((e) => ({ place: e.place, id: e.id, title: e.title, artist: e.artist, plays: e.plays, songTitle: e.songTitle }));
  return <SpeellijstLive week={week} entries={top} initial={typeof wanted === "string" ? wanted : null} />;
}
