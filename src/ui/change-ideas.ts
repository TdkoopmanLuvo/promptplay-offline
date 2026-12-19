import { lang } from "@/i18n/lang";
/**
 * The change suggestions shown under every game. A suggestion must be a change that works.
 * Measured with the live models (qwen2.5:1.5b + qwen3:1.7b, real Ollama, 20 Nov 2026):
 * "Make it harder" worked 2/9 and "Add falling blocks" 1/8, each after one to two and a half
 * minutes; "Give players two lives" worked 3/8 on games made by the model (once stopped by the
 * output safety check); "Make the game last one minute" and "Change it to the candy theme"
 * changed nothing in the many games that already last 60 seconds or use the candy theme.
 * The three below are exact edits (no model, a few seconds) and worked every time.
 * Testers can still type any change themselves.
 */
export const CHANGE_IDEAS = [
  "Laat de speler sneller bewegen",
  "Voeg snelheids- en schildbonussen toe",
  "Laat het spel 90 seconden duren",
  "Laat de munten bewegen",
] as const;

/** The same four changes in English; each takes the same exact route (tests/ui/english-studio.test.ts). */
export const CHANGE_IDEAS_EN = [
  "Make the player move faster",
  "Add speed and shield pickups",
  "Make the game last 90 seconds",
  "Make the coins move",
] as const;

export const changeIdeas = (): readonly string[] => (lang() === "en" ? CHANGE_IDEAS_EN : CHANGE_IDEAS);
