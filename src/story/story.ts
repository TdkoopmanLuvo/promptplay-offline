import { z } from "zod";
import { scanText } from "@/safety/text/scanners";

/**
 * Wekelijkse verhalen (11 Dec 2026): a child makes a hero once, and every week a new episode of that hero's own
 * series appears. Episodes are built from fixed, hand-written story parts (no AI call, no free text from the child
 * except the hero's name), so every possible episode is known and checked in advance: safe for every age, free to
 * run and identical on every device. The choice at the end of an episode (A or B) shapes the next one.
 * The same "recipe" idea as games: a small validated spec, a deterministic builder. An AI writer can later fill
 * the same Episode shape, behind the same checks.
 */

export const HERO_KINDS = ["kat", "robot", "draak", "ridder", "astronaut", "eenhoorn"] as const;
export const POWERS = ["vliegen", "onzichtbaar", "supersnel", "met dieren praten", "licht maken", "heel sterk"] as const;
export const SIDEKICKS = ["een pratende uil", "een klein robotje", "een vrolijke hond", "een slimme vos", "een vuurvliegje"] as const;
export const WORLDS = ["ruimte", "jungle", "onderwater", "wolkenstad", "ijsland", "snoepbos"] as const;

export const NAME_MAX = 20;
const NAME_PATTERN = /^[\p{L}][\p{L} '-]*$/u;

/** Names are short words only: no digits, links, contact details or hidden characters. */
export function heroNameProblem(raw: string): string | null {
  const name = raw.normalize("NFKC").trim();
  if (!name) return "Geef je held een naam.";
  if (name.length > NAME_MAX) return `Een naam heeft hoogstens ${NAME_MAX} letters.`;
  if (!NAME_PATTERN.test(name)) return "Gebruik alleen letters, spaties, een streepje of een apostrof.";
  if (scanText("hero.name", name).length > 0) return "Kies een gewone naam, zonder link of contactgegevens.";
  return null;
}

export const HeroSchema = z.object({
  name: z.string().max(NAME_MAX).refine((n) => heroNameProblem(n) === null),
  kind: z.enum(HERO_KINDS),
  power: z.enum(POWERS),
  sidekick: z.enum(SIDEKICKS),
  world: z.enum(WORLDS),
});
export type Hero = z.infer<typeof HeroSchema>;

export const SeriesSchema = z.object({
  version: z.literal(1),
  hero: HeroSchema,
  /** Day the series started (ms since epoch), for the weekly rhythm. */
  startedAt: z.number().int().nonnegative(),
  /** choices[i] = the choice made at the end of episode i+1. */
  choices: z.array(z.enum(["a", "b"])).max(520),
});
export type Series = z.infer<typeof SeriesSchema>;

export interface Page { text: string; scene: Scene }
export interface Scene { world: Hero["world"]; mood: "rustig" | "spannend" | "feest"; showSidekick: boolean }
export interface Episode {
  number: number;
  title: string;
  pages: Page[];
  choice: { question: string; a: string; b: string };
  /** An idea to make a song of this episode in "Muziek maken". */
  songIdea: string;
}

const WORLD_TEXT: Record<Hero["world"], { place: string; things: string[]; friend: string; music: string }> = {
  ruimte: { place: "tussen de sterren", things: ["een glinsterende komeet", "een maan van kaas", "een verdwaalde satelliet", "een ring van ijs"], friend: "een klein groen marsmannetje", music: "zwevende synths met twinkelende sterren" },
  jungle: { place: "diep in de jungle", things: ["een reusachtige bloem", "een slingerende liaan", "een verborgen waterval", "een boom vol papegaaien"], friend: "een nieuwsgierige aap", music: "trommels en vrolijke vogelgeluiden" },
  onderwater: { place: "onder de golven", things: ["een schelp die zingt", "een koraalkasteel", "een gezonken schatkist", "een school zilveren vissen"], friend: "een verlegen zeepaardje", music: "rustige golven met zachte bellen" },
  wolkenstad: { place: "in de stad op de wolken", things: ["een regenboogbrug", "een luchtballon", "een toren van watten", "een windmolen die zingt"], friend: "een klein wolkje dat kan praten", music: "luchtige piano en fluitjes" },
  ijsland: { place: "in het land van ijs", things: ["een glijbaan van ijs", "een ijspaleis", "een sneeuwpop die knipoogt", "een poollicht in alle kleuren"], friend: "een kleine pinguïn", music: "heldere klokjes en een knisperend ritme" },
  snoepbos: { place: "in het snoepbos", things: ["een rivier van limonade", "een huis van koek", "een lolly zo groot als een boom", "een berg van spekjes"], friend: "een giechelend gombeertje", music: "springerige pop met fluitjes" },
};

const PROBLEMS = [
  { title: "Het verdwenen licht", start: "Op een ochtend was het licht {place} verdwenen. Alles was grijs en stil.", fix: "Samen vonden ze het licht terug: het had zich verstopt bij {thing}." },
  { title: "De verdwaalde vriend", start: "{friend} was de weg kwijt en kon niet meer naar huis.", fix: "Stap voor stap brachten ze {friend} veilig thuis, langs {thing}." },
  { title: "Het grote feest", start: "Morgen was het grote feest {place}, maar de versiering was weggewaaid.", fix: "Met een slim plan hingen ze alles weer op, zelfs bij {thing}." },
  { title: "Het geheime pad", start: "Achter {thing} ontdekte {name} een pad dat op geen enkele kaart stond.", fix: "Het pad leidde naar een plek vol kleuren, waar iedereen welkom was." },
  { title: "De wedstrijd", start: "Iedereen {place} deed mee aan de grote wedstrijd rond {thing}.", fix: "{name} won niet als eerste, maar hielp iedereen over de finish. Dat vond iedereen het mooist." },
  { title: "Het rare geluid", start: "'s Nachts klonk er een raar geluid bij {thing}. Wat zou het zijn?", fix: "Het bleek {friend} te zijn, die oefende voor een liedje. Ze zongen samen mee." },
  { title: "De kapotte brug", start: "De brug naar {thing} was kapot, en aan de overkant wachtte iemand op hulp.", fix: "Met elkaar bouwden ze een nieuwe brug, nog mooier dan de oude." },
  { title: "Het cadeau", start: "{name} wilde {friend} verrassen met een cadeau, maar wat geef je iemand die alles heeft?", fix: "Het mooiste cadeau bleek een dag samen spelen bij {thing}." },
] as const;

const POWER_MOMENT: Record<Hero["power"], string> = {
  vliegen: "{name} vloog hoog boven alles uit en zag van bovenaf precies waar ze heen moesten.",
  onzichtbaar: "{name} werd even onzichtbaar en sloop zachtjes dichterbij om te kijken wat er aan de hand was.",
  supersnel: "In een flits rende {name} heen en weer, sneller dan de wind.",
  "met dieren praten": "{name} vroeg de dieren om hulp, en die wisten precies wat er moest gebeuren.",
  "licht maken": "{name} liet een warm licht schijnen, zodat iedereen de weg weer kon zien.",
  "heel sterk": "{name} tilde met gemak op wat in de weg lag, alsof het een veertje was.",
};

const POWER_PHRASE: Record<Hero["power"], string> = {
  vliegen: "kan vliegen",
  onzichtbaar: "zich onzichtbaar kan maken",
  supersnel: "supersnel is",
  "met dieren praten": "met dieren kan praten",
  "licht maken": "licht kan maken",
  "heel sterk": "heel sterk is",
};

const CHOICES = [
  { question: "Waar gaat {name} volgende week heen?", a: "Op zoek naar {thing}", b: "Op bezoek bij {friend}" },
  { question: "Wat doet {name} met het geheime briefje?", a: "Meteen openmaken", b: "Eerst aan {sidekick} laten zien" },
  { question: "Welke kant kiest {name}?", a: "Het pad met de lichtjes", b: "Het pad met de muziek" },
  { question: "Wie mag er volgende keer mee?", a: "{friend}", b: "Een nieuwe vriend die ze nog niet kennen" },
] as const;

/** Small deterministic hash (FNV-1a), so the same series gives the same episode on every device. */
function hash(...parts: (string | number)[]): number {
  let h = 2166136261;
  for (const ch of parts.join("|")) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
const pick = <T,>(xs: readonly T[], n: number): T => xs[n % xs.length]!;

function fill(text: string, v: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/gu, (_, k: string) => v[k] ?? "");
}
const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase("nl") + s.slice(1);

/** Episode `number` (1-based). `choices` are the choices made before it; only the earlier ones matter. */
export function buildEpisode(hero: Hero, number: number, choices: readonly ("a" | "b")[]): Episode {
  const n = Math.max(1, Math.floor(number));
  const name = hero.name.normalize("NFKC").trim();
  const w = WORLD_TEXT[hero.world];
  const seed = hash(name.toLocaleLowerCase("nl"), hero.kind, hero.power, hero.sidekick, hero.world);
  const prev = n > 1 ? choices[n - 2] : undefined;
  const problem = pick(PROBLEMS, seed + n * 3);
  const thing = pick(w.things, seed + n + (prev === "a" ? 1 : 0));
  const v = { name, place: w.place, thing, friend: w.friend, sidekick: hero.sidekick, kind: hero.kind, power: hero.power };
  const previously =
    n === 1
      ? `Dit is ${name}, een ${hero.kind} die ${POWER_PHRASE[hero.power]}. ${capitalize(name)} woont ${w.place}, samen met ${hero.sidekick}.`
      : prev === "a"
        ? `Vorige week koos ${name} de eerste weg. Vandaag gaat het avontuur daar verder, ${w.place}.`
        : `Vorige week koos ${name} de tweede weg. Vandaag gaat het avontuur daar verder, ${w.place}.`;
  const pages: Page[] = [
    { text: previously, scene: { world: hero.world, mood: "rustig", showSidekick: true } },
    { text: capitalize(fill(problem.start, v)), scene: { world: hero.world, mood: "spannend", showSidekick: false } },
    { text: `"Geen zorgen," zei ${hero.sidekick}. "Samen bedenken we wel iets."`, scene: { world: hero.world, mood: "spannend", showSidekick: true } },
    { text: fill(POWER_MOMENT[hero.power], v), scene: { world: hero.world, mood: "spannend", showSidekick: false } },
    { text: capitalize(fill(problem.fix, v)), scene: { world: hero.world, mood: "feest", showSidekick: true } },
    { text: `Die avond lag ${name} lekker in bed en dacht: wat een dag! Maar er wachtte alweer een nieuw avontuur...`, scene: { world: hero.world, mood: "rustig", showSidekick: true } },
  ];
  const c = pick(CHOICES, seed + n);
  return {
    number: n,
    title: `Aflevering ${n}: ${fill(problem.title, v)}`,
    pages,
    choice: { question: fill(c.question, v), a: capitalize(fill(c.a, v)), b: capitalize(fill(c.b, v)) },
    songIdea: `Een vrolijk liedje over ${name} ${w.place}, met ${w.music}`,
  };
}

const WEEK_MS = 7 * 86_400_000;

/** Episodes that are out: one at the start, then one more every week. Never more than one past the choices made. */
export function episodesAvailable(series: Series, now: number): number {
  const weeks = Math.max(0, Math.floor((now - series.startedAt) / WEEK_MS));
  return Math.min(weeks + 1, series.choices.length + 1);
}

/** When the next episode comes out (ms since epoch). */
export function nextEpisodeAt(series: Series): number {
  // Episode k (1-based) comes out at startedAt + (k - 1) weeks; the next one is k = choices + 2.
  return series.startedAt + (series.choices.length + 1) * WEEK_MS;
}

export function newSeries(hero: Hero, now: number): Series {
  return { version: 1, hero: HeroSchema.parse(hero), startedAt: now, choices: [] };
}

/** Browser storage holds untrusted data: parse, never trust. */
export function parseSeries(raw: string | null): Series | null {
  if (!raw) return null;
  try {
    const r = SeriesSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
