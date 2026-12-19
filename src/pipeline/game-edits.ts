import { LIMITS, type GameSpec } from "@/spec/schema";
import { t } from "@/i18n/lang";

/**
 * Exact game changes found in playtest feedback (a tester, 29 Nov 2026), made by code without a model:
 *
 * - "Make enemies be competitors who are also trying to collect coins" → the enemies become rival bots;
 * - "Make coins move around" → coins glide slowly over the floor;
 * - "Add red coins worth 5 points" → a rarer red coin worth five points;
 * - "Make more enemies" → more enemies, or (in a game whose enemies became rivals) one more rival;
 * - "Add more opponents / bots" → one more rival bot;
 * - "Maak het moeilijker / makkelijker" → dangers a bit faster and one life less (or the reverse). The tester
 *   journey of 3 Dec 2026 typed it first; through the model it took 5½ minutes and then failed (2/9 on 20 Nov).
 *
 * Each change keeps the rest of the current game exactly as it is. When the change cannot apply to
 * this game, `gameEditLimit` says why in fixed words before anything is generated. All outer checks
 * (safety, schema, changed paths, semantic checks, playtest, "is the change really in the game") still run.
 */
export type GameEdit = "enemies_to_rivals" | "moving_coins" | "red_coins" | "more_enemies" | "more_rivals" | "harder" | "easier";

const ENEMY = String.raw`(?:enem(?:y|ies)|vijand(?:en)?|monsters?|creatures?|wezens?)`;
const RIVAL = String.raw`(?:compet\w*|concurrent\w*|opponents?|tegenstanders?|tegenspelers?|rivals?|rivalen|bots?|computer\s*(?:players?|spelers?))`;
const COIN = String.raw`(?:coins?|munten|muntjes?)`;
const MORE = String.raw`(?:more|extra|another|additional|meer|nog\s+(?:een|meer)|add|voeg)`;

const FORMS: [GameEdit, RegExp][] = [
  // Enemies that become competitors / collect coins themselves.
  ["enemies_to_rivals", new RegExp(String.raw`\b${ENEMY}\b[^.!?]{0,80}\b(?:${RIVAL}|(?:also|ook)\s+(?:\S+\s+){0,4}(?:collect\w*|verzamel\w*|pak\w*|grab\w*))`, "iu")],
  ["enemies_to_rivals", new RegExp(String.raw`\b(?:turn|change|maak|verander)\s+(?:the\s+|de\s+)?${ENEMY}\s+(?:into|in|naar)\s+(?:\S+\s+)?${RIVAL}`, "iu")],
  // Coins that move around.
  ["moving_coins", new RegExp(String.raw`\b${COIN}\s+(?:\S+\s+){0,2}(?:move|moving|wander\w*|glide|slide|bewegen|beweegt|rondbewegen|rondglijden|glijden|zweven)\b`, "iu")],
  ["moving_coins", new RegExp(String.raw`\b(?:moving|bewegende|glijdende)\s+${COIN}\b`, "iu")],
  // Red (or bonus) coins worth more points.
  ["red_coins", new RegExp(String.raw`\b(?:red|rode|rood|bonus|gouden|golden|big|grote)\s+${COIN}\b`, "iu")],
  ["red_coins", new RegExp(String.raw`\b${COIN}\b[^.!?]{0,40}\b(?:worth|waard|counts?\s+for|telt\s+voor)\s+(?:\S+\s+)?(?:5|five|vijf)\s+(?:points?|punten)`, "iu")],
  // More opponents / more enemies.
  ["more_rivals", new RegExp(String.raw`\b${MORE}\s+(?:\S+\s+)?${RIVAL}`, "iu")],
  ["more_enemies", new RegExp(String.raw`\b${MORE}\s+(?:\S+\s+)?${ENEMY}\b`, "iu")],
  // The whole game harder or easier ("harder lopen" is about speed and goes elsewhere).
  ["harder", /\b(?:moeilijker|lastiger|uitdagender|pittiger|zwaarder|harder(?!\s+(?:lopen|rennen|bewegen))|more difficult|more challenging|tougher|less easy)\b/iu],
  ["easier", /\b(?:makkelijker|gemakkelijker|eenvoudiger|simpeler|minder moeilijk|easier|less difficult|less hard|simpler)\b/iu],
];

/** Words of another kind of change in the same request ("move faster and add enemies"): the general route decides. */
const OTHER_CHANGE = /\b(?:faster|slower|sneller|langzamer|seconds?|seconden|minutes?|minuten|theme|thema|lives|levens|health|levenspunten|jump|springen|dash|shoot\w*|schiet\w*)\b/iu;

/** The exact change a request asks for, or null. A request that also asks other things is left to the other routes. */
export function gameEditFor(request: string): GameEdit | null {
  const text = request.normalize("NFKC").replace(/\s+/gu, " ").trim();
  // Several changes at once ("and also make it faster") are not this route's job.
  if (OTHER_CHANGE.test(text)) return null;
  const hits = new Set(FORMS.filter(([, re]) => re.test(text)).map(([edit]) => edit));
  if (hits.size !== 1) return null;
  return [...hits][0]!;
}

const humans = (s: GameSpec) => s.players.controllers.filter((c) => c === "human").length;
const bots = (s: GameSpec) => s.players.controllers.filter((c) => c === "bot").length;
const enemyCount = (s: GameSpec) => s.enemies.reduce((n, e) => n + e.count, 0);
const hasCoins = (s: GameSpec) => s.pickups.some((p) => p.kind === "coin" || p.kind === "red_coin");
const coinGame = (s: GameSpec) => s.winCondition.type === "most_points" && s.winCondition.source === "pickups";
const unchanged = () => t(" Je game is niet veranderd.", " Your game has not changed.");

/** Why the change cannot apply to this game (fixed words), or null when it can. */
export function gameEditLimit(spec: GameSpec, edit: GameEdit): string | null {
  switch (edit) {
    case "enemies_to_rivals":
      if (spec.enemies.length === 0 && !spec.events.some((e) => e.action.kind === "enemy.spawn")) {
        const n = bots(spec);
        return n > 0
          ? t(`Deze game heeft geen vijanden: ${n === 1 ? "de computerspeler strijdt al" : `de ${n} computerspelers strijden al`} met je om de munten.`,
              `This game has no enemies: ${n === 1 ? "the computer player already competes" : `the ${n} computer players already compete`} with you for the coins.`) + unchanged()
          : t("Deze game heeft geen vijanden om tegenstanders van te maken.", "This game has no enemies to turn into competitors.") + unchanged();
      }
      if (!coinGame(spec) || !hasCoins(spec)) return t("Tegenstanders verzamelen munten, maar deze game win je niet met munten.", "Competitors collect coins, but this game is not won with coins.") + unchanged();
      if (humans(spec) >= LIMITS.playersMax) return t(`Deze game heeft al ${LIMITS.playersMax} spelers, het maximum.`, `This game already has ${LIMITS.playersMax} players, the maximum.`) + unchanged();
      return null;
    case "harder": case "easier":
      return difficultyEdit(spec, edit) ? null : t(`Deze game is al zo ${edit === "harder" ? "moeilijk" : "makkelijk"} als PromptPlay hem kan maken.`, `This game is already as ${edit === "harder" ? "hard" : "easy"} as PromptPlay can make it.`) + unchanged();
    case "moving_coins":
      if (!spec.pickups.some((p) => p.kind === "coin" || p.kind === "red_coin")) return t("Deze game heeft geen munten.", "This game has no coins.") + unchanged();
      if (spec.pickups.filter((p) => p.kind === "coin" || p.kind === "red_coin").every((p) => p.moving)) return t("De munten in deze game bewegen al.", "The coins in this game already move.") + unchanged();
      return null;
    case "red_coins":
      if (spec.pickups.some((p) => p.kind === "red_coin")) return t("Deze game heeft al rode munten van 5 punten.", "This game already has red coins worth 5 points.") + unchanged();
      if (spec.winCondition.type !== "most_points" || spec.winCondition.source !== "pickups") return t("Rode munten geven punten, maar deze game win je niet met muntpunten.", "Red coins give points, but this game is not won with coin points.") + unchanged();
      if (spec.pickups.length >= LIMITS.pickupsMax) return t(`Deze game heeft al het maximale aantal soorten bonussen (${LIMITS.pickupsMax}).`, `This game already has the maximum number of pickup kinds (${LIMITS.pickupsMax}).`) + unchanged();
      return null;
    case "more_rivals":
      if (spec.players.count >= LIMITS.playersMax) return t(`Deze game heeft al ${LIMITS.playersMax} spelers, het maximum.`, `This game already has ${LIMITS.playersMax} players, the maximum.`) + unchanged();
      return null;
    case "more_enemies":
      if (spec.enemies.length === 0 && bots(spec) > 0) return gameEditLimit(spec, "more_rivals");
      if (spec.enemies.length > 0 && spec.enemies.every((e) => e.count >= 6)) return t("Deze game heeft al het maximale aantal vijanden.", "This game already has the maximum number of enemies.") + unchanged();
      if (enemyCount(spec) >= LIMITS.totalEnemyCap) return t("Deze game heeft al het maximale aantal vijanden.", "This game already has the maximum number of enemies.") + unchanged();
      return null;
  }
}

export interface EditEnvelope {
  declined: false;
  declineReason: null;
  summary: string;
  assumptions: string[];
  unsupported: never[];
  changedPaths: string[];
  spec: GameSpec;
}

function withBots(spec: GameSpec, extra: number): GameSpec {
  const next = structuredClone(spec);
  const add = Math.max(0, Math.min(extra, LIMITS.playersMax - next.players.count));
  next.players.controllers = [...next.players.controllers, ...Array.from({ length: add }, () => "bot" as const)];
  next.players.count = next.players.controllers.length;
  // Room for everyone: the arena grows a little for 3–4 players (as new games do).
  if (next.players.count >= 3 && next.arena.width < 14) {
    next.arena.width = 14;
    next.arena.height = Math.max(next.arena.height, 14);
  }
  // More skaters cross weak ice more often: a fifth fewer weak tiles per added player keeps the round fair
  // (measured 29 Nov: a 4th skater on 36 weak tiles failed the fairness playtest for one game; 29 tiles passed).
  if (add > 0 && next.arena.weakIce) {
    next.arena.weakIce = { ...next.arena.weakIce, tiles: Math.max(2, Math.round(next.arena.weakIce.tiles * Math.pow(0.8, add))) };
  }
  return next;
}

const iceNote = (before: GameSpec, after: GameSpec) =>
  before.arena.weakIce && after.arena.weakIce && after.arena.weakIce.tiles < before.arena.weakIce.tiles
    ? t(` Zwak ijs: ${after.arena.weakIce.tiles} tegels in plaats van ${before.arena.weakIce.tiles}, zodat de ronde eerlijk blijft met meer schaatsers.`,
        ` Weak ice: ${after.arena.weakIce.tiles} tiles instead of ${before.arena.weakIce.tiles}, so the round stays fair with more skaters.`)
    : "";

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Harder: one life less, dangers and enemies 25% faster, one more of each danger; easier: the reverse.
 * Always within the schema limits; null when nothing can change any more.
 */
function difficultyEdit(current: GameSpec, edit: "harder" | "easier"): { spec: GameSpec; parts: string[]; paths: string[] } | null {
  const up = edit === "harder";
  const spec = structuredClone(current);
  const parts: string[] = [];
  const paths = new Set<string>();
  const lives = up ? Math.max(1, current.players.lives - 1) : Math.min(3, current.players.lives + 1);
  if (lives !== current.players.lives) {
    spec.players.lives = lives;
    parts.push(t(`${lives} ${lives === 1 ? "leven" : "levens"} in plaats van ${current.players.lives}`, `${lives} ${lives === 1 ? "life" : "lives"} instead of ${current.players.lives}`));
    paths.add("players.lives");
  }
  let dangers = false;
  for (const h of spec.hazards) {
    const speed = round1(Math.min(6, Math.max(1, h.speed * (up ? 1.25 : 0.8))));
    const count = up ? Math.min(5, h.count + 1) : Math.max(h.count > 0 ? 1 : 0, h.count - 1);
    if (speed !== h.speed || count !== h.count) { h.speed = speed; h.count = count; dangers = true; }
  }
  if (dangers) { parts.push(up ? t("gevaren sneller en één extra", "dangers faster and one more") : t("gevaren trager en één minder", "dangers slower and one fewer")); paths.add("hazards"); }
  let enemies = false;
  for (const e of spec.enemies) {
    const speed = round1(Math.min(6, Math.max(0.5, e.speed * (up ? 1.25 : 0.8))));
    if (speed !== e.speed) { e.speed = speed; enemies = true; }
  }
  if (enemies) { parts.push(up ? t("vijanden sneller", "enemies faster") : t("vijanden trager", "enemies slower")); paths.add("enemies"); }
  return parts.length ? { spec, parts, paths: [...paths] } : null;
}

/** The changed game, or null when the change cannot apply (see `gameEditLimit`). */
export function gameEditEnvelope(current: GameSpec, edit: GameEdit, request = ""): EditEnvelope | null {
  const chase = /\b(?:chas\w*|follow\w*|hunt\w*|achterna|volg\w*|jagen|jaagt)\b/iu.test(request);
  if (gameEditLimit(current, edit)) return null;
  const done = (spec: GameSpec, summary: string, changedPaths: string[], assumptions: string[] = []): EditEnvelope =>
    ({ declined: false, declineReason: null, summary, assumptions, unsupported: [], changedPaths, spec });
  switch (edit) {
    case "enemies_to_rivals": {
      const rivals = Math.max(1, Math.min(enemyCount(current) || 1, LIMITS.playersMax - humans(current)));
      const keepBots = bots(current);
      const base = structuredClone(current);
      base.enemies = [];
      base.events = base.events.filter((e) => e.action.kind !== "enemy.spawn" && !(e.action.kind === "modify" && e.action.target.startsWith("enemy.")));
      const spec = withBots(base, Math.max(0, rivals - keepBots));
      const added = spec.players.count - current.players.count;
      const total = bots(spec);
      return done(
        spec,
        t(`De vijanden zijn weg: ${total === 1 ? "1 computerspeler strijdt" : `${total} computerspelers strijden`} nu met je om de munten${added > 0 ? ` (${added} erbij)` : ""}.`,
          `The enemies are gone: ${total === 1 ? "1 computer player now competes" : `${total} computer players now compete`} with you for the coins${added > 0 ? ` (${added} added)` : ""}.`) + iceNote(current, spec),
        ["enemies", "events", "players", "arena"],
        [t("Computerspelers verzamelen munten net als jij; ze vallen nooit aan.", "Computer players collect coins just like you; they never attack.")],
      );
    }
    case "moving_coins": {
      const spec = structuredClone(current);
      for (const p of spec.pickups) if (p.kind === "coin" || p.kind === "red_coin") p.moving = true;
      return done(spec, t("Munten glijden nu langzaam door de arena (langzamer dan de spelers, dus je kunt ze altijd pakken).", "Coins now glide slowly around the arena (slower than the players, so you can always catch them)."), ["pickups"]);
    }
    case "red_coins": {
      const spec = structuredClone(current);
      const moving = current.pickups.some((p) => p.kind === "coin" && p.moving);
      spec.pickups.push({ kind: "red_coin", spawnEverySec: 8, max: 1, ...(moving ? { moving: true } : {}) });
      return done(spec, t("Rode munten van 5 punten toegevoegd (één tegelijk, elke 8 seconden een nieuwe).", "Red coins worth 5 points added (one at a time, a new one every 8 seconds)."), ["pickups"]);
    }
    case "more_rivals": {
      const spec = withBots(current, 1);
      return done(spec, t(`Computerspeler toegevoegd: ${bots(spec) === 1 ? "1 computerspeler strijdt" : `${bots(spec)} computerspelers strijden`} nu met je.`, `Computer player added: ${bots(spec) === 1 ? "1 computer player now competes" : `${bots(spec)} computer players now compete`} with you.`) + iceNote(current, spec), ["players", "arena"]);
    }
    case "more_enemies": {
      if (current.enemies.length === 0 && bots(current) > 0) {
        const spec = withBots(current, 1);
        return done(spec, t(`Deze game heeft geen vijanden: je tegenstanders zijn de computerspelers, dus er kwam er één bij (${bots(spec)} in totaal).`, `This game has no enemies: your opponents are the computer players, so one more joined (${bots(spec)} in total).`) + iceNote(current, spec), ["players", "arena"]);
      }
      const spec = structuredClone(current);
      if (spec.enemies.length === 0) {
        spec.enemies.push(chase
          ? { tier: "normal", behavior: "chase", target: "human", speed: 1.5, health: 1, count: 1 }
          : { tier: "normal", behavior: "roam", target: "nearest_player", speed: 1.5, health: 1, count: 2 });
        return done(spec, chase ? t("Een vijand toegevoegd die op je jaagt.", "Added an enemy that chases you.") : t("2 rondzwervende vijanden toegevoegd om te ontwijken.", "Added 2 roaming enemies to dodge."), ["enemies"]);
      }
      const before = enemyCount(spec);
      let room = LIMITS.totalEnemyCap - before;
      for (const e of spec.enemies) {
        const add = Math.min(2, 6 - e.count, room);
        e.count += add;
        room -= add;
      }
      return done(spec, t(`Meer vijanden: ${enemyCount(spec)} in plaats van ${before} bij de start.`, `More enemies: ${enemyCount(spec)} instead of ${before} at the start.`), ["enemies"]);
    }
    case "harder": case "easier": {
      const d = difficultyEdit(current, edit)!;
      return done(d.spec, edit === "harder" ? t(`Moeilijker: ${d.parts.join(", ")}.`, `Harder: ${d.parts.join(", ")}.`) : t(`Makkelijker: ${d.parts.join(", ")}.`, `Easier: ${d.parts.join(", ")}.`), d.paths);
    }
  }
}

/** The features this change must put in the game (for the "is it really in the game?" check). */
export function gameEditFeatures(edit: GameEdit, current: GameSpec): string[] {
  switch (edit) {
    case "enemies_to_rivals": case "more_rivals": return ["bots"];
    case "moving_coins": return ["moving_coins"];
    case "red_coins": return ["red_coins"];
    case "more_enemies": return current.enemies.length === 0 && bots(current) > 0 ? ["bots"] : ["enemies"];
    case "harder": case "easier": return [];
  }
}
