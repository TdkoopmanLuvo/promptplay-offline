/// <reference types="vite/client" />
import type { Palette } from "@/render/themes";

/**
 * White-label editions of Vloer Valt: same engine and AI-designed levels, a company's own name, colours,
 * pickups and call to action. Chosen at build time with VITE_VV_BRAND (default: PromptPlay's own edition).
 */
export interface Brand {
  id: string;
  title: { nl: string; en: string };
  lead: { nl: string; en: string };
  /** Who made the game and how, shown under the level grid. */
  footer: { nl: string; en: string };
  /** Optional button to the company's site. */
  cta?: { nl: string; en: string; href: string };
  /** CSS variables for the page around the game. */
  css: Record<string, string>;
  /** Arena colours and pickup look; null keeps each level's own theme. */
  palette: Partial<Palette> | null;
  /** Progress is kept per edition. */
  storageKey: string;
}

const PROMPTPLAY: Brand = {
  id: "promptplay",
  title: { nl: "Vloer Valt", en: "Floor Falls" },
  lead: {
    nl: "Pak munten voordat de vloer onder je wegvalt. Haal een level om het volgende te openen.",
    en: "Grab coins before the floor falls away under you. Pass a level to unlock the next.",
  },
  footer: {
    nl: "Levels ontworpen door onze eigen AI, die op onze eigen computer draait. Muziek uit onze eigen muziekmotor, met keuzes van dezelfde AI. Het spel zelf heeft geen account en volgt je niet: alleen je voortgang blijft in deze browser bewaard.",
    en: "Levels designed by our own AI, running on our own computer. Music from our own music engine, with choices by the same AI. The game itself has no account and does not track you: only your progress is kept in this browser.",
  },
  css: {},
  palette: null,
  storageKey: "vloerValt.progress.v1",
};

const LUVO_RENTAL: Brand = {
  id: "luvo-rental",
  title: { nl: "Luvo Koffer Rush", en: "Luvo Suitcase Rush" },
  lead: {
    nl: "Pak de cabinkoffers voordat de vloer onder je wegvalt. Haal een level om het volgende te openen.",
    en: "Grab the cabin suitcases before the floor falls away under you. Pass a level to unlock the next.",
  },
  footer: {
    nl: "Een game van Luvo Rental: premium cabinkoffers huren in de Randstad. Levels ontworpen door de AI van PromptPlay. Het spel zelf heeft geen account en volgt je niet: alleen je voortgang blijft in deze browser bewaard.",
    en: "A game by Luvo Rental: premium cabin suitcases to rent in the Randstad. Levels designed by PromptPlay's AI. The game itself has no account and does not track you: only your progress is kept in this browser.",
  },
  cta: { nl: "Huur een cabinkoffer", en: "Rent a cabin suitcase", href: "https://getluvo.nl" },
  css: {
    "--bg": "#071f35",
    "--surface": "#0a2e4e",
    "--border": "#1d4a73",
    "--text": "#ffffff",
    "--muted": "#b6c3d1",
    "--accent": "#ffffff",
    "--accent-text": "#0a2e4e",
    "--vv-title": "linear-gradient(90deg, #ffffff, #cbd5e1)",
    "--vv-glow": "rgba(255, 255, 255, 0.25)",
    "--vv-page": "radial-gradient(1200px 600px at 50% -10%, #12406a 0%, #071f35 60%)",
  },
  palette: {
    background: "#061a2e",
    tile: "#12406a",
    tileAlt: "#174a7a",
    edge: "#2c6496",
    sweeper: "#7dd3fc",
    warning: "#f59e0b",
    coin: "#f1f5f9",
    coinShape: "suitcase",
  },
  storageKey: "luvoKofferRush.progress.v1",
};

const BRANDS: Record<string, Brand> = { promptplay: PROMPTPLAY, "luvo-rental": LUVO_RENTAL };
export const BRAND: Brand = BRANDS[import.meta.env.VITE_VV_BRAND ?? "promptplay"] ?? PROMPTPLAY;
