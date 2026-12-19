import { t } from "@/i18n/lang";
/**
 * Recognises common explicit coin-count objectives in English and Dutch.
 * This is a bounded prototype capability check, not a general intent parser.
 * Safety and abuse checks must run before this check.
 */
const NUMBER = "(?:[0-9]+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|twintig)";
const COINS = "(?:coins?|munten|munt|muntjes?)";
const FORMS = [
  /\bwin\s+when\s+all\s+(?:coins|of the coins)\s+(?:are|have been)\s+collected\b/giu,
  /\b(?:win|finish)\s+(?:after|when)\s+(?:collecting|you collect)\s+all\s+(?:the\s+)?coins\b/giu,
  new RegExp(String.raw`\b(?:collect(?:ing|ed)?|gather|pick\s+up|verzamel(?:en|t)?)\s+(?:(?:exactly|precies|minstens|at\s+least)\s+)?${NUMBER}\s+${COINS}\b`, "giu"),
  new RegExp(String.raw`\b${NUMBER}\s+${COINS}\s+(?:te\s+)?verzamel(?:en|t)?\b`, "giu"),
  new RegExp(String.raw`\b(?:target|goal|doel|doelstelling)\s*(?:(?:to|of|is|naar|van|op)\s+|:\s*)?${NUMBER}\s+${COINS}\b`, "giu"),
];

export const COIN_TARGET_MESSAGE =
  "Een game kan nog niet stoppen bij een aantal munten: muntenspellen tellen punten binnen een tijd. Probeer: verzamel zoveel mogelijk munten in 60 seconden.";
export const coinTargetMessage = () => t(COIN_TARGET_MESSAGE, "A game can't stop at a number of coins yet: coin games count points within a time. Try: collect as many coins as you can in 60 seconds.");

export function requestsCoinTarget(text: string): boolean {
  const normal = text.normalize("NFKC").replaceAll("’", "'");
  for (const form of FORMS) {
    // matchAll clones the regex; repeated requests never share lastIndex.
    for (const match of normal.matchAll(form)) {
      const before = normal.slice(0, match.index);
      if (/\b(?:don't|do not|never|niet|geen)\s*$/iu.test(before)) continue;
      return true;
    }
  }
  return false;
}
