import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { accessStore, isAdmin } from "@/server/alpha/accounts";
import { alphaConfig } from "@/server/alpha/config";
import { activeSession } from "@/server/alpha/guard";
import { SESSION_COOKIE } from "@/server/alpha/session";
import { fanPagesEnabled, fanStore } from "@/server/fan/store";
import { kerncijfers } from "@/server/fan/stats";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "PromptPlay — kerncijfers", robots: { index: false, follow: false } };

const nl = (n: number) => n.toLocaleString("nl-NL");
const LINK_NAMES: Record<string, string> = { spotify: "Spotify", apple: "Apple Music", youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok", website: "Website", song: "Luister het hele nummer" };

/**
 * Kerncijfers (admin only): is PromptPlay growing? Makers, games, plays, clicks to music services and how often
 * fans want to make their own game, per week. Counts only; nothing about people.
 */
export default async function Page() {
  const cfg = alphaConfig();
  if (!cfg.gateEnabled) notFound();
  const session = activeSession((await cookies()).get(SESSION_COOKIE)?.value, Math.floor(Date.now() / 1000), cfg);
  if (!isAdmin(session, cfg)) {
    return (
      <main className="page studio admin-access">
        <header className="studio-top"><p className="eyebrow">promptplay · beheer</p><a href="/">Terug</a></header>
        <h1>Alleen voor beheer</h1>
        <p className="notice" role="alert">Deze cijfers zijn alleen te zien met je beheercode.</p>
      </main>
    );
  }
  const k = kerncijfers(fanPagesEnabled() ? fanStore().all() : [], Date.now(), accessStore(cfg)?.requests() ?? null);
  const max = Math.max(1, ...k.weeks.map((w) => w.plays));
  return (
    <main className="page studio admin-access" data-testid="kerncijfers">
      <header className="studio-top"><p className="eyebrow">promptplay · beheer</p><a href="/admin/access">Toegang beheren</a></header>
      <h1>Kerncijfers</h1>
      <p>Tellingen, geen gegevens over personen. Bijgewerkt bij elke keer laden.</p>
      <table className="kc-table">
        <tbody>
          <tr><th>Makers met een fan-game</th><td data-testid="kc-makers">{nl(k.makers)}</td></tr>
          <tr><th>Fan-games (speelbaar / in de galerij)</th><td>{nl(k.games.total)} ({nl(k.games.playable)} / {nl(k.games.listed)})</td></tr>
          <tr><th>Muziek · foto · dans</th><td>{nl(k.games.music)} · {nl(k.games.photo)} · {nl(k.games.dance)}</td></tr>
          <tr><th>Keer gespeeld</th><td data-testid="kc-plays">{nl(k.plays)}</td></tr>
          <tr><th>Fans die terugkwamen</th><td>{nl(k.returning)}</td></tr>
          <tr><th>Klikken naar de artiest</th><td>{nl(k.followClicks)} ({k.clicksPer100Plays.toLocaleString("nl-NL")} per 100 keer spelen)</td></tr>
          <tr><th>Waarvan naar muziekdiensten</th><td data-testid="kc-music">{nl(k.musicClicks)}</td></tr>
          <tr><th>Fans die zelf een game willen maken</th><td data-testid="kc-make">{nl(k.makeClicks)}</td></tr>
          {k.access && <tr><th>Toegangsaanvragen (open / goedgekeurd)</th><td>{nl(k.access.requests)} ({nl(k.access.pending)} / {nl(k.access.approved)})</td></tr>}
        </tbody>
      </table>
      <h2>Per week</h2>
      <table className="kc-table">
        <thead><tr><th>Week</th><th>Gespeeld</th><th>Nieuwe games</th></tr></thead>
        <tbody>
          {k.weeks.map((w) => (
            <tr key={w.week}>
              <th>{w.week}</th>
              <td><span className="kc-bar" style={{ width: `${Math.round((w.plays / max) * 120)}px` }} /> {nl(w.plays)}</td>
              <td>{nl(w.newGames)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Klikken per link</h2>
      <table className="kc-table">
        <tbody>{Object.entries(k.byLink).map(([kind, n]) => <tr key={kind}><th>{LINK_NAMES[kind] ?? kind}</th><td>{nl(n)}</td></tr>)}</tbody>
      </table>
    </main>
  );
}
