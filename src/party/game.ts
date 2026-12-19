export type Mode = "mix" | "talk";
export type Theme = "classic" | "christmas";
export type Rule = "fast" | "double" | "reverse";
export const RULES: readonly Rule[] = ["fast", "double", "reverse"];
export const RULE_LABELS: Record<Rule, string> = {fast:"20 seconden per beurt",double:"Dubbele punten",reverse:"Omgekeerde beurtvolgorde"};
export type Challenge = {seed:number; mode:Mode; rules:Rule[]; generation:number; theme?:Theme};
export type Card = { id: string; kind: "Actie" | "Raadspel" | "Gesprek"; text: string; seconds: number };
export type PartyGame = {
  version: 1;
  theme?: Theme;
  seed?: number;
  rules?: Rule[];
  generation?: number;
  names: string[];
  mode: Mode;
  toast: boolean;
  cards: string[];
  round: number;
  points: number[];
  startedAt: number;
};
export const ROUND_COUNT = 10;
export const CARDS: readonly Card[] = [
  { id: "act1", kind: "Actie", seconds: 30, text: "Beeld zonder woorden een dier uit. De groep mag raden." },
  { id: "act2", kind: "Actie", seconds: 30, text: "Teken met je vinger een voorwerp in de lucht. De groep raadt wat het is." },
  { id: "act3", kind: "Actie", seconds: 30, text: "Vertel een verhaal met precies vijf woorden. De groep kiest het grappigste einde." },
  { id: "act4", kind: "Actie", seconds: 30, text: "Doe een bekende sport na zonder geluid. De groep mag raden." },
  { id: "act5", kind: "Actie", seconds: 30, text: "Maak samen met je buur een standbeeld. De groep geeft het een titel." },
  { id: "act6", kind: "Actie", seconds: 30, text: "Verkoop een gewone lepel alsof het een bijzondere uitvinding is." },
  { id: "act7", kind: "Actie", seconds: 30, text: "Neurie een zelfbedachte melodie. De groep geeft hem een naam." },
  { id: "act8", kind: "Actie", seconds: 30, text: "Beeld het weer van morgen uit. De groep raadt je voorspelling." },
  { id: "guess1", kind: "Raadspel", seconds: 30, text: "Noem drie dingen die iedereen hier met elkaar gemeen heeft." },
  { id: "guess2", kind: "Raadspel", seconds: 30, text: "Denk aan een voorwerp in deze ruimte. De groep stelt maximaal vijf ja of nee vragen." },
  { id: "guess3", kind: "Raadspel", seconds: 30, text: "Beschrijf een film zonder de titel of namen te noemen. De groep raadt hem." },
  { id: "guess4", kind: "Raadspel", seconds: 30, text: "Noem een plek met drie hints. De groep raadt welke plek je bedoelt." },
  { id: "guess5", kind: "Raadspel", seconds: 30, text: "Beschrijf een beroep zonder de naam te gebruiken. De groep raadt het." },
  { id: "guess6", kind: "Raadspel", seconds: 30, text: "Kies een kleur in gedachten. Geef drie hints zodat de groep hem raadt." },
  { id: "guess7", kind: "Raadspel", seconds: 30, text: "Vertel twee dingen die je leuk vindt en één verzonnen ding. De groep kiest wat verzonnen is." },
  { id: "guess8", kind: "Raadspel", seconds: 30, text: "Bedenk een bijnaam voor dit team. De groep probeert hem te raden met drie hints." },
  { id: "talk1", kind: "Gesprek", seconds: 45, text: "Wat was een klein moment van deze week dat je graag nog eens meemaakt?" },
  { id: "talk2", kind: "Gesprek", seconds: 45, text: "Welke vaardigheid zou je morgen willen leren, en waarom?" },
  { id: "talk3", kind: "Gesprek", seconds: 45, text: "Wat is de grappigste groepsnaam die je kunt bedenken?" },
  { id: "talk4", kind: "Gesprek", seconds: 45, text: "Als deze groep samen op reis gaat, waarheen gaan jullie?" },
  { id: "talk5", kind: "Gesprek", seconds: 45, text: "Welk lied past volgens jou bij deze avond?" },
  { id: "talk6", kind: "Gesprek", seconds: 45, text: "Wat is een tip die je van iemand hier hebt geleerd?" },
  { id: "talk7", kind: "Gesprek", seconds: 45, text: "Welke activiteit zou deze groep samen nog eens moeten doen?" },
  { id: "talk8", kind: "Gesprek", seconds: 45, text: "Wat is een onverwacht talent dat je zou willen hebben?" },
  { id: "talk9", kind: "Gesprek", seconds: 45, text: "Wat is een fijne herinnering aan een spelavond?" },
  { id: "talk10", kind: "Gesprek", seconds: 45, text: "Als jullie een nieuwe traditie beginnen, wat wordt het?" },
  { id: "talk11", kind: "Gesprek", seconds: 45, text: "Welk voorwerp zou je meenemen naar een onbewoond eiland?" },
  { id: "talk12", kind: "Gesprek", seconds: 45, text: "Welk eten zou je voor iedereen hier willen koken?" },
];
export const CHRISTMAS_CARDS: readonly Card[] = [
  {id:"xact1",kind:"Actie",seconds:30,text:"Beeld zonder woorden een rendier uit. De groep raadt wat je bent."},
  {id:"xact2",kind:"Actie",seconds:30,text:"Doe alsof je een veel te groot cadeau uitpakt. Wat zit erin?"},
  {id:"xact3",kind:"Actie",seconds:30,text:"Verkoop een denkbeeldige kerstversiering aan de groep."},
  {id:"xact4",kind:"Actie",seconds:30,text:"Speel zonder woorden een scène bij een kerstboom. De groep raadt wat er gebeurt."},
  {id:"xact5",kind:"Actie",seconds:30,text:"Bedenk samen met je buur een nieuwe kerstgroet en zeg hem tegelijk."},
  {id:"xact6",kind:"Actie",seconds:30,text:"Maak met je handen een kerstfiguur. De groep geeft hem een naam."},
  {id:"xact7",kind:"Actie",seconds:30,text:"Neurie een zelfbedacht winterdeuntje. De groep bedenkt de titel."},
  {id:"xact8",kind:"Actie",seconds:30,text:"Doe alsof je een feestelijk diner presenteert op televisie."},
  {id:"xguess1",kind:"Raadspel",seconds:30,text:"Omschrijf een kerstvoorwerp zonder de naam te noemen. De groep raadt het."},
  {id:"xguess2",kind:"Raadspel",seconds:30,text:"Kies een winterplek in gedachten. Geef drie hints."},
  {id:"xguess3",kind:"Raadspel",seconds:30,text:"Vertel drie dingen die op jouw ideale kersttafel liggen. Eén is verzonnen."},
  {id:"xguess4",kind:"Raadspel",seconds:30,text:"Beeld een winterse activiteit uit. De groep mag raden."},
  {id:"xguess5",kind:"Raadspel",seconds:30,text:"Beschrijf een kerstfilm zonder personages of de titel te noemen."},
  {id:"xguess6",kind:"Raadspel",seconds:30,text:"Bedenk een naam voor een nieuw kerstgerecht. Geef drie hints."},
  {id:"xguess7",kind:"Raadspel",seconds:30,text:"Noem vijf dingen die je bij een kerstboom kunt vinden, zonder een kleur te zeggen."},
  {id:"xguess8",kind:"Raadspel",seconds:30,text:"Kies een geluid uit een winteravond. Beeld het uit, de groep raadt."},
  {id:"xtalk1",kind:"Gesprek",seconds:45,text:"Welke kleine traditie zou je met deze groep willen beginnen?"},
  {id:"xtalk2",kind:"Gesprek",seconds:45,text:"Wat is je favoriete herinnering aan een winteravond?"},
  {id:"xtalk3",kind:"Gesprek",seconds:45,text:"Als jullie samen een feestmenu maken, wat zet jij erop?"},
  {id:"xtalk4",kind:"Gesprek",seconds:45,text:"Welke plek zou je deze kerst met de groep willen bezoeken?"},
  {id:"xtalk5",kind:"Gesprek",seconds:45,text:"Welk lied zorgt meteen voor een feestelijk gevoel?"},
  {id:"xtalk6",kind:"Gesprek",seconds:45,text:"Welk klein gebaar van iemand anders maakte een feestdag mooier?"},
  {id:"xtalk7",kind:"Gesprek",seconds:45,text:"Als je een nieuw winterspel verzint, wat is de eerste regel?"},
  {id:"xtalk8",kind:"Gesprek",seconds:45,text:"Wat zou je graag samen maken of bakken tijdens de feestdagen?"},
  {id:"xtalk9",kind:"Gesprek",seconds:45,text:"Wat is het grappigste cadeau dat je voor een fictief personage bedenkt?"},
  {id:"xtalk10",kind:"Gesprek",seconds:45,text:"Welke activiteit brengt deze groep het snelst samen?"},
  {id:"xtalk11",kind:"Gesprek",seconds:45,text:"Hoe ziet jullie perfecte rustige ochtend na een feestavond eruit?"},
  {id:"xtalk12",kind:"Gesprek",seconds:45,text:"Waar ben je deze winter dankbaar voor?"},
];
const allCards = [...CARDS, ...CHRISTMAS_CARDS];
const byId = new Map(allCards.map(card => [card.id, card]));
function cardPool(mode:Mode,theme:Theme): string[] {
  return (theme === "christmas" ? CHRISTMAS_CARDS : CARDS).filter(card => mode === "mix" || card.kind === "Gesprek").map(card => card.id);
}
export function namesFromInput(raw: string): string[] {
  const names = raw.split(/[\n,]/u).map(name => name.trim()).filter(Boolean);
  if (names.length < 2 || names.length > 8) throw new Error("Vul twee tot acht namen in.");
  if (names.some(name => name.length > 20 || /[<>\r]/u.test(name))) throw new Error("Gebruik namen van maximaal twintig tekens.");
  if (new Set(names.map(name => name.toLocaleLowerCase("nl"))).size !== names.length) throw new Error("Gebruik verschillende namen.");
  return names;
}
function random(seed: number) {
  let state = seed >>> 0;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
}
export function newGame(names: string[], mode: Mode, seed: number, now = Date.now(), toast = false, rules: Rule[] = [], generation = 0, theme: Theme = "classic"): PartyGame {
  namesFromInput(names.join("\n"));
  if (mode !== "mix" && mode !== "talk" || !["classic","christmas"].includes(theme)) throw new Error("Onbekende spelvorm.");
  if (!validRules(rules) || !Number.isInteger(generation) || generation < 0 || generation > 9999 || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Ongeldige spelregels.");
  const pool = cardPool(mode,theme);
  const next = random(seed);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return { version: 1, theme, seed, rules: [...rules], generation, names, mode, toast, cards: pool.slice(0, ROUND_COUNT), round: 0, points: names.map(() => 0), startedAt: now };
}
export function currentCard(game: PartyGame): Card | null {
  const card = game.round >= ROUND_COUNT ? null : byId.get(game.cards[game.round] ?? "") ?? null;
  return card && game.rules?.includes("fast") ? {...card, seconds:20} : card;
}
export function playerIndex(game: PartyGame): number { return game.rules?.includes("reverse") ? game.names.length - 1 - game.round % game.names.length : game.round % game.names.length; }
export function advance(game: PartyGame, success: boolean): PartyGame {
  if (!currentCard(game)) return game;
  const points = [...game.points];
  if (success) points[playerIndex(game)]! += game.rules?.includes("double") ? 2 : 1;
  return { ...game, points, round: game.round + 1 };
}
export function restoreGame(raw: string | null): PartyGame | null {
  if (!raw || raw.length > 5000) return null;
  try {
    const g: unknown = JSON.parse(raw);
    if (!g || typeof g !== "object") return null;
    const game = g as PartyGame;
    if (game.version !== 1 || !Array.isArray(game.names) || !Array.isArray(game.cards) || !Array.isArray(game.points)) return null;
    namesFromInput(game.names.join("\n"));
    if (game.mode !== "mix" && game.mode !== "talk") return null;
    if (typeof game.toast !== "boolean") return null;
    if (game.theme !== undefined && game.theme !== "classic" && game.theme !== "christmas") return null;
    const pool = new Set(cardPool(game.mode,game.theme ?? "classic"));
    if (game.cards.length !== ROUND_COUNT || new Set(game.cards).size !== ROUND_COUNT || !game.cards.every(id => pool.has(id))) return null;
    if (!Number.isInteger(game.round) || game.round < 0 || game.round > ROUND_COUNT) return null;
    if (game.points.length !== game.names.length || !game.points.every(p => Number.isInteger(p) && p >= 0 && p <= ROUND_COUNT * 2)) return null;
    if (!Number.isFinite(game.startedAt)) return null;
    if (game.seed !== undefined && (!Number.isInteger(game.seed) || game.seed < 0 || game.seed > 0xffffffff)) return null;
    if (game.rules !== undefined && !validRules(game.rules)) return null;
    if (game.generation !== undefined && (!Number.isInteger(game.generation) || game.generation < 0 || game.generation > 9999)) return null;
    return game;
  } catch { return null; }
}

function validRules(rules: unknown): rules is Rule[] {
  return Array.isArray(rules) && rules.length <= RULES.length && new Set(rules).size === rules.length && rules.every(rule => RULES.includes(rule));
}
const codes: Record<Rule,string> = {fast:"f",double:"d",reverse:"r"};
export function challengeCode(challenge: Challenge): string {
  if (!Number.isInteger(challenge.seed) || challenge.seed < 0 || challenge.seed > 0xffffffff || !["mix","talk"].includes(challenge.mode) || !validRules(challenge.rules) || !Number.isInteger(challenge.generation) || challenge.generation < 1 || challenge.generation > 9999) throw new Error("Ongeldige uitdaging.");
  if (challenge.theme !== undefined && !["classic","christmas"].includes(challenge.theme)) throw new Error("Ongeldig thema.");
  return [challenge.seed.toString(16).padStart(8,"0"), challenge.mode === "mix" ? "m" : "t", challenge.rules.map(rule => codes[rule]).join("") || "0", String(challenge.generation), ...(challenge.theme === "christmas" ? ["x"] : [])].join(".");
}
export function parseChallenge(code: string | null): Challenge | null {
  if (!code || code.length > 34 || !/^[0-9a-f]{8}\.[mt]\.[fdr0]{1,3}\.[1-9][0-9]{0,3}(\.x)?$/.test(code)) return null;
  const [hex, modeCode, ruleCodes, generationCode, themeCode] = code.split(".");
  if (ruleCodes!.includes("0") && ruleCodes !== "0") return null;
  const rules = ruleCodes === "0" ? [] : [...ruleCodes!].map(c => RULES.find(rule => codes[rule] === c));
  if (!validRules(rules) || Number(generationCode) > 9999) return null;
  const challenge: Challenge = {seed:parseInt(hex!,16),mode:modeCode === "m" ? "mix" : "talk",rules,generation:Number(generationCode),...(themeCode === "x" ? {theme:"christmas" as const} : {})};
  return challengeCode(challenge) === code ? challenge : null;
}
export function remix(game: PartyGame, rule: Rule): Challenge {
  if (game.round !== ROUND_COUNT || !RULES.includes(rule)) throw new Error("Speel eerst tien rondes.");
  const rules = game.rules ?? [];
  return {seed:game.seed ?? 0,mode:game.mode,rules:rules.includes(rule) ? rules.filter(r => r !== rule) : [...rules,rule],generation:Math.min(9999,(game.generation ?? 0)+1),theme:game.theme ?? "classic"};
}
