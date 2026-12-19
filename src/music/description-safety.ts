import { scanTexts, type TextFinding } from "@/safety/text/scanners";

/**
 * Text check for a music description ("Muziek maken").
 *
 * Makers of dance videos name the platform as the purpose of the music: "een TikTok-dans", "voor een
 * Instagram-reel", "intro voor mijn YouTube-kanaal". The shared text check blocks every platform name,
 * because a platform plus a username is a way to exchange contact details. Here, and only here, such
 * purpose phrases are taken out before the normal check runs on the rest. Everything else still applies
 * unchanged: links, e-mail, phone numbers, @handles, contact requests, addresses, hidden characters,
 * spaced-out platform names and other platforms. A platform name together with anything that looks
 * like an account (follow, profile, name, "@", ":", a username-like word) keeps the description blocked.
 */

const PLATFORM = String.raw`(?:tik\s?tok|instagram|insta|youtube)`;
const MEDIA = String.raw`(?:dans\w*|danc\w*|video\w*|filmpje\w*|clip\w*|reels?|shorts?|trend\w*|challenge\w*|posts?|story|stories|muziek|music|sound\w*|edit\w*|vlog\w*|kanaal|channel|intro\w*|outro\w*)`;
const PURPOSE = [
  // TikTok-dans, Instagram reel, YouTube-intro
  new RegExp(String.raw`\b${PLATFORM}[\s-]*${MEDIA}\b`, "giu"),
  // dansje voor TikTok, a video for YouTube
  new RegExp(String.raw`\b${MEDIA}\s+(?:voor\s+op|voor|op|for|on)\s+(?:mijn\s+|my\s+)?${PLATFORM}\b`, "giu"),
  // voor TikTok, for Instagram
  new RegExp(String.raw`\b(?:voor|for)\s+(?:een\s+|a\s+|mijn\s+|my\s+)?${PLATFORM}\b`, "giu"),
];

/** Signs that the text is about an account rather than the purpose of the music. */
const ACCOUNT = [
  /\b(?:volg\w*|follow\w*|account\w*|acc|profiel\w*|profile\w*|naam|name|heet|called|genaamd|handle|user\w*|gebruiker\w*|abonneer\w*|subscribe\w*|zoek\s+me|find\s+me|add|dm|pm|bericht|message|link)\b/iu,
  /[@:=]/u,
  // A username-like word: letters mixed with digits or an underscore (but not "128bpm" or "30sec").
  /\b(?!\d+(?:bpm|s|sec\w*|min\w*)\b)(?=\w*\p{L})(?=\w*\d)[\p{L}\d]{4,}\b|\w_\w/iu,
];

export interface DescriptionCheck {
  /** Findings of the shared text check; empty = allowed. */
  findings: TextFinding[];
  /**
   * The text for every further check (the shared prompt safety with the AI classifier): the description
   * with only the allowed purpose phrases replaced by "video". Everything else is unchanged.
   */
  checkedText: string;
}

export function checkMusicDescription(description: string): DescriptionCheck {
  const all = scanTexts([{ path: "prompt", value: description }]);
  if (!all.some((f) => f.kind === "messaging_platform")) return { findings: all, checkedText: description };
  if (ACCOUNT.some((re) => re.test(description))) return { findings: all, checkedText: description };
  let rest = description;
  for (const re of PURPOSE) rest = rest.replace(re, " video ");
  rest = rest.replace(/\s+/g, " ").trim();
  return { findings: scanTexts([{ path: "prompt", value: rest }]), checkedText: rest };
}

export const musicDescriptionFindings = (description: string): TextFinding[] => checkMusicDescription(description).findings;
