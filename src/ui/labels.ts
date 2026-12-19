import type { GameSpec } from "@/spec/schema";
import { t } from "@/i18n/lang";

/** Fixed, developer-authored UI strings. Never built from user text. */

export { actionLabel, goalText } from "@/spec/describe";

/** Score text for most_points games, or null when the game has no score. */
export function scoreText(spec: GameSpec, n: number): string | null {
  const wc = spec.winCondition;
  if (wc.type !== "most_points") return null;
  if (wc.source === "defeats") return t(`${n} verslagen`, `${n} defeated`);
  return wc.source === "pickups" ? t(`${n} ${n === 1 ? "munt" : "munten"}`, `${n} ${n === 1 ? "coin" : "coins"}`) : t(`${n} s in leven`, `${n} s alive`);
}

export const HAZARD_HELP: Record<string, string> = {
  get sweeper() { return t("Veger — een balk die rond het midden draait. Spring eroverheen of blijf uit het midden.", "Sweeper — a beam that turns around the middle. Jump over it or stay out of the middle."); },
  get falling_block() { return t("Vallend blok — een rood vak toont waar het landt. Stap ervan af.", "Falling block — a red square shows where it lands. Step off it."); },
  get roamer() { return t("Zwerver — een rood vak dat rondstuitert. Raak het niet aan.", "Roamer — a red square that bounces around. Don't touch it."); },
};

export const SKATE_HELP_TEXT = () => t("Je schaatst op ijs: houd een richting vast om op te trekken; laat je los, dan glijd je nog even door.", "You skate on ice: hold a direction to speed up; let go and you keep gliding for a moment.");
export const WEAK_ICE_HELP = (crossings: number) =>
  t(`Zwak ijs (lichte tegels met barsten) scheurt verder elke keer dat iemand eroverheen schaatst; de ${crossings}e keer breekt het en zak je erdoor. Rode barsten: nog één keer en het breekt.`,
    `Weak ice (light tiles with cracks) cracks further each time someone skates over it; on crossing ${crossings} it breaks and you fall through. Red cracks: one more time and it breaks.`);
export const MOVING_COINS_HELP_TEXT = () => t("De munten glijden rond — ze zijn langzamer dan jij, dus je kunt ze altijd pakken.", "The coins glide around — they are slower than you, so you can always catch them.");

export const PICKUP_HELP: Record<string, string> = {
  get coin() { return t("Munt (gele stip) — één punt.", "Coin (yellow dot) — one point."); },
  get red_coin() { return t("Rode munt (rood met een witte ring) — vijf punten.", "Red coin (red with a white ring) — five points."); },
  get speed() { return t("Snelheid (groene bliksem) — 5 seconden sneller.", "Speed (green lightning) — 5 seconds faster."); },
  get shield() { return t("Schild (ring) — beschermt je tegen één treffer of val.", "Shield (ring) — protects you from one hit or fall."); },
};
