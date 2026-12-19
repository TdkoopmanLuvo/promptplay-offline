import { lang } from "@/i18n/lang";
/**
 * Curated official destinations. Text matching is a product-routing hint, not
 * a legal/licence verdict. Never accept a destination from a prompt or model.
 */
export interface ExistingGame {
  readonly id: string;
  readonly title: string;
  readonly publisher: string;
  readonly officialUrl: string;
  readonly originalPrompt: string;
}
const ORIGINAL_ARENA_NL = "Een muntenrace tegen 2 bots. Wie in 1 minuut de meeste munten heeft, wint. Voeg vallende blokken om te ontwijken toe.";
const ORIGINAL_ARENA_EN = "A coin race against 2 bots. Most coins in 1 minute wins. Add falling blocks to dodge.";
export const GTA_CHOICE: ExistingGame = { id: "gta-v", title: "GTA V", publisher: "Rockstar Games", officialUrl: "https://www.rockstargames.com/gta-v", get originalPrompt() { return lang() === "en" ? ORIGINAL_ARENA_EN : ORIGINAL_ARENA_NL; } };
export const EXISTING_GAMES: readonly ExistingGame[] = [
  GTA_CHOICE,
  { id: "minecraft", title: "Minecraft", publisher: "Minecraft", officialUrl: "https://www.minecraft.net/", get originalPrompt() { return lang() === "en" ? ORIGINAL_ARENA_EN : ORIGINAL_ARENA_NL; } },
  { id: "fortnite", title: "Fortnite", publisher: "Epic Games", officialUrl: "https://www.fortnite.com/", get originalPrompt() { return lang() === "en" ? ORIGINAL_ARENA_EN : ORIGINAL_ARENA_NL; } },
  { id: "roblox", title: "Roblox", publisher: "Roblox", officialUrl: "https://www.roblox.com/", get originalPrompt() { return lang() === "en" ? ORIGINAL_ARENA_EN : ORIGINAL_ARENA_NL; } },
  { id: "mario-kart-8", title: "Mario Kart 8 Deluxe", publisher: "Nintendo", officialUrl: "https://www.nintendo.com/nl-nl/Games/Nintendo-Switch-games/Mario-Kart-8-Deluxe-1173281.html", get originalPrompt() { return lang() === "en" ? ORIGINAL_ARENA_EN : ORIGINAL_ARENA_NL; } },
];
const ALIASES = [
  "(?:gta\\s*(?:5|v)|grand theft auto\\s*(?:5|v))",
  "minecraft", "fortnite", "roblox", "mario\\s*kart\\s*(?:8(?:\\s*deluxe)?|deluxe)",
] as const;
// Explicit exclusions are not requests to reproduce the named title.
const NEGATED = /(?:\bnot(?:\s+like)?|\bno|\bwithout|\bgeen|\bzonder|\bniet(?:\s+zoals)?|\bdon't\s+(?:make|play))\s*$/iu;

export function gameReferencesFor(text: string): ExistingGame[] {
  const normal = text.normalize("NFKC").trim().replace(/\s+/gu, " ");
  return EXISTING_GAMES.filter((_, index) => {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${ALIASES[index]})(?![\\p{L}\\p{N}_])`, "giu");
    return [...normal.matchAll(pattern)].some(match => !NEGATED.test(normal.slice(Math.max(0, match.index! - 35), match.index)));
  });
}
export function gameChoiceFor(text: string): ExistingGame | null {
  return gameReferencesFor(text)[0] ?? null;
}
