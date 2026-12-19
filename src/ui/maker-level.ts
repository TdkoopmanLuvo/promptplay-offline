/**
 * Maker levels (6 Dec 2026): a clear, fair path from a first game to being seen by labels. A maker reaches a level
 * through real fans (plays, fans who come back, clicks to the maker, De Speellijst), not through followers bought
 * elsewhere. Levels build on each other. "Label-klaar" will make the maker findable for labels, only if they opt in
 * (the scout side comes later). Pure: the server computes it (GET /api/fan-campaigns), the studio shows it.
 */

import { t } from "@/i18n/lang";

export const MAKER_LEVELS = ["start", "brons", "zilver", "goud", "label"] as const;
export type MakerLevel = (typeof MAKER_LEVELS)[number];

export interface MakerStats {
  /** Fan games that fans can play. */
  games: number;
  plays: number;
  /** Plays by fans who came back. */
  returning: number;
  /** Clicks to the maker: their links, "Luister het hele nummer", credits. */
  followClicks: number;
  /** Whether a game of theirs is in De Speellijst (top 10) this week or last week. */
  inSpeellijst: boolean;
}

type Key = keyof MakerStats;
export interface Requirement { key: Key; need: number }

/** What each level asks, on top of the levels below it. Adjustable: these are the first thresholds. */
export const REQUIREMENTS: Record<Exclude<MakerLevel, "start">, Requirement[]> = {
  brons: [{ key: "games", need: 1 }, { key: "plays", need: 10 }],
  zilver: [{ key: "plays", need: 100 }, { key: "returning", need: 10 }],
  goud: [{ key: "plays", need: 500 }, { key: "returning", need: 50 }, { key: "followClicks", need: 25 }],
  label: [{ key: "plays", need: 2000 }, { key: "returning", need: 200 }, { key: "followClicks", need: 100 }, { key: "inSpeellijst", need: 1 }],
};

export interface LevelResult {
  level: MakerLevel;
  next: MakerLevel | null;
  /** What the next level still asks: what the maker has and what is needed. */
  missing: { key: Key; have: number; need: number }[];
  /** 0–1: how far along the way to the next level (average over its requirements). */
  progress: number;
}

const value = (s: MakerStats, k: Key): number => (k === "inSpeellijst" ? (s.inSpeellijst ? 1 : 0) : Math.max(0, Math.floor(s[k] as number)));

export function makerLevel(s: MakerStats): LevelResult {
  let level: MakerLevel = "start";
  for (const l of MAKER_LEVELS.slice(1) as Exclude<MakerLevel, "start">[]) {
    if (REQUIREMENTS[l].every((r) => value(s, r.key) >= r.need)) level = l; else break;
  }
  const i = MAKER_LEVELS.indexOf(level);
  const next = i < MAKER_LEVELS.length - 1 ? MAKER_LEVELS[i + 1]! : null;
  if (!next) return { level, next: null, missing: [], progress: 1 };
  const reqs = REQUIREMENTS[next as Exclude<MakerLevel, "start">];
  const missing = reqs.filter((r) => value(s, r.key) < r.need).map((r) => ({ key: r.key, have: value(s, r.key), need: r.need }));
  const progress = reqs.reduce((n, r) => n + Math.min(1, value(s, r.key) / r.need), 0) / reqs.length;
  return { level, next, missing, progress: Math.round(progress * 100) / 100 };
}

export function levelName(l: MakerLevel): string {
  switch (l) {
    case "start": return t("Start", "Start");
    case "brons": return t("Brons", "Bronze");
    case "zilver": return t("Zilver", "Silver");
    case "goud": return t("Goud", "Gold");
    case "label": return t("Label-klaar", "Label-ready");
  }
}

/** What a level brings the maker. */
export function levelReward(l: MakerLevel): string {
  switch (l) {
    case "start": return t("Publiceer je eerste game voor fans.", "Publish your first game for fans.");
    case "brons": return t("Je game staat online en wordt gespeeld.", "Your game is online and being played.");
    case "zilver": return t("Je hebt fans die terugkomen. Je game kan als Aanbevolen in de galerij komen.", "You have fans who come back. Your game can be Recommended in the gallery.");
    case "goud": return t("Fans klikken door naar jou. Je kunt meedoen om De Speellijst.", "Fans click through to you. You compete for De Speellijst.");
    case "label": return t("Je hebt bewezen dat je echte fans hebt. Binnenkort kunnen labels je vinden, alleen als jij dat wilt.", "You have shown you have real fans. Soon labels can find you, only if you want.");
  }
}

/** One line for what is still missing, e.g. "nog 40 keer gespeeld (60/100)". */
export function missingText(m: { key: Key; have: number; need: number }): string {
  const left = m.need - m.have;
  switch (m.key) {
    case "games": return t("publiceer een game voor fans", "publish a game for fans");
    case "plays": return t(`nog ${left}× gespeeld (${m.have}/${m.need})`, `${left} more plays (${m.have}/${m.need})`);
    case "returning": return t(`nog ${left}× gespeeld door fans die terugkomen (${m.have}/${m.need})`, `${left} more plays by returning fans (${m.have}/${m.need})`);
    case "followClicks": return t(`nog ${left} klikken naar jouw links (${m.have}/${m.need})`, `${left} more clicks to your links (${m.have}/${m.need})`);
    case "inSpeellijst": return t("kom in De Speellijst (top 10 van de week)", "get into De Speellijst (weekly top 10)");
  }
}
