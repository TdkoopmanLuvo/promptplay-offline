import { planFacts } from "@/ai/luvo/game-plan";
import { t } from "@/i18n/lang";
import type { GameSpec } from "@/spec/schema";

/**
 * Intent alignment for new games (18 Dec 2026). A larger local model (Ministral 8B) writes a rich GameSpec but
 * sometimes misses the idea's core: "a cat that catches falling pizzas" came back as a survival game in which
 * the pizzas were falling blocks to dodge. What the person stated explicitly (goal, duration, theme, named
 * dangers, chasing, shooting, number of people, "every N seconds") is read deterministically by the same code as
 * the plan route (game-plan.ts planFacts) and wins over the model, exactly like mergePlan does there.
 *
 * Only explicit facts are applied and only towards the idea; nothing here loosens safety. The result is parsed,
 * classified and playtested in full afterwards. When the core changed, or the text has English game words in a
 * Dutch studio, the description is rewritten from the spec so it never contradicts the game.
 */
export interface Alignment {
  spec: GameSpec;
  /** Short machine labels of what changed, for logs and tests. */
  fixes: string[];
  /** True when the title/description were rewritten (the envelope summary must follow). */
  rewroteText: boolean;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));
const winSeconds = (w: GameSpec["winCondition"]) => ("seconds" in w ? w.seconds : null);
const ENGLISH = /\b(?:survive|surviving|collect|coins?|dodge|players?|enemies|score|points|catch|jump|lives|win|wins|grab|avoid|stars?|seconds)\b/iu;
/** The idea itself is Dutch (only then are English game words in the text a slip). */
const DUTCH_IDEA = /\b(?:een|het|de|en|van|met|die|wie|waar|je|ik|mijn|elke|vang\w*|verzamel\w*|ontwijk\w*|spel\w*)\b/iu;
const MOST_DEFEATS = /\b(?:wie (?:de )?meeste\b.*\bverslaat|meeste (?:\S+ )?verslaan|most (?:\S+ )?(?:defeats|zapped)|zap the most)\b/iu;
const EASY = /\b(?:makkelijk\w*|eenvoudig\w*|simpel\w*|easy|broertje|zusje|kleuter\w*|peuter\w*|little (?:brother|sister)|young kids?|jonge kinderen)\b/iu;
const FASTER_EVERY = /\b(?:elke|iedere|every)\s+(\d{1,3})\s*(?:seconden|sec|seconds?)\b(?:\s+\S+){0,3}?\s+(?:sneller|faster)\b|\b(?:sneller|faster)\b(?:\s+\S+){0,3}?\s+(?:elke|iedere|every)\s+(\d{1,3})\s*(?:seconden|sec|seconds?)\b/iu;
const FLOOR_EVERY = /\b(?:vloer|floor)\b(?:\s+\S+){0,5}?\s+(?:elke|iedere|every)\s+(\d{1,3})\s*(?:seconden|sec|seconds?)\b|\b(?:elke|iedere|every)\s+(\d{1,3})\s*(?:seconden|sec|seconds?)\b(?:\s+\S+){0,3}?\s+(?:de |het |the )?(?:vloer|floor)\b/iu;

export function alignToIdea(input: GameSpec, idea: string, summary = ""): Alignment {
  const f = planFacts(idea);
  const s: GameSpec = structuredClone(input);
  const fixes: string[] = [];
  const text = idea.normalize("NFKC");
  const humans = s.players.controllers.filter((c) => c === "human").length;
  const anySeconds = () => clamp(f.seconds ?? winSeconds(s.winCondition) ?? 60, 30, 300);
  const addJump = () => { if (!s.players.abilities.includes("jump")) s.players.abilities = [...s.players.abilities, "jump"]; };

  // People on one keyboard: an explicit number of players is the number of humans.
  if (f.humans !== null && f.humans >= 1 && f.humans <= 4 && f.humans !== humans) {
    const bots = Math.max(0, Math.min(4 - f.humans, s.players.count - f.humans));
    s.players.count = f.humans + bots;
    s.players.controllers = [...Array.from({ length: f.humans }, () => "human" as const), ...Array.from({ length: bots }, () => "bot" as const)];
    fixes.push("humans");
  }

  // Goal.
  const goalBefore = s.winCondition.type;
  if (f.goal === "collect" && !(s.winCondition.type === "most_points" && s.winCondition.source === "pickups")) {
    s.winCondition = { type: "most_points", seconds: anySeconds(), source: "pickups" };
    fixes.push("goal:collect");
  } else if (f.goal === "escape" && s.winCondition.type !== "reach_exit") {
    s.winCondition = { type: "reach_exit", seconds: anySeconds() };
    fixes.push("goal:escape");
  } else if (f.goal === "last_standing" && s.winCondition.type !== "last_alive" && s.players.count >= 2) {
    s.winCondition = { type: "last_alive" };
    fixes.push("goal:last_standing");
  }
  // A maze builds its own floor: floor and arena events (and weak ice) can never be combined with it.
  if (s.winCondition.type === "reach_exit") {
    const before = s.events.length;
    s.events = s.events.filter((e) => !e.action.kind.startsWith("floor.") && e.action.kind !== "arena.shrink");
    const hadIce = Boolean(s.arena.weakIce);
    if (hadIce) delete s.arena.weakIce;
    if (s.events.length !== before || hadIce) fixes.push("maze:no-floor-events");
    // The settings of the plan route's mazes (game-plan.ts), which pass the playtest: a maze big enough that finding
    // the exit takes a while, a calm walking speed and a solid start floor (the maze cuts its own paths).
    // Small models also pick small arenas: bots then find the exit within 5 s. The largest arena keeps the maze a search.
    if (s.arena.width < 24 || s.arena.height < 24) { s.arena.width = 24; s.arena.height = 24; fixes.push("maze:size"); }
    if (s.players.moveSpeed > 3.5) { s.players.moveSpeed = 3.5; fixes.push("maze:speed"); }
    if (s.arena.initialFloor !== "solid") { s.arena.initialFloor = "solid"; fixes.push("maze:floor"); }
  }
  // Mechanics the model left out are not added here: the pipeline reports them as missing (scope.ts).
  if (s.players.attack !== null && s.enemies.length > 0) {
    if (MOST_DEFEATS.test(text) && !(s.winCondition.type === "most_points" && s.winCondition.source === "defeats")) {
      s.winCondition = { type: "most_points", seconds: anySeconds(), source: "defeats" };
      fixes.push("goal:defeats");
    }
  }

  // Duration the person named.
  const timerBefore = winSeconds(s.winCondition);
  const w = s.winCondition;
  if (f.seconds !== null && "seconds" in w && w.seconds !== f.seconds) {
    const min = w.type === "survive" ? 15 : 30;
    const v = clamp(f.seconds, min, 300);
    if (v !== w.seconds) { (w as { seconds: number }).seconds = v; fixes.push("seconds"); }
  }

  // Coins for a points game; red coins and boosts when named.
  const hasPickup = (k: string) => s.pickups.some((p) => p.kind === k);
  if (s.winCondition.type === "most_points" && s.winCondition.source === "pickups" && !hasPickup("coin")) {
    s.pickups = [...s.pickups.slice(0, 3), { kind: "coin", spawnEverySec: 2, max: 5 }];
    fixes.push("coin");
  }

  // Theme.
  if (f.theme && s.arena.theme !== f.theme) { s.arena.theme = f.theme; fixes.push("theme"); }

  // Creatures that should chase do chase (at a fair speed).
  if (f.enemies === "chase" && s.enemies.length > 0 && !s.enemies.some((e) => e.behavior === "chase")) {
    s.enemies = s.enemies.map((e) => ({ ...e, behavior: "chase" as const, target: "human" as const, speed: Math.min(e.speed, s.players.moveSpeed * 0.5) }));
    fixes.push("chase");
  }

  // "Every N seconds faster" and "the floor changes every N seconds".
  const faster = FASTER_EVERY.exec(text);
  const fasterEvery = faster ? Number(faster[1] ?? faster[2]) : null;
  if (fasterEvery !== null && fasterEvery >= 3 && fasterEvery <= 120) {
    const target = s.enemies.length > 0 ? "enemy.speed" : s.hazards.length > 0 ? "hazard.speed" : null;
    const has = s.events.some((e) => "every" in e.trigger && e.trigger.every === fasterEvery && e.action.kind === "modify" && e.action.target === target);
    if (target && !has) {
      s.events = s.events.filter((e) => !(e.action.kind === "modify" && e.action.target === target)).slice(0, 7);
      s.events.push({ trigger: { every: fasterEvery }, warningSec: 1, action: { kind: "modify", target, subject: "all", op: "multiply", value: 1.15 } });
      fixes.push("faster_every");
    }
  }
  const floor = FLOOR_EVERY.exec(text);
  const floorEvery = floor ? Number(floor[1] ?? floor[2]) : null;
  if (floorEvery !== null && floorEvery >= 8 && floorEvery <= 120 && s.winCondition.type !== "reach_exit") {
    const i = s.events.findIndex((e) => e.action.kind === "floor.reshuffle" || e.action.kind === "floor.collapse");
    if (i >= 0) {
      const e = s.events[i]!;
      if (!("every" in e.trigger) || e.trigger.every !== floorEvery) { s.events[i] = { ...e, trigger: { every: floorEvery }, warningSec: Math.min(e.warningSec, 3, floorEvery - 1) }; fixes.push("floor_every"); }
    } else if (s.events.length < 8) {
      s.events.push({ trigger: { every: floorEvery }, warningSec: 3, action: { kind: "floor.reshuffle", pattern: "islands", safeFraction: 0.6 } });
      addJump();
      fixes.push("floor_every");
    }
  }

  // Young players: three lives and nothing that hunts them.
  if (EASY.test(text)) {
    if (s.players.lives !== 3) { s.players.lives = 3; fixes.push("lives"); }
    if (s.enemies.some((e) => e.behavior === "chase") && f.enemies !== "chase") {
      s.enemies = s.enemies.map((e) => ({ ...e, behavior: "roam" as const, target: "nearest_player" as const }));
      fixes.push("calm");
    }
  }

  // Round length must hold the win timer.
  const ws = winSeconds(s.winCondition);
  if (ws !== null && ws !== timerBefore && s.round.maxDurationSec < ws) s.round.maxDurationSec = ws;
  if (s.winCondition.type === "last_alive" && f.seconds !== null) s.round.maxDurationSec = clamp(f.seconds, 30, 300);

  const goalChanged = s.winCondition.type !== goalBefore || fixes.some((x) => x.startsWith("goal:"));
  const dutchStudio = t("nl", "en") === "nl";
  const english = dutchStudio && DUTCH_IDEA.test(text) && ENGLISH.test(`${s.meta.title} ${s.meta.description} ${summary}`);
  let rewroteText = false;
  const wrongGoal = describesOtherGoal(`${s.meta.description} ${summary}`, s.winCondition);
  if (goalChanged || english || wrongGoal) {
    s.meta.description = describe(s);
    if (dutchStudio && ENGLISH.test(s.meta.title)) s.meta.title = s.meta.title.replace(ENGLISH, "").replace(/\s+/gu, " ").trim() || "Arena";
    rewroteText = true;
    fixes.push("text");
  }
  return { spec: s, fixes, rewroteText };
}

/**
 * The model's own text names a way to win that the game does not have ("last player standing" on a coin race:
 * PromptPlay Offline, 19 Dec 2026). Such a description is replaced by one that is true, in any studio language.
 */
export function describesOtherGoal(text: string, w: GameSpec["winCondition"]): boolean {
  const t = text.toLowerCase();
  const last = /\blast (?:player|one|person)s? (?:standing|left)\b|\blaatste (?:over|die overblijft)\b|\bals laatste\b/u.test(t);
  const exit = /\b(?:exit|escape|uitgang|ontsnap\w*)\b/u.test(t);
  const points = /\bmost (?:points|coins)\b|\bmeeste (?:punten|munten)\b|\bzoveel mogelijk (?:punten|munten)\b/u.test(t);
  if (last && w.type !== "last_alive") return true;
  if (exit && w.type !== "reach_exit") return true;
  if (points && w.type !== "most_points") return true;
  return false;
}

/** A short, always-true description of how to win and what to watch out for. */
export function describe(s: GameSpec): string {
  const w = s.winCondition;
  const parts: string[] = [];
  if (w.type === "reach_exit") parts.push(t(`Zoek de groene uitgang van het doolhof. Je hebt ${w.seconds} seconden.`, `Find the green exit of the maze. You have ${w.seconds} seconds.`));
  else if (w.type === "most_points") parts.push(w.source === "defeats" ? t(`Zap de meeste wezens in ${w.seconds} seconden.`, `Zap the most creatures in ${w.seconds} seconds.`) : w.source === "pickups" ? t(`Pak zoveel mogelijk munten in ${w.seconds} seconden.`, `Grab as many coins as you can in ${w.seconds} seconds.`) : t(`Blijf zo lang mogelijk staan: elke seconde telt.`, `Stay up as long as you can: every second counts.`));
  else if (w.type === "last_alive") parts.push(t("Blijf op de vloer: wie als laatste over is, wint.", "Stay on the floor: the last player left wins."));
  else parts.push(t(`Blijf ${w.seconds} seconden veilig.`, `Stay safe for ${w.seconds} seconds.`));
  const h = s.hazards[0]?.kind;
  if (h) parts.push({ falling_block: t("Pas op voor vallende blokken.", "Watch out for falling blocks."), sweeper: t("Spring over de draaiende balk.", "Jump over the spinning beam."), roamer: t("Ontwijk de stuiterende obstakels.", "Dodge the bouncing obstacles.") }[h]);
  if (s.enemies.length) parts.push(s.players.attack ? t("Zap de wezens weg.", "Zap the creatures.") : s.enemies.some((e) => e.behavior === "chase") ? t("Wezens jagen op je.", "Creatures chase you.") : t("Wezens zwerven rond.", "Creatures wander around."));
  if (s.pickups.some((p) => p.kind === "red_coin")) parts.push(t("Rode munten zijn 5 punten waard.", "Red coins are worth 5."));
  // Never a sentence starting with "De", "In", … after a full stop: the link scanner reads "je. De" as a domain.
  return parts.join(" ").slice(0, 200);
}
