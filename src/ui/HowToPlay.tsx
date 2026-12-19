import { bindingLabel } from "@/render/input";
import { PALETTES } from "@/render/themes";
import type { GameSpec } from "@/spec/schema";
import { canHaveHoles, triggerText } from "@/spec/describe";
import { actionLabel, goalText, HAZARD_HELP, MOVING_COINS_HELP_TEXT, PICKUP_HELP, SKATE_HELP_TEXT, WEAK_ICE_HELP } from "./labels";
import { t } from "@/i18n/lang";

/** Explains the game, generated entirely from the spec's structure. */
export function HowToPlay({ spec, touch = false }: { spec: GameSpec; touch?: boolean }) {
  const humanIds = spec.players.controllers.flatMap((c, i) => (c === "human" ? [i] : []));
  const humans = humanIds.length;
  const hazardKinds = new Set<string>(spec.hazards.filter((h) => h.count > 0).map((h) => h.kind));
  for (const e of spec.events) if (e.action.kind === "hazard.spawn") hazardKinds.add(e.action.hazard);
  const { abilities, lives } = spec.players;
  const spawnedTiers = new Set(spec.events.flatMap((e) => (e.action.kind === "enemy.spawn" ? [e.action.tier] : [])));
  const enemyTiers = spec.enemies.filter((e) => e.count > 0 || spawnedTiers.has(e.tier));
  const changesFloor = spec.events.some((e) => e.action.kind.startsWith("floor.") || e.action.kind === "arena.shrink");
  const holes = canHaveHoles(spec);
  // Only what can actually take a life in this game (the text must match what the player sees).
  const dangers = [
    holes && t("in een gat vallen", "falling into a hole"),
    spec.arena.weakIce && t("door zwak ijs zakken", "falling through weak ice"),
    (hazardKinds.size > 0 || spec.enemies.length > 0) && t("geraakt worden", "getting hit"),
  ].filter(Boolean) as string[];

  return (
    <section className="howto" aria-label={t("Zo speel je", "How to play")}>
      <h2>{t("Zo speel je", "How to play")}</h2>
      <p className="goal">{goalText(spec)}</p>
      <ul>
        <li>
          {t("Besturing", "Controls")}:{" "}
          {humans > 0 && touch
            ? t("de knoppen onder het speelveld (pijltjes om te bewegen).", "the buttons below the arena (arrows to move).")
            : humans === 0
            ? t("geen — dit spel wordt door bots gespeeld.", "none — this game is played by bots.")
            : humanIds.map((id, k) => `${t("Speler", "Player")} ${id + 1}: ${bindingLabel(k, abilities, spec.players.attack !== null, humans)}`).join("  |  ")}
          {abilities.length === 0 && humans > 0 ? t(" (sprinten en springen staan uit in dit spel)", " (dash and jump are off in this game)") : ""}
        </li>
        <li>
          {lives === 1 ? t("Je hebt 1 leven.", "You have 1 life.") : t(`Je hebt ${lives} levens.`, `You have ${lives} lives.`)}
          {dangers.length > 0
            ? ` ${dangers.join(t(" of ", " or ")).replace(/^./, (c) => c.toUpperCase())} ${t("kost een leven.", "costs a life.")}`
            : t(" In dit spel kun je geen leven verliezen.", " In this game you can't lose a life.")}
        </li>
        {changesFloor && (
        <li>
          <span className="chip" style={{ background: PALETTES[spec.arena.theme].warning }}>
            {t("Knipperende tegels", "Blinking tiles")}
          </span> {t("verdwijnen zo — ga eraf. Gestippelde randen tonen vloer die zo terugkomt.", "are about to disappear — get off. Dotted edges show floor that is about to come back.")}
        </li>
        )}
        {spec.events.map((e, i) => (
          <li key={i}>
            {actionLabel(e.action)} {triggerText(e.trigger)}
            {e.warningSec > 0 ? t(` (${e.warningSec} s waarschuwing)`, ` (${e.warningSec} s warning)`) : t(" (zonder waarschuwing)", " (without warning)")}.
          </li>
        ))}
        {[...hazardKinds].map((k) => (
          <li key={k}>{HAZARD_HELP[k]}</li>
        ))}
        {spec.players.movement === "skate" && <li>{SKATE_HELP_TEXT()}</li>}
        {spec.arena.weakIce && <li>{WEAK_ICE_HELP(spec.arena.weakIce.crossings)}</li>}
        {spec.pickups.map((p) => (
          <li key={p.kind}>{PICKUP_HELP[p.kind]}</li>
        ))}
        {spec.pickups.some((p) => p.moving) && <li>{MOVING_COINS_HELP_TEXT()}</li>}
        {spec.players.attack && (
          <li>
            {t(`Schieten: je schot vliegt de kant op waar je het laatst heen bewoog en raakt vijanden (nooit andere spelers). Elk schot doet ${spec.players.attack.damage} schade.`,
               `Shooting: your shot flies the way you last moved and hits enemies (never other players). Each shot does ${spec.players.attack.damage} damage.`)}
          </li>
        )}
        {enemyTiers.map((e) => (
          <li key={e.tier}>
            {e.tier === "normal" ? t("Vijanden", "Enemies") : e.tier === "strong" ? t("Sterke vijanden", "Strong enemies") : t("Elitevijanden", "Elite enemies")} (
            {e.tier === "normal" ? t("rood", "red") : e.tier === "strong" ? t("oranje, groter", "orange, bigger") : t("paars, grootst", "purple, biggest")}){" "}
            {e.behavior === "chase" ? (e.target === "human" ? t("jagen op jou", "chase you") : t("jagen op de dichtstbijzijnde speler", "chase the nearest player")) : t("zwerven rond", "roam around")} — {t("er een aanraken kost een leven.", "touching one costs a life.")}
            {spec.players.attack ? t(` Verslaan: ${e.health} ${e.health === 1 ? "treffer" : "treffers"}.`, ` Defeat: ${e.health} ${e.health === 1 ? "hit" : "hits"}.`) : ""}
          </li>
        ))}
      </ul>
      <p className="hint">{touch ? t("Tik op Pauze om te pauzeren.", "Tap Pause to pause.") : t("Druk op P om te pauzeren.", "Press P to pause.")}</p>
    </section>
  );
}
