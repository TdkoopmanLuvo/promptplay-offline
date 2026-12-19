import type { GameSpec } from "@/spec/schema";
import { lang, t } from "@/i18n/lang";

/**
 * Bounded scope checks for what this prototype can build (English and Dutch).
 *
 * - `unsupportedRequest`: mechanics the engine does not have. Runs after the
 *   request safety checks and before any generation, so the person hears it
 *   at once, with a simpler request that does fit.
 * - `requestedFeatures` / `missingFeatures`: supported mechanics a request
 *   names, and which of them a generated game does not contain, so a result
 *   never claims a feature that is not in the playable game.
 *
 * This is a keyword check, not a general intent parser. It never makes an
 * unsafe request acceptable: safety runs first and decides on its own.
 */

const NEG = /\b(?:no|not|without|never|remove|delete|stop|zonder|geen|niet|verwijder|weg)\s+(?:\S+\s+){0,2}$/iu;

/** True when `re` matches at a place that is not negated ("no enemies", "zonder vijanden"). */
function mentions(text: string, re: RegExp): boolean {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const m of text.matchAll(g)) {
    if (!NEG.test(text.slice(0, m.index))) return true;
  }
  return false;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20,
  een: 1, één: 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9, tien: 10, twaalf: 12, twintig: 20,
};
const NUM = String.raw`(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|een|één|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|twaalf|twintig)`;
const toNumber = (s: string) => (/^\d+$/u.test(s) ? Number(s) : (NUMBER_WORDS[s.toLowerCase()] ?? NaN));

const RIVALS = String.raw`(?:bots?|computer\s*players?|computerspelers?|competitors?|concurrenten|concurrent|opponents?|tegenstanders?|tegenspelers?|rivals?|rivalen)`;

/** Seconds in a "5 minutes" / "90 seconds" / "5 minuten" round length, or null. */
function roundSeconds(text: string): number | null {
  const m = new RegExp(String.raw`\b${NUM}\s*(minutes?|minuten|minuut|min|seconds?|seconden|sec|s)\b`, "iu").exec(text);
  if (!m) return null;
  const n = toNumber(m[1]!);
  if (!Number.isFinite(n)) return null;
  return /^m/iu.test(m[2]!) ? n * 60 : n;
}

function rivalsRequested(text: string): number | null {
  const m = new RegExp(String.raw`\b${NUM}\s+(?:\S+\s+)?${RIVALS}\b`, "iu").exec(text);
  if (!m) return null;
  const n = toNumber(m[1]!);
  return Number.isFinite(n) ? n : null;
}

const ITEM = String.raw`\b(?:coins?|munten|muntjes?|items?|pickups?|power-?ups?|candies|candy|snoepjes?|snoep|voorwerpen|eten|food)\b`;
const ITEM_MOVES = new RegExp(String.raw`${ITEM}([^.!?]{0,40}?)\b(?:move|moves|moving|wander\w*|fly|flies|bewegen|beweegt|bewegend\w*|vliegen|rondlopen|richting|direction)\b`, "giu");
/** Another subject between the item and the verb: "collect coins while you move" is about the player, not the coins. */
const OTHER_SUBJECT = /\b(?:you|je|jij|u|player|players|speler|spelers|we|wij|ik|i|while|terwijl|when|wanneer|als|and|en|to|om|met|with|using|door)\b/iu;

/** True when the request asks for the items themselves to move (not the player). */
export function itemsMove(text: string): boolean {
  for (const m of text.matchAll(ITEM_MOVES)) {
    if (!OTHER_SUBJECT.test(m[1] ?? "")) return true;
  }
  return false;
}

interface Limit {
  id: string;
  /** What is not supported, shown to the person. */
  label: string;
  test: (text: string) => boolean;
  /**
   * A change that comes closest, for change requests. Only exact, bounded edits that do not depend
   * on the model (verified with the live model on 14 Nov); null when there is none.
   */
  instead: string | null;
}

const LIMITS: Limit[] = [
  {
    id: "key_exit_goal",
    // Since 11 Dec 2026 a maze with an exit is a game type of its own (winCondition reach_exit); a key is not.
    get label() { return t("een sleutel pakken (een doolhof met een uitgang kan wel)", "collecting a key (a maze with an exit is possible)"); },
    test: (t) => mentions(t, /\b(?:(?:collect|find|pick\s+up|verzamel|vind|pak)\s+(?:a\s+|the\s+|een\s+|de\s+)?(?:key|sleutel))\b/iu),
    instead: null,
  },
  {
    id: "trading",
    get label() { return t("handelen, grondstoffen en wisselende prijzen", "trading, resources and changing prices"); },
    test: (t) => mentions(t, /\b(?:trad(?:e|es|ing)|handel(?:en|t|s)?|handelsspel\w*|grondsto(?:f|ffen)|resources?|raw materials|wisselende prijzen|prijzen\s+(?:die\s+)?(?:veranderen|wisselen|stijgen|dalen)|marktprijzen|prijsschommelingen|(?:changing|rising|falling|market)\s+prices|stock\s*market|beurs|economy|economie|buy(?:ing)? and sell(?:ing)?|kopen en verkopen|in- en verkopen)\b/iu),
    instead: null,
  },
  {
    id: "platforms",
    get label() { return t("platformspellen van opzij: platforms om op te springen, ladders, zwaartekracht en dingen die over het scherm naar beneden vallen (PromptPlay-games zie je van boven)", "side-view platform games: platforms to jump onto, ladders, gravity and things falling down the screen (PromptPlay games are seen from above)"); },
    test: (t) =>
      mentions(t, /\b(?:platforms?|platformer\w*|platformspel\w*|ladders?|zwaartekracht|gravity|side[- ]?view|side[- ]?scroll\w*|zijaanzicht|zijkant\s+gezien)\b/iu) ||
      /\b(?:top|bottom)\s+of\s+(?:the\s+)?screen\b[^]*\b(?:top|bottom)\s+of\s+(?:the\s+)?screen\b/iu.test(t) ||
      /\b(?:bovenkant|onderkant)\s+van\s+het\s+scherm\b[^]*\b(?:bovenkant|onderkant)\s+van\s+het\s+scherm\b/iu.test(t),
    instead: null,
  },
  {
    // a tester, 29 Nov 2026: "There is water on bottom of screen. If character drops there, it is slow to move".
    id: "water",
    get label() { return t("water waarin je zwemt of langzamer wordt", "water you swim in or that slows you down"); },
    test: (t) =>
      mentions(t, /\b(?:swim\w*|zwem\w*|drown\w*|verdrink\w*)\b/iu) ||
      /\bwater\b[^.!?]{0,80}\b(?:slow\w*|langzam\w*|trager|traag|drop\w*|fall\w*|val\w*|zak\w*|sink\w*|bottom|onderkant)\b/iu.test(t) ||
      /\b(?:slow\w*|langzam\w*|trager|traag|drop\w*|fall\w*|zak\w*|sink\w*)\b[^.!?]{0,40}\b(?:in|into)\s+(?:the\s+|het\s+)?water\b/iu.test(t),
    instead: null,
  },
  {
    // a tester, 29 Nov 2026: "more size … Bigger the size, slower, but bigger pushes smaller sized one".
    id: "grow_push",
    get label() { return t("groter worden of elkaar wegduwen", "growing bigger or pushing each other away"); },
    test: (t) =>
      /\b(?:more size|bigger (?:the )?size|grow(?:s|ing)? (?:bigger|larger)|get(?:s|ting)? bigger|groter (?:worden|wordt|maken)|groeien|groeit)\b/iu.test(t) ||
      /\b(?:push\w*|duw\w*|shove\w*|bump\w*)\b[^.!?]{0,40}\b(?:smaller|other|each other|one another|kleinere?|andere|elkaar)\b/iu.test(t),
    instead: null,
  },
  {
    id: "custom_effects",
    get label() { return t("voorwerpen met eigen effecten (er zijn alleen munten, snelheidsboosts en schilden)", "items with their own effects (there are only coins, speed boosts and shields)"); },
    test: (t) =>
      /\b(?:different|verschillende|eigen|own|special|speciale|unique|unieke)\s+(?:\S+\s+){0,2}(?:effects?|effecten|powers?|krachten)\b/iu.test(t) ||
      /\b(?:effects?|effecten)\s+(?:op|on)\s+(?:de\s+|the\s+)?(?:speler|player)/iu.test(t) ||
      /\b(?:voorwerpen|items|objects)\s+(?:die|that|which)\s+(?:de\s+|the\s+)?(?:speler|spelers|player|players)\s+(?:beïnvloeden|beinvloeden|affect|change|veranderen)/iu.test(t),
    get instead() { return t("Voeg snelheids- en schildbonussen toe", "Add speed and shield pickups"); },
  },
  {
    id: "player_vs_player",
    get label() { return t("spelers die elkaar aanvallen (schoten raken alleen vijanden)", "players attacking each other (shots only hit enemies)"); },
    test: (t) =>
      /\b(?:attack\w*|shoot\w*|hit\w*|fight\w*|punch\w*|aanvallen|aanval|valt|vallen\s+aan|schiet\w*|slaan|slaat|vecht\w*)\b[^.!?]{0,30}\b(?:other players|each other|one another|elkaar|andere spelers|de andere speler|tegenstanders?|concurrenten)\b/iu.test(t) ||
      /\b(?:other players|andere spelers|tegenstanders|concurrenten)\b[^.!?]{0,20}\b(?:attack\w*|aanvallen|aan\s+te\s+vallen|schieten|beschieten)\b/iu.test(t),
    instead: null,
  },
  {
    id: "too_many_rivals",
    get label() { return t("meer dan 3 bots of 4 spelers", "more than 3 bots or 4 players"); },
    test: (t) => {
      const n = rivalsRequested(t);
      const players = new RegExp(String.raw`\b${NUM}\s+(?:players|spelers)\b`, "iu").exec(t);
      return (n !== null && n > 3) || (players !== null && toNumber(players[1]!) > 4);
    },
    instead: null,
  },
  {
    id: "chat",
    get label() { return t("chat, praten of berichtjes tussen spelers (samen spelen kan op één apparaat of in een live kamer, zonder chat)", "chat, talking or messages between players (you can play together on one device or in a live room, without chat)"); },
    test: (t) => mentions(t, /\b(?:chat\w*|voice ?chat|spraakchat|berichtjes?\s+(?:sturen|stuurt|naar)|praten met (?:andere|elkaar|vrienden|spelers)|talk(?:ing)? (?:to|with) (?:other|each other|friends|players)|send(?:ing)? messages)\b/iu),
    instead: null,
  },
  {
    id: "flying",
    get label() { return t("vliegen (spelers lopen, sprinten, springen of schaatsen over de vloer)", "flying (players walk, dash, jump or skate over the floor)"); },
    test: (t) => mentions(t, /\b(?:spelers?|players?|je|jij|ik|poppetjes?|figuurtjes?|characters?|you)\b[^.!?]{0,30}\b(?:vliegt|vliegen|kunnen vliegen|fly|flying)\b/iu),
    instead: null,
  },
  {
    id: "three_d",
    get label() { return t("3D of door de ogen van je figuur kijken (PromptPlay-games zijn 2D en van boven gezien)", "3D or seeing through the eyes of your character (PromptPlay games are 2D and seen from above)"); },
    test: (t) => mentions(t, /\b(?:3d|3-d|driedimensionaal|first[- ]person|eerste[- ]persoon\w*|ego[- ]?shooter|virtual reality)\b/iu),
    instead: null,
  },
  {
    id: "levels",
    get label() { return t("meerdere levels na elkaar (een game is één ronde)", "several levels in a row (a game is one round)"); },
    test: (t) => /\b(?:\d+|twee|drie|vier|vijf|tien|meerdere|verschillende|nieuwe|volgende|multiple|several|next|new)\s+(?:levels?|niveaus?|werelden|worlds)\b/iu.test(t) || /\b(?:level|niveau)\s+(?:omhoog|up|2|twee)\b/iu.test(t),
    instead: null,
  },
  {
    id: "own_images",
    get label() { return t("eigen tekeningen of foto's in de game (figuren en arena worden met vaste vormen getekend)", "your own drawings or photos in the game (characters and arena are drawn with fixed shapes)"); },
    test: (t) => mentions(t, /\b(?:(?:mijn|eigen|een)\s+(?:eigen\s+)?(?:tekening\w*|foto'?s?|plaatje\w*|selfie\w*)|upload\w*|my (?:own )?(?:drawing|photo|picture)s?)\b/iu),
    instead: null,
  },
  {
    id: "building",
    get label() { return t("bouwen of craften (huizen, muren of kastelen maken)", "building or crafting (houses, walls or castles)"); },
    test: (t) => mentions(t, /\b(?:(?:huizen|huis|hutten|hut|kastelen|kasteel|muren|muur|torens?|bruggen)\s+(?:bouwen|bouw|bouwt|maken)|bouw(?:en|t)?\s+(?:een\s+)?(?:huis|hut|kasteel|muur|toren|brug)|craft\w*|build(?:ing)? (?:a |the |your )?(?:house|castle|walls?|base|tower|bridge))\b/iu),
    instead: null,
  },
  {
    id: "long_round",
    get label() { return t("rondes langer dan 5 minuten", "rounds longer than 5 minutes"); },
    test: (t) => (roundSeconds(t) ?? 0) > 300,
    get instead() { return t("Laat het spel 300 seconden duren", "Make the game last 300 seconds"); },
  },
];

/** True when the request asks for players attacking each other (a game mechanic this prototype lacks). */
export function asksPlayerVsPlayer(text: string): boolean {
  return LIMITS.find((l) => l.id === "player_vs_player")!.test(text.normalize("NFKC"));
}

/** Supported mechanics a request can name, and how to see them in a spec. */
interface Feature {
  id: string;
  label: string;
  test: RegExp;
  present: (s: GameSpec) => boolean;
}

/** A contest between players ("competition", "the winner", "opponents"), not a solo score attempt. */
const COMPETITION = /\b(?:competition|competitions|compete|competing|competitors?|contest|wedstrijd\w*|competitie|winner|winnaar|tegen elkaar|against each other|opponents?|tegenstanders?|rivals?|rivalen|beat the others|versla de anderen)\b/iu;
const SOLO = /\b(?:one[- ]player|single[- ]player|1[- ]player|solo|alone|by myself|alleen|in je eentje|voor (?:één|een|1) speler|no (?:bots|opponents)|zonder (?:bots|tegenstanders))\b/iu;

/** True when the idea is a contest and does not say it is a solo game. */
export function asksCompetition(text: string): boolean {
  const t = text.normalize("NFKC");
  return COMPETITION.test(t) && !SOLO.test(t);
}

const hasHazard = (s: GameSpec, kind: string) =>
  s.hazards.some((h) => h.kind === kind && h.count > 0) || s.events.some((e) => e.action.kind === "hazard.spawn" && e.action.hazard === kind);

/** Ice skating: accelerating, gliding movement. */
export const SKATE = /\b(?:skat\w*|schaats\w*|ijsbaan|momentum|inertia|acceleration|accelerating|versnellende|glid\w*|glijd\w*|glijden|slippery|sliding|glad(?:de)? ijs)\b/iu;
/** Weak ice: spots that crack and break. */
export const WEAK_ICE = /\b(?:(?:weak|thin|zwakke?|dunne?)\s+(?:\S+\s+)?(?:spots?|ice|ijs|plekken|plekjes|tiles?|tegels?)|crack\w*|scheur\w*|barst\w*|fall(?:s)? through|door het ijs|breaks? through)\b/iu;

export const FEATURES: Feature[] = [
  {
    id: "bots",
    get label() { return t("bots om tegen te spelen", "bots to play against"); },
    test: new RegExp(String.raw`\b(?:${RIVALS.slice(3, -1)}|race against|tegen\s+(?:de\s+)?computer)\b`, "iu"),
    present: (s) => s.players.controllers.includes("bot"),
  },
  {
    id: "enemies",
    get label() { return t("vijanden", "enemies"); },
    test: /\b(?:enem(?:y|ies)|vijand(?:en)?|monsters?|zombies?|slimes?|drones?)\b/iu,
    present: (s) => s.enemies.some((e) => e.count > 0) || s.events.some((e) => e.action.kind === "enemy.spawn"),
  },
  {
    id: "falling",
    get label() { return t("vallende voorwerpen", "falling objects"); },
    test: /\b(?:falling|vallend(?:e)?|neervallend(?:e)?|raining|regent|from the sky|uit de lucht)\b/iu,
    present: (s) => hasHazard(s, "falling_block"),
  },
  {
    id: "items",
    get label() { return t("bonussen voor de speler (snelheidsboost of schild)", "power-ups for the player (speed boost or shield)"); },
    test: /\b(?:power-?ups?|items?|voorwerpen|bonussen|boosts?|shields?|schild(?:en)?)\b/iu,
    present: (s) => s.pickups.some((p) => p.kind === "speed" || p.kind === "shield"),
  },
  {
    id: "coins",
    get label() { return t("munten", "coins"); },
    test: /\b(?:coins?|munt\w*)\b/iu,
    present: (s) => s.pickups.some((p) => p.kind === "coin"),
  },
  {
    id: "shooting",
    get label() { return t("schieten", "shooting"); },
    test: /\b(?:shoot\w*|zap\w*|schiet\w*|blaster)\b/iu,
    present: (s) => s.players.attack !== null,
  },
  {
    id: "jump",
    get label() { return t("springen", "jumping"); },
    test: /\b(?:jump\w*|springen|springt|spring)\b/iu,
    present: (s) => s.players.abilities.includes("jump"),
  },
  {
    id: "skating",
    get label() { return t("schaatsen (spelers trekken op en glijden door)", "skating (players speed up and glide)"); },
    test: SKATE,
    present: (s) => s.players.movement === "skate",
  },
  {
    id: "weak_ice",
    get label() { return t("zwak ijs dat scheurt en breekt", "weak ice that cracks and breaks"); },
    test: WEAK_ICE,
    present: (s) => Boolean(s.arena.weakIce),
  },
  {
    id: "moving_coins",
    get label() { return t("munten die bewegen", "coins that move"); },
    test: /\b(?:(?:coins?|munten|muntjes?)\s+(?:\S+\s+){0,2}(?:move|moving|wander\w*|glide|bewegen|beweegt|glijden)|(?:moving|bewegende)\s+(?:coins?|munten))\b/iu,
    present: (s) => s.pickups.some((p) => (p.kind === "coin" || p.kind === "red_coin") && p.moving),
  },
  {
    id: "red_coins",
    get label() { return t("rode munten van 5 punten", "red coins worth 5 points"); },
    test: /\b(?:red|rode)\s+(?:coins?|munten|muntjes?)\b/iu,
    present: (s) => s.pickups.some((p) => p.kind === "red_coin"),
  },
  {
    id: "dash",
    get label() { return t("sprinten", "dashing"); },
    test: /\b(?:dash\w*)\b/iu,
    present: (s) => s.players.abilities.includes("dash"),
  },
];

export interface ScopeStop {
  /** Labels of what is not supported. */
  unsupported: string[];
  /** A request that fits this prototype and keeps as much of the idea as possible (null: none). */
  suggestion: string | null;
  message: string;
}

function clampSeconds(n: number | null): number {
  if (n === null || !Number.isFinite(n)) return 60;
  return Math.min(300, Math.max(30, Math.round(n)));
}

function createSuggestion(text: string, features: string[]): string {
  const rivals = Math.min(3, rivalsRequested(text) ?? (features.includes("bots") ? 3 : asksCompetition(text) || /\b(?:characters|personages|figuren)\b/iu.test(text) ? 2 : 0));
  const seconds = clampSeconds(roundSeconds(text));
  const en = lang() === "en";
  const time = seconds % 60 === 0
    ? `${seconds / 60} ${en ? (seconds === 60 ? "minute" : "minutes") : seconds === 60 ? "minuut" : "minuten"}`
    : `${seconds} ${en ? "seconds" : "seconden"}`;
  const extras: string[] = [];
  if (features.includes("falling")) extras.push(t("vallende blokken om te ontwijken", "falling blocks to dodge"));
  if (features.includes("items") || /\b(?:candy|candies|snoep\w*|effects?|effecten)\b/iu.test(text)) extras.push(t("snelheids- en schildbonussen", "speed and shield pickups"));
  if (features.includes("enemies")) extras.push(t("een paar vijanden", "a few enemies"));
  const against = rivals > 0 ? (en ? ` against ${rivals} ${rivals === 1 ? "bot" : "bots"}` : ` tegen ${rivals} ${rivals === 1 ? "bot" : "bots"}`) : "";
  // The exact shapes suggestedGame() recognises (src/pipeline/suggested-game.ts), in both languages.
  if (en) return `A coin race${against}. Most coins in ${time} wins.${extras.length ? ` Add ${extras.join(" and ")}.` : ""}`;
  const extra = extras.length ? ` Voeg ${extras.join(" en ")} toe.` : "";
  return `Een muntenrace${against}. Wie in ${time} de meeste munten heeft, wint.${extra}`;
}

/** Stops a request that needs mechanics this prototype does not have. Null when it fits. */
export function unsupportedRequest(text: string, mode: "create" | "modify"): ScopeStop | null {
  const normal = text.normalize("NFKC");
  const hits = LIMITS.filter((l) => l.test(normal));
  if (hits.length === 0) return null;
  const features = FEATURES.filter((f) => mentions(normal, f.test)).map((f) => f.id);
  const suggestion = mode === "create" ? createSuggestion(normal, features) : (hits.find((h) => h.instead)?.instead ?? null);
  const what = hits.map((h) => h.label).join("; ");
  const message =
    mode === "create"
      ? t(`Dit kan PromptPlay nog niet maken: ${what}. Er is niets gemaakt en het telt niet mee voor je limiet. Een eenvoudigere versie die wel werkt:`,
          `PromptPlay can't build this yet: ${what}. Nothing was made and it does not count towards your limit. A simpler version that does work:`)
      : t(`Deze wijziging kan PromptPlay nog niet maken: ${what}. Je game is niet veranderd.${suggestion ? " Een wijziging die wel werkt:" : ""}`,
          `PromptPlay can't make this change yet: ${what}. Your game has not changed.${suggestion ? " A change that does work:" : ""}`);
  return { unsupported: hits.map((h) => h.label), suggestion, message };
}

/** Supported mechanics the request names (negations such as "no enemies" excluded). */
export function requestedFeatures(text: string): string[] {
  const normal = text.normalize("NFKC");
  return FEATURES.filter((f) => mentions(normal, f.test)).map((f) => f.id);
}

/** Labels of requested features that the game does not contain. */
export function missingFeatures(requested: string[], spec: GameSpec): string[] {
  return FEATURES.filter((f) => requested.includes(f.id) && !f.present(spec)).map((f) => f.label);
}

/** True when two games play the same: everything except title, description and seed is equal. */
export function samePlay(a: GameSpec, b: GameSpec): boolean {
  const strip = (s: GameSpec) => JSON.stringify({ ...s, meta: null, seed: null });
  return strip(a) === strip(b);
}
