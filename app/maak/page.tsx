import type { Metadata } from "next";
import { PressMentions } from "@/ui/PressMentions";
import { fanStore, playable } from "@/server/fan/store";

/**
 * /maak (4 Dec 2026): the public page a fan lands on after "Maak er zelf een", and the page to share in posts.
 * Explains what a maker gets and leads to the access request. Public only while fan pages are on (guard.ts).
 */
export const metadata: Metadata = {
  title: "PromptPlay: maak van je nummer, foto of dans een game",
  description: "Beginnende artiesten, fotografen en dansers maken in een paar minuten een game van hun eigen werk. Fans spelen zonder account, met levels en een ranglijst, en volgen je met één tik.",
  openGraph: {
    title: "Maak van je nummer een game | PromptPlay",
    description: "Je eigen nummer, foto of dans als game. Fans spelen zonder account, met levels en een ranglijst.",
    type: "website",
    locale: "nl_NL",
  },
  robots: { index: true, follow: true },
};

export const dynamic = "force-dynamic";

export default async function MaakPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const van = (await searchParams).van;
  const from = typeof van === "string" && /^[a-z0-9]{12}$/.test(van) ? fanStore().read(van) : null;
  const via = from && playable(from) ? from : null;
  const listed = fanStore().gallery(1).length > 0;
  return (
    <main className="page studio">
      <header className="studio-top"><p className="eyebrow">promptplay</p></header>
      <section className="create">
        {via && <p className="muted small" data-testid="maak-via">{`Je speelde net de game van ${via.artist}. Zo maak je er zelf een.`}</p>}
        <h1>Maak van je nummer, foto of dans een game</h1>
        <p className="lede">
          Voor beginnende artiesten, fotografen en dansers. Jij levert je werk, PromptPlay maakt er een game van die je fans op hun telefoon spelen,
          zonder account. Na elke ronde zien ze je volg-knoppen.
        </p>
        <div className="maak-roles">
          <span className="maak-role">🎵 Je eigen nummer als soundtrack</span>
          <span className="maak-role">📷 Je foto achter het speelveld</span>
          <span className="maak-role">💃 Je dans als uitdaging</span>
        </div>
        <div className="maak-steps">
          <div><strong>1. Kies een game</strong><p className="small">Beschrijf er een of kies een kant-en-klare. Hij is meteen speelbaar.</p></div>
          <div><strong>2. Voeg je werk toe</strong><p className="small">Upload je nummer, foto of hoes, of zet de link naar je dansvideo erbij.</p></div>
          <div><strong>3. Deel de link</strong><p className="small">Fans spelen levels, verdienen combo&apos;s en strijden om de ranglijst.</p></div>
        </div>
        <div className="notes">
          <p className="small"><strong>Wat jij eraan hebt</strong></p>
          <ul className="small">
            <li>Fans blijven langer bij je werk: elk level is sneller en lastiger.</li>
            <li>Na elke ronde: je Spotify, Instagram, TikTok of website met één tik.</li>
            <li>Je ziet hoe vaak je game gespeeld is en hoe vaak er op je links is getikt.</li>
            <li>Er wordt niets over je fans opgeslagen. Op de ranglijst staan alleen verzonnen namen.</li>
          </ul>
        </div>
        <p>PromptPlay is nu nog besloten: vraag toegang aan, dan krijg je een persoonlijke code.</p>
        <p><a className="button" data-testid="maak-access" href="/access?next=%2Fartiest">Vraag toegang aan</a></p>
        {listed && <p className="small"><a href="/games" data-testid="maak-games">Bekijk en speel games van andere makers</a></p>}
        <p className="muted small"><a href="/privacy">Privacy</a></p>
      </section>
      <PressMentions />
    </main>
  );
}
