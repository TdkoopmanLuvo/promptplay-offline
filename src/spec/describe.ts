import type { Action, AttackDef, EnemyDef, GameSpec, HazardDef, PickupDef, TimedEvent, Trigger } from "./schema";
import { lang, t } from "@/i18n/lang";

/** Fixed, developer-authored descriptions of spec structure (Dutch or English). Never built from user text (except where quoted). */

export const THEME_LABEL: Record<GameSpec["arena"]["theme"], string> = {
  neon: "neon", lava: "lava",
  get ice() { return t("ijs", "ice"); },
  get forest() { return t("bos", "forest"); },
  get candy() { return t("snoep", "candy"); },
};
const HAZARD_NAME: Record<string, [string, string]> = {
  get sweeper(): [string, string] { return lang() === "en" ? ["sweeper", "sweepers"] : ["veger", "vegers"]; },
  get falling_block(): [string, string] { return lang() === "en" ? ["falling block", "falling blocks"] : ["vallend blok", "vallende blokken"]; },
  get roamer(): [string, string] { return lang() === "en" ? ["roamer", "roamers"] : ["zwerver", "zwervers"]; },
};
const PICKUP_NAME: Record<string, string> = {
  get coin() { return t("munten", "coins"); },
  get red_coin() { return t("rode munten", "red coins"); },
  get speed() { return t("snelheidsboosts", "speed boosts"); },
  get shield() { return t("schilden", "shields"); },
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const PATTERN: Record<string, string> = {
  get random() { return t("willekeurig", "random"); },
  get stripes() { return t("strepen", "stripes"); },
  get checker() { return t("dambord", "checker"); },
  get islands() { return t("eilanden", "islands"); },
  get outside_in() { return t("van buiten naar binnen", "outside in"); },
};

export function actionLabel(a: Action): string {
  switch (a.kind) {
    case "floor.reshuffle":
      return t("Vloer verschuift", "Floor reshuffles");
    case "floor.collapse":
      return t("Vloer stort in", "Floor collapses");
    case "floor.restore":
      return t("Vloer herstelt", "Floor restores");
    case "arena.shrink":
      return t("Arena krimpt", "Arena shrinks");
    case "hazard.spawn":
      return t(`Meer ${HAZARD_NAME[a.hazard]?.[1] ?? a.hazard}`, `More ${HAZARD_NAME[a.hazard]?.[1] ?? a.hazard}`);
    case "players.speed":
      return a.multiplier >= 1 ? t("Sneller", "Faster") : t("Langzamer", "Slower");
    case "modify":
      return modifyLabel(a);
    case "enemy.spawn":
      return t(`${a.count} ${a.tier === "normal" ? "" : a.tier === "strong" ? "sterke " : "elite"}${a.count === 1 ? "vijand verschijnt" : "vijanden verschijnen"}`,
        `${a.count} ${a.tier === "normal" ? "" : a.tier === "strong" ? "strong " : "elite "}${a.count === 1 ? "enemy appears" : "enemies appear"}`);
  }
}

const SUBJECT: Record<string, string> = {
  get sweeper() { return t("Veger", "Sweeper"); },
  get falling_block() { return t("Vallend blok", "Falling block"); },
  get roamer() { return t("Zwerver", "Roamer"); },
  get coin() { return t("Munt", "Coin"); },
  get speed() { return t("Snelheidsboost", "Speed boost"); },
  get shield() { return t("Schild", "Shield"); },
  get red_coin() { return t("Rode munt", "Red coin"); },
  get normal() { return t("Vijand", "Enemy"); },
  get strong() { return t("Sterke vijand", "Strong enemy"); },
  get elite() { return t("Elitevijand", "Elite enemy"); },
  get all() { return t("Alle", "All"); },
};

function modifyLabel(a: Extract<Action, { kind: "modify" }>): string {
  const who = (all: string) => (a.subject === "all" || !a.subject ? all : SUBJECT[a.subject] ?? all);
  const what: Record<typeof a.target, string> = {
    "hazard.speed": t(`Snelheid ${who("gevaar").toLowerCase()}`, `${who("Danger")} speed`),
    "player.moveSpeed": t("Snelheid speler", "Player speed"),
    "pickup.spawnEverySec": t(`Tijd tussen ${who("bonus").toLowerCase()}`, `Time between ${who("pickup").toLowerCase()}s`),
    "pickup.max": t(`Maximum ${who("bonus").toLowerCase()}`, `Maximum ${who("pickup").toLowerCase()}s`),
    "enemy.speed": t(`Snelheid ${who("vijand").toLowerCase()}`, `${who("Enemy")} speed`),
    "enemy.health": t(`Kracht ${who("vijand").toLowerCase()}`, `${who("Enemy")} strength`),
    "attack.damage": t("Schade per schot", "Damage per shot"),
    "attack.cooldownSec": t("Wachttijd tussen schoten", "Time between shots"),
    "attack.projectileSpeed": t("Snelheid van schoten", "Shot speed"),
  };
  const how = a.op === "add" ? `${a.value > 0 ? "+" : ""}${a.value}` : a.op === "multiply" ? `×${a.value}` : `= ${a.value}`;
  return `${what[a.target]} ${how}`;
}

const TIER_NAME: Record<EnemyDef["tier"], [string, string]> = {
  get normal(): [string, string] { return lang() === "en" ? ["enemy", "enemies"] : ["vijand", "vijanden"]; },
  get strong(): [string, string] { return lang() === "en" ? ["strong enemy", "strong enemies"] : ["sterke vijand", "sterke vijanden"]; },
  get elite(): [string, string] { return lang() === "en" ? ["elite enemy", "elite enemies"] : ["elitevijand", "elitevijanden"]; },
};

export function enemySentence(e: EnemyDef): string {
  const [one, many] = TIER_NAME[e.tier];
  const moves = e.behavior === "chase" ? (e.target === "human" ? t("jaagt op jou", "chases you") : t("jaagt op de dichtstbijzijnde speler", "chases the nearest player")) : t("zwerft rond", "roams around");
  return t(`${e.count} ${e.count === 1 ? one : many} bij de start (${moves}, snelheid ${e.speed}, ${plural(e.health, "treffer", "treffers")})`,
    `${e.count} ${e.count === 1 ? one : many} at the start (${moves}, speed ${e.speed}, ${plural(e.health, "hit", "hits")})`);
}

/** Per-tier stat changes, e.g. "Strong enemies: speed 1.4 → 1.1, hits 3 → 5". */
function enemyChanges(before: EnemyDef[], after: EnemyDef[], out: string[]): void {
  for (const b of before) {
    const a = after.find((x) => x.tier === b.tier);
    if (!a) {
      out.push(t(`Weggehaald: ${TIER_NAME[b.tier][1]}`, `Removed: ${TIER_NAME[b.tier][1]}`));
      continue;
    }
    const parts: string[] = [];
    const mv = (x: EnemyDef["behavior"]) => (x === "chase" ? t("jagen", "chase") : t("zwerven", "roam"));
    const tg = (x: EnemyDef["target"]) => (x === "human" ? t("jij", "you") : t("dichtstbijzijnde speler", "nearest player"));
    if (a.speed !== b.speed) parts.push(`${t("snelheid", "speed")} ${b.speed} → ${a.speed}`);
    if (a.health !== b.health) parts.push(`${t("treffers", "hits")} ${b.health} → ${a.health}`);
    if (a.count !== b.count) parts.push(`${t("bij de start", "at the start")} ${b.count} → ${a.count}`);
    if (a.behavior !== b.behavior) parts.push(`${mv(b.behavior)} → ${mv(a.behavior)}`);
    if (a.target !== b.target) parts.push(`${t("doelwit", "target")} ${tg(b.target)} → ${tg(a.target)}`);
    if (parts.length) out.push(`${TIER_NAME[b.tier][1][0]!.toUpperCase()}${TIER_NAME[b.tier][1].slice(1)}: ${parts.join(", ")}`);
  }
  for (const a of after) if (!before.some((x) => x.tier === a.tier)) out.push(`${t("Toegevoegd", "Added")}: ${enemySentence(a)}`);
}

export function attackSentence(a: AttackDef | null): string {
  if (!a) return t("geen", "none");
  return t(`schieten (schade ${a.damage}, elke ${a.cooldownSec} s, schotsnelheid ${a.projectileSpeed}, bereik ${a.rangeTiles})`,
    `shooting (damage ${a.damage}, every ${a.cooldownSec} s, shot speed ${a.projectileSpeed}, range ${a.rangeTiles})`);
}

/** Human-readable trigger, e.g. "every 10s", "when 2 players are left". */
export function triggerText(tr: Trigger): string {
  if ("every" in tr) return t(`elke ${tr.every} s`, `every ${tr.every} s`);
  if ("at" in tr) return t(`na ${tr.at} s`, `after ${tr.at} s`);
  if ("scoreReaches" in tr) return t(`als iemand ${plural(tr.scoreReaches, "punt", "punten")} heeft`, `when someone has ${plural(tr.scoreReaches, "point", "points")}`);
  if ("everyPoints" in tr) return t(`elke ${plural(tr.everyPoints, "punt", "punten")}`, `every ${plural(tr.everyPoints, "point", "points")}`);
  if ("playersLeft" in tr) return t(`als er nog ${plural(tr.playersLeft, "speler", "spelers")} over ${tr.playersLeft === 1 ? "is" : "zijn"}`, `when ${plural(tr.playersLeft, "player is", "players are")} left`);
  return t("telkens als iemand een leven verliest", "each time someone loses a life");
}

export function eventSentence(e: TimedEvent): string {
  const when = triggerText(e.trigger);
  let detail = "";
  const a = e.action;
  if (a.kind === "floor.reshuffle") detail = ` (${Math.round(a.safeFraction * 100)}% ${t("veilig", "safe")}, ${PATTERN[a.pattern] ?? a.pattern})`;
  if (a.kind === "floor.collapse") detail = ` (${Math.round(a.fraction * 100)}%, ${PATTERN[a.pattern] ?? a.pattern})`;
  if (a.kind === "floor.restore") detail = ` (${Math.round(a.fraction * 100)}%)`;
  if (a.kind === "arena.shrink") detail = ` (${a.tiles} ${t("tegels", "tiles")})`;
  if (a.kind === "hazard.spawn") detail = ` (+${a.count})`;
  if (a.kind === "players.speed") detail = ` (×${a.multiplier} ${t("gedurende", "for")} ${a.durationSec} s)`;
  return `${actionLabel(a)} ${when}${detail}, ${e.warningSec > 0 ? t(`${e.warningSec} s waarschuwing`, `${e.warningSec} s warning`) : t("geen waarschuwing", "no warning")}`;
}

export function hazardSentence(h: HazardDef): string {
  return `${h.count} ${(HAZARD_NAME[h.kind] ?? [h.kind, h.kind])[h.count === 1 ? 0 : 1]} (${t("snelheid", "speed")} ${h.speed})`;
}

export function pickupSentence(p: PickupDef): string {
  return `${PICKUP_NAME[p.kind] ?? p.kind} ${t("elke", "every")} ${p.spawnEverySec} s (max ${p.max})${p.moving ? t(", bewegend", ", moving") : ""}`;
}

/** True when the floor can have holes: a starting floor with gaps, or events that remove floor. */
export function canHaveHoles(spec: GameSpec): boolean {
  return (
    spec.arena.initialFloor !== "solid" ||
    spec.events.some((e) => e.action.kind === "floor.collapse" || e.action.kind === "floor.reshuffle" || e.action.kind === "arena.shrink")
  );
}

export function goalText(spec: GameSpec): string {
  const wc = spec.winCondition;
  if (wc.type === "last_alive") return canHaveHoles(spec) ? t("Blijf als laatste overeind. Val niet door de gaten.", "Be the last one standing. Don't fall through the holes.") : t("Blijf als laatste overeind.", "Be the last one standing.");
  if (wc.type === "survive") return t(`Blijf ${wc.seconds} seconden in leven. Iedereen die dan nog staat, wint.`, `Stay alive for ${wc.seconds} seconds. Everyone still standing then wins.`);
  if (wc.type === "reach_exit") {
    return spec.players.count === 1
      ? t(`Vind binnen ${wc.seconds} seconden de weg door het doolhof naar de groene uitgang.`, `Find your way through the maze to the green exit within ${wc.seconds} seconds.`)
      : t(`Vind de weg door het doolhof naar de groene uitgang. Wie er het eerst is, wint (binnen ${wc.seconds} seconden).`, `Find your way through the maze to the green exit. The first one there wins (within ${wc.seconds} seconds).`);
  }
  if (wc.source === "defeats") return t(`Versla de meeste vijanden in ${wc.seconds} seconden.`, `Defeat the most enemies in ${wc.seconds} seconds.`);
  return wc.source === "pickups"
    ? t(`Verzamel de meeste munten in ${wc.seconds} seconden.`, `Collect the most coins in ${wc.seconds} seconds.`)
    : t(`Blijf het langst in leven — elke seconde is een punt (ronde van ${wc.seconds} s).`, `Stay alive the longest — every second is a point (round of ${wc.seconds} s).`);
}

export function playersSentence(spec: GameSpec): string {
  const humans = spec.players.controllers.filter((c) => c === "human").length;
  const bots = spec.players.count - humans;
  const parts = [];
  if (humans) parts.push(humans === 1 ? t("1 speler", "1 player") : t(`${humans} spelers op één toetsenbord`, `${humans} players on one keyboard`));
  if (bots) parts.push(plural(bots, "bot", "bots"));
  return parts.join(" + ");
}

/** Human-readable list of what changed between two specs. */
export function describeChanges(before: GameSpec, after: GameSpec): string[] {
  const out: string[] = [];
  const scalar = (label: string, a: unknown, b: unknown, fmt: (v: never) => string = (v) => String(v)) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${label}: ${fmt(a as never)} → ${fmt(b as never)}`);
  };
  const ability = (a: string[]) => a.map((x) => (x === "jump" ? t("springen", "jump") : x === "dash" ? t("sprinten", "dash") : x)).join(", ") || t("geen", "none");
  const floor: Record<string, string> = { solid: t("dicht", "solid"), checker: t("dambord", "checker"), rings: t("ringen", "rings"), random: t("willekeurig", "random") };
  const move = (s: GameSpec) => (s.players.movement === "skate" ? t("schaatsen", "skating") : t("normaal", "normal"));
  const ice = (s: GameSpec) => (s.arena.weakIce ? `${s.arena.weakIce.tiles} ${t("tegels", "tiles")}` : t("geen", "none"));
  scalar(t("Titel", "Title"), before.meta.title, after.meta.title, (v: string) => `“${v}”`);
  scalar(t("Thema", "Theme"), THEME_LABEL[before.arena.theme], THEME_LABEL[after.arena.theme]);
  scalar("Arena", `${before.arena.width}×${before.arena.height}`, `${after.arena.width}×${after.arena.height}`);
  scalar(t("Vloer bij de start", "Floor at the start"), floor[before.arena.initialFloor] ?? before.arena.initialFloor, floor[after.arena.initialFloor] ?? after.arena.initialFloor);
  scalar(t("Spelers", "Players"), playersSentence(before), playersSentence(after));
  scalar(t("Levens", "Lives"), before.players.lives, after.players.lives);
  scalar(t("Snelheid", "Speed"), before.players.moveSpeed, after.players.moveSpeed);
  scalar(t("Bewegen", "Movement"), move(before), move(after));
  scalar(t("Zwak ijs", "Weak ice"), ice(before), ice(after));
  scalar(t("Vaardigheden", "Abilities"), ability(before.players.abilities), ability(after.players.abilities));
  scalar(t("Aanval", "Attack"), attackSentence(before.players.attack), attackSentence(after.players.attack));
  scalar(t("Doel", "Goal"), goalText(before), goalText(after));
  scalar(t("Rondeduur", "Round length"), `${before.round.maxDurationSec} s`, `${after.round.maxDurationSec} s`);
  const listDiff = ([added, removed]: [string, string], a: string[], b: string[]) => {
    for (const x of b.filter((s) => !a.includes(s))) out.push(`${added}: ${x}`);
    for (const x of a.filter((s) => !b.includes(s))) out.push(`${removed}: ${x}`);
  };
  listDiff([t("Nieuw moment", "New moment"), t("Moment weg", "Moment removed")], before.events.map(eventSentence), after.events.map(eventSentence));
  listDiff([t("Nieuw gevaar", "New danger"), t("Gevaar weg", "Danger removed")], before.hazards.map(hazardSentence), after.hazards.map(hazardSentence));
  // A pickup kind that is in both versions but changed reads as one change ("Munten: … → …, bewegend").
  for (const b of before.pickups) {
    const a = after.pickups.find((x) => x.kind === b.kind);
    const rest = (s: string) => s.replace(lang() === "en" ? /^\S+(?: coins| boosts)? /u : /^\S+(?: munten)? /u, "");
    if (a && pickupSentence(a) !== pickupSentence(b)) out.push(`${(PICKUP_NAME[b.kind] ?? b.kind).replace(/^./, (c) => c.toUpperCase())}: ${rest(pickupSentence(b))} → ${rest(pickupSentence(a))}`);
  }
  const kinds = (list: GameSpec["pickups"], other: GameSpec["pickups"]) => list.filter((p) => !other.some((x) => x.kind === p.kind)).map(pickupSentence);
  for (const x of kinds(after.pickups, before.pickups)) out.push(`${t("Nieuwe bonus", "New pickup")}: ${x}`);
  for (const x of kinds(before.pickups, after.pickups)) out.push(`${t("Bonus weg", "Pickup removed")}: ${x}`);
  enemyChanges(before.enemies, after.enemies, out);
  if (before.meta.description !== after.meta.description && out.length === 0) out.push(t("Beschrijving bijgewerkt", "Description updated"));
  return out;
}
