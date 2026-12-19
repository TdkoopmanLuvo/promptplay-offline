import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fanPagesEnabled } from "@/server/alpha/guard";
import { fanStore, type SpeellijstEntry } from "@/server/fan/store";

/**
 * /speellijst (5 Dec 2026): the weekly chart of songs you play instead of listen to. The ten most played games
 * of this week from the public gallery, with their place last week. Built only from play counters (store.speellijst).
 * Public only while fan pages are on (guard.ts).
 */
export const metadata: Metadata = {
  title: "De Speellijst: de hitlijst die je speelt | PromptPlay",
  description: "Elke week de tien meest gespeelde nummers op PromptPlay. Niet luisteren, spelen: elk nummer is een game met levels en een ranglijst.",
  openGraph: {
    title: "De Speellijst | PromptPlay",
    description: "De hitlijst die je speelt. Elke week de tien meest gespeelde nummers van nieuwe makers.",
    type: "website",
    locale: "nl_NL",
  },
  robots: { index: true, follow: true },
};

export const dynamic = "force-dynamic";

const ICON = { music: "🎵", photo: "📷", dance: "💃" } as const;

/** "2026-W49" → "week 49, 2026 (30 nov t/m 6 dec)". */
function weekLabel(key: string): string {
  const [y, w] = key.split("-W").map(Number) as [number, number];
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const monday = new Date(jan4.getTime() - ((jan4.getUTCDay() || 7) - 1) * 864e5 + (w - 1) * 7 * 864e5);
  const sunday = new Date(monday.getTime() + 6 * 864e5);
  const fmt = (d: Date) => d.toLocaleDateString("nl-NL", { day: "numeric", month: "short", timeZone: "UTC" });
  return `week ${w}, ${y} (${fmt(monday)} t/m ${fmt(sunday)})`;
}

function move(e: SpeellijstEntry): string {
  if (e.last === null) return "nieuw";
  if (e.last > e.place) return `▲ ${e.last - e.place}`;
  if (e.last < e.place) return `▼ ${e.place - e.last}`;
  return "=";
}

export default function SpeellijstPage() {
  if (!fanPagesEnabled()) notFound();
  const { week, entries } = fanStore().speellijst();
  return (
    <main className="page studio">
      <header className="studio-top"><p className="eyebrow">promptplay</p></header>
      <section className="create">
        <h1>De Speellijst</h1>
        <p className="lede">De hitlijst die je speelt. Niet luisteren, spelen: dit zijn de nummers die deze week het vaakst gespeeld zijn.</p>
        <p className="muted small" data-testid="speellijst-week">{`Stand van ${weekLabel(week)}. Elke vrijdag de nieuwe lijst.`}</p>
        {entries.length === 0 ? (
          <p className="muted" data-testid="speellijst-empty">Deze week is er nog niet gespeeld. Speel een game uit de <a href="/games">galerij</a> en zet hem in de lijst.</p>
        ) : (
          <ol className="speellijst" data-testid="speellijst-list">
            {entries.map((e) => (
              <li key={e.id}>
                <span className="speellijst-place">{e.place}</span>
                <span className="speellijst-text">
                  <strong>{e.songTitle ?? e.title}</strong>
                  <span className="small">{`${ICON[e.role]} ${e.artist}`}</span>
                  <span className="muted small">{`${e.plays} keer gespeeld · ${move(e)}`}</span>
                </span>
                <span className="speellijst-links small">
                  <a href={`/fan/${e.id}`} data-testid="speellijst-play">Speel</a>
                  {e.songLink && <a href={e.songLink} target="_blank" rel="noopener noreferrer">Luister</a>}
                </span>
              </li>
            ))}
          </ol>
        )}
        <div className="notes">
          <p className="small"><strong>Jouw nummer in de Speellijst?</strong></p>
          <p className="small">Maak er een game van, zet hem in de galerij en deel hem met je fans. Hoe meer er gespeeld wordt, hoe hoger je komt.</p>
          <p><a className="button" data-testid="speellijst-make" href="/maak">Maak er zelf een</a> <a href="/games">Alle games</a></p>
        </div>
        <p className="muted small"><a href="/privacy">Privacy</a></p>
      </section>
    </main>
  );
}
