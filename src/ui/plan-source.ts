import { t } from "@/i18n/lang";
/**
 * Who chose a music or DJ plan, in words for the maker. The server says `source` ("ai" or "keywords") and,
 * for a keyword plan, why (`note`). A plan from the fixed rules is never presented as the AI's.
 */
const WHY: Record<string, string> = {
  ai_busy: "de AI was bezig met een ander verzoek",
  ai_limit: "je gebruikte de AI de afgelopen 10 minuten al vaak",
  ai_off: "de AI staat uit",
  ai_failed: "de AI gaf geen bruikbaar antwoord",
  safety_unavailable: "de veiligheidscontrole kon niet draaien",
};

export function planSource(source: string | undefined, note: string | undefined): string {
  if (source === "ai") return t("De lokale AI koos het plan", "The local AI chose the plan");
  const why = note ? WHY[note] : undefined;
  return why ? t(`Vaste regels kozen het plan (${why})`, `Fixed rules chose the plan (${why})`) : t("Vaste regels kozen het plan", "Fixed rules chose the plan");
}
