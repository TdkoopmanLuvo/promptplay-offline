import type { Metadata } from "next";
import { PressMentions } from "@/ui/PressMentions";
import { notFound } from "next/navigation";
import { fanPagesEnabled } from "@/server/alpha/guard";
import { fanStore, type GalleryItem } from "@/server/fan/store";

/**
 * /games (5 Dec 2026): the public gallery of fan games, PromptPlay's own shop window. Only games whose maker ticked
 * "Zet mijn game ook in de openbare galerij" are shown (store.gallery); the game pages themselves stay unindexed.
 * Public only while fan pages are on (guard.ts).
 */
export const metadata: Metadata = {
  title: "Games van artiesten, fotografen en dansers | PromptPlay",
  description: "Speel games die beginnende artiesten, fotografen en dansers van hun eigen werk maakten. Zonder account, met levels en een ranglijst. Maak er daarna zelf een.",
  openGraph: {
    title: "Speel games van nieuwe artiesten | PromptPlay",
    description: "Games gemaakt van eigen nummers, foto's en dansen. Zonder account, met levels en een ranglijst.",
    type: "website",
    locale: "nl_NL",
  },
  robots: { index: true, follow: true },
};

export const dynamic = "force-dynamic";

const ROLE = { music: { icon: "🎵", label: "Nummer" }, photo: { icon: "📷", label: "Foto" }, dance: { icon: "💃", label: "Dans" } } as const;

export default function GamesPage() {
  if (!fanPagesEnabled()) notFound();
  const games = fanStore().gallery();
  const featured = games.filter((g) => g.featured);
  const rest = games.filter((g) => !g.featured);
  const music = featured.filter((g) => g.role === "music" && g.songLink);
  return (
    <main className="page studio">
      <header className="studio-top"><p className="eyebrow">promptplay</p></header>
      <section className="create">
        <h1>Games van nieuwe makers</h1>
        <p className="lede">
          Beginnende artiesten, fotografen en dansers maakten deze games van hun eigen werk. Speel zonder account, haal het volgende level en
          zet je score op de ranglijst. Na elke ronde kun je de maker volgen.
        </p>
        <p className="small"><a href="/speellijst" data-testid="games-speellijst">Bekijk De Speellijst: de meest gespeelde nummers van deze week</a></p>
        {games.length === 0 ? (
          <p className="muted" data-testid="games-empty">Hier komen binnenkort de eerste games te staan.</p>
        ) : (
          <>
            {featured.length > 0 && <>
              <h2>Aanbevolen</h2>
              <GameGrid games={featured} testid="games-featured" />
            </>}
            {music.length > 0 && <>
              <h2>Aanbevolen muziek</h2>
              <ul className="gallery-music" data-testid="games-music">
                {music.map((g) => (
                  <li key={g.id}>
                    <span><strong>{g.songTitle ?? g.title}</strong> <span className="muted">· {g.artist}</span></span>
                    <span className="row small">
                      <a href={g.songLink!} target="_blank" rel="noopener noreferrer">Luister</a>
                      <a href={`/fan/${g.id}`}>Speel de game</a>
                    </span>
                  </li>
                ))}
              </ul>
            </>}
            {rest.length > 0 && <>
              {featured.length > 0 && <h2>Alle games</h2>}
              <GameGrid games={rest} testid="games-list" />
            </>}
          </>
        )}
        <div className="notes">
          <p className="small"><strong>Zelf een game maken van je nummer, foto of dans?</strong></p>
          <p className="small">In een paar minuten klaar. Je fans spelen hem op hun telefoon en volgen je met één tik.</p>
          <p><a className="button" data-testid="games-make" href="/maak">Maak er zelf een</a></p>
        </div>
        <p className="muted small"><a href="/privacy">Privacy</a></p>
      </section>
      <PressMentions />
    </main>
  );
}

function GameGrid({ games, testid }: { games: GalleryItem[]; testid: string }) {
  return (
    <ul className="gallery" data-testid={testid}>
      {games.map((g) => (
        <li key={g.id}>
          <a href={`/fan/${g.id}`} className="gallery-card" data-testid="games-card">
            {g.photo
              ? <img className="gallery-art" src={`/api/fan-public/${g.id}/image`} alt="" loading="lazy" />
              : <span className="gallery-art" style={g.brandColor ? { background: g.brandColor } : undefined} aria-hidden="true">{ROLE[g.role].icon}</span>}
            <span className="gallery-text">
              <strong>{g.title}</strong>
              <span className="small">{g.artist}</span>
              <span className="muted small">{`${ROLE[g.role].icon} ${ROLE[g.role].label}${g.plays ? ` · ${g.plays} keer gespeeld` : ""}`}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
