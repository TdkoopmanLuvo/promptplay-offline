import neonEscape from "@/spec/examples/neon-escape.json";
import ijsbaan from "@/spec/examples/ijsbaan.json";
import lavaSprong from "@/spec/examples/lava-sprong.json";
import snoepjacht from "@/spec/examples/snoepjacht.json";
import doolhof from "@/spec/examples/doolhof.json";
import { EXAMPLE_SPECS } from "@/spec/examples";
import { t } from "@/i18n/lang";

/**
 * Ready-made starts on the home page. One tap fills in a usable idea and gives a playable result at once:
 * each game idea comes with a fixed game plan (a checked example spec), because the local AI needs about
 * 25–60 s for a new game on the current server. The page says which route was used, and offers to let the
 * AI make its own version of the same idea. The music ideas open "Muziek maken", where the local AI gets at
 * most 6 s before fixed rules choose the plan.
 */

export interface GamePreset { id: string; label: string; prompt: string; spec: unknown }

export const GAME_PRESETS: readonly GamePreset[] = [
  { id: "coin-rush", get label() { return t("Munten verzamelen", "Collect coins"); }, get prompt() { return t("Pak in 60 seconden meer munten dan de anderen, terwijl de randen van de arena afbrokkelen.", "Grab more coins than the others in 60 seconds while the edges of the arena crumble away."); }, spec: EXAMPLE_SPECS["coin-rush"] },
  { id: "floor-frenzy", get label() { return t("Verschuivende vloer", "Shifting floor"); }, get prompt() { return t("Vier spelers op één vloer die elke 20 seconden verschuift. Wie het laatst overeind staat, wint.", "Four players on one floor that shifts every 20 seconds. The last one standing wins."); }, spec: EXAMPLE_SPECS["floor-frenzy"] },
  { id: "slime-blaster", get label() { return t("Slijmpjes zappen", "Zap the slimes"); }, get prompt() { return t("Slijmpjes jagen op je. Zap ze voordat ze je raken; elke 20 seconden komt er een sterkere bij.", "Slimes chase you. Zap them before they hit you; every 20 seconds a stronger one joins."); }, spec: EXAMPLE_SPECS["slime-blaster"] },
  { id: "neon-escape", get label() { return t("Ontsnap aan drones", "Escape the drones"); }, get prompt() { return t("Ontsnap 45 seconden aan drones die je achtervolgen, en pak een schild als je het nodig hebt.", "Escape drones that chase you for 45 seconds, and grab a shield when you need one."); }, spec: neonEscape },
  { id: "doolhof", get label() { return t("Ontsnap uit het doolhof", "Escape the maze"); }, get prompt() { return t("Je staat in een doolhof boven de lava. Vind de groene deur binnen 60 seconden.", "You are in a maze above the lava. Find the green door within 60 seconds."); }, spec: doolhof },
  { id: "ijsbaan", get label() { return t("Glibberige ijsbaan", "Slippery ice rink"); }, get prompt() { return t("Glij over het ijs, ontwijk rollende sneeuwballen en pas op voor dun ijs. Overleef 45 seconden.", "Glide over the ice, dodge rolling snowballs and watch out for thin ice. Survive 45 seconds."); }, spec: ijsbaan },
  { id: "lava-sprong", get label() { return t("Lavasprong", "Lava jump"); }, get prompt() { return t("De vloer zakt van buiten naar binnen weg in de lava. Spring over de gaten en blijf als laatste staan.", "The floor sinks into the lava from the outside in. Jump over the gaps and be the last one standing."); }, spec: lavaSprong },
  { id: "snoepjacht", get label() { return t("Snoepjacht", "Candy hunt"); }, get prompt() { return t("Pak zwevende snoepjes in 60 seconden; rode zijn extra veel waard. Ontwijk het rollende gombeertje.", "Grab floating sweets in 60 seconds; red ones are worth extra. Dodge the rolling gummy bear."); }, spec: snoepjacht },
  { id: "sweeper-survival", get label() { return t("Samen overleven (2 spelers)", "Survive together (2 players)"); }, get prompt() { return t("Spring samen over de draaiende veger en ontwijk vallende blokken. Overleef 45 seconden met z'n tweeën.", "Jump together over the spinning sweeper and dodge falling blocks. Survive 45 seconds as a pair."); }, spec: EXAMPLE_SPECS["sweeper-survival"] },
];

export { MUSIC_PRESETS, musicPresetHref, MUSIC_PRESET_AI_BUDGET_MS, type MusicPreset } from "./quick-start-music";
