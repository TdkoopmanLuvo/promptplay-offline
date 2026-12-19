import { t } from "@/i18n/lang";
/** Bounded capability checks. Run only after the request safety checks. */
export function unsupportedEdit(request: string): string | null {
  const text = request.normalize("NFKC");
  if (/\b(?:speed|snelheid|movement|beweging)\b/iu.test(text) && /\b(?:pixels?\s*(?:per\s*second|per\s*seconde|\/\s*s)|px\s*\/\s*s)\b/iu.test(text)) {
    return t("Snelheid gaat in tegels per seconde, van 2 tot 8. Exacte snelheden in pixels kunnen niet. Je game is niet veranderd. Probeer: Laat de speler sneller bewegen.", "Speed is set in tiles per second, from 2 to 8. Exact speeds in pixels are not possible. Your game has not changed. Try: Make the player move faster.");
  }
  if (/^\s*(?:(?:change|set|make)\s+(?:only\s+)?(?:the\s+)?player\s+colou?r|(?:verander|wijzig)\s+(?:alleen\s+)?(?:de\s+)?kleur\s+van\s+(?:de\s+)?speler)\b/iu.test(text)) {
    return t("De kleuren van de spelers liggen vast. Je game is niet veranderd. Je kunt wel het thema van de arena veranderen.", "The player colours are fixed. Your game has not changed. You can change the theme of the arena.");
  }
  return null;
}
