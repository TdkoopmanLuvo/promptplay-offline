import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fanPagesEnabled } from "@/server/alpha/guard";
import { NEWS, shortUrl } from "@/ui/news";

export const metadata: Metadata = {
  title: "Het verhaal van PromptPlay | Nieuws",
  description: "Van een droom in Acquoy tot een app waarmee artiesten met echte fans een weg naar een contract vinden. Het nieuws van PromptPlay.",
  openGraph: { title: "Het verhaal van PromptPlay", description: "Het nieuws van PromptPlay, van het begin tot nu.", type: "website", locale: "nl_NL" },
  robots: { index: true, follow: true },
};

/** /nieuws (6 Dec 2026): PromptPlay's story and news, public like the gallery. */
export default function NewsPage() {
  if (!fanPagesEnabled()) notFound();
  return (
    <main className="page studio">
      <header className="studio-top"><p className="eyebrow">promptplay</p><a href="/games">Games</a></header>
      <section className="create">
        <h1>Het verhaal van PromptPlay</h1>
        <p className="lede">Niet luisteren. Spelen. Hier lees je hoe PromptPlay begon en wat er nieuw is.</p>
      </section>
      <ol className="news" data-testid="news">
        {NEWS.map((n) => {
          const short = shortUrl(n.short);
          return (
            <li key={`${n.date}-${n.title}`} className="news-item">
              <p className="muted small">{n.date}</p>
              <h2>{n.title}</h2>
              <p>{n.text}</p>
              {(n.link || short) && (
                <p className="small">
                  {n.link && <a href={n.link.url} target="_blank" rel="noopener noreferrer">{n.link.label}</a>}
                  {n.link && short && " · "}
                  {short && <a href={short} target="_blank" rel="noopener noreferrer">Bekijk de Short</a>}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <p><a href="/maak">Maak zelf een game</a> · <a href="/speellijst">De Speellijst</a></p>
    </main>
  );
}
