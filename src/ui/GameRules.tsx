import type { GameSpec } from "@/spec/schema";
import { t } from "@/i18n/lang";

const PICKUP_NAME: Record<string, string> = {
  get coin() { return t("Munt", "Coin"); },
  get red_coin() { return t("Rode munt (5 punten)", "Red coin (5 points)"); },
  get speed() { return t("Snelheidsboost", "Speed boost"); },
  get shield() { return t("Schild", "Shield"); },
};

/** Runtime facts only. Never renders model-authored feature claims. */
export function GameRules({ spec }: { spec: GameSpec }) {
  return (
<div className="notes">
              <h2>{t("Spelregels bij de start", "Game rules at the start")}</h2>
              <ul>
                <li>Arena: {spec.arena.width} {t("bij", "by")} {spec.arena.height} {t("tegels", "tiles")}.</li>
                <li>{t("Snelheid", "Speed")}: {spec.players.moveSpeed} {t("tegels per seconde", "tiles per second")}{spec.players.movement === "skate" ? t(" (schaatsen: optrekken en doorglijden)", " (skating: speed up and glide)") : ""}.</li>
                {spec.arena.weakIce && <li>{t(`Zwak ijs: ${spec.arena.weakIce.tiles} tegels, breekt bij de ${spec.arena.weakIce.crossings}e keer erover.`, `Weak ice: ${spec.arena.weakIce.tiles} tiles, breaks on crossing ${spec.arena.weakIce.crossings}.`)}</li>}
                <li>{t("Levens", "Lives")}: {spec.players.lives}.</li>
                {spec.pickups.map(p => <li key={p.kind}>{PICKUP_NAME[p.kind] ?? p.kind}: {t(`elke ${p.spawnEverySec} seconden, hoogstens ${p.max} tegelijk`, `every ${p.spawnEverySec} seconds, at most ${p.max} at a time`)}{p.moving ? t(", bewegend", ", moving") : ""}.</li>)}
              </ul>
              <p className="muted">{t("Dit zijn de regels van de gemaakte game. Ze bevestigen niet dat alles wat je vroeg erin zit.", "These are the rules of the game that was made. They do not confirm that everything you asked for is in it.")}</p>
            </div>
  );
}
