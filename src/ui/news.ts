/**
 * Het verhaal van PromptPlay (/nieuws): milestones in our own words, newest first. An article about PromptPlay is
 * linked (src/ui/press.ts), never copied. A YouTube Short that tells the item can be added as `short`.
 */
export interface NewsItem { date: string; title: string; text: string; link?: { label: string; url: string }; short?: string }

export const NEWS: NewsItem[] = [
  {
    date: "6 december 2026",
    title: "PromptPlay op je telefoon, en een weg naar een contract",
    text: "PromptPlay staat nu als app op je telefoon. Makers verdienen niveaus met echte fans, van Brons tot Label-klaar, en kunnen zelf kiezen om zichtbaar te worden voor labels. Elke vrijdag verschijnt De Speellijst, en artiesten maken met één knop een clip van hun game voor TikTok, Reels en Shorts.",
  },
  {
    date: "5 december 2026",
    title: "De galerij is open",
    text: "Op play.getluvo.nl/games staan de games van makers die hun game openbaar maakten. Iedereen kan ze spelen, zonder account.",
  },
  {
    date: "begin december 2026",
    title: "Games van je eigen nummer, foto of dans",
    text: "Artiesten, fotografen en dansers maken van hun eigen werk een game. Fans spelen op hun telefoon en zien na elke ronde de links van de maker.",
  },
  {
    date: "26 november 2026",
    title: "Het begin: SRC schrijft over PromptPlay",
    text: "De regionale omroep SRC sprak met oprichter Tom Koopman uit Acquoy over zijn droom: met AI games bouwen, ook als je niet kunt programmeren. PromptPlay werkte toen alleen op een laptop en maakte nog eenvoudige 2D-games. Een paar weken later werkt het op je telefoon.",
    link: { label: "Lees het artikel bij SRC", url: "https://src.fm/regionieuws/62897/tom-koopman-uit-acquoy-droomt-van-ai-om-games-mee-te-bouwen" },
  },
];

/** The YouTube Shorts link, only for real youtube.com or youtu.be addresses. */
export function shortUrl(u: string | undefined): string | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" && /(^|\.)youtube\.com$|^youtu\.be$/.test(url.hostname) ? url.toString() : null;
  } catch { return null; }
}
