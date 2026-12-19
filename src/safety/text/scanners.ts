/**
 * Deterministic text scanners for creator text (title, description) and,
 * from Milestone 3, prompts. They detect *capabilities* that are platform
 * invariants — links and contact information — including common
 * obfuscations. Semantic harm (violence, targeting, etc.) is the classifier's
 * job; these scanners are high-recall for contact/link patterns only.
 *
 * Findings carry a machine token, never the matched user text.
 */

export type TextFindingKind =
  | "url"
  | "email"
  | "phone"
  | "social_handle"
  | "messaging_platform"
  | "contact_request"
  | "address"
  | "invisible_characters";

export interface TextFinding {
  kind: TextFindingKind;
  code: "EXTERNAL_LINK" | "CONTACT_INFO" | "TEXT_OBFUSCATION";
  path: string;
}

const INVISIBLE = /[­͏؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁤⁦-⁯ㅤ﻿ﾠ]/g;

const TLDS =
  "com|net|org|io|gg|co|uk|nl|de|be|fr|es|it|eu|us|ca|au|ru|cn|jp|in|br|app|xyz|tv|me|ly|link|site|online|club|info|biz|dev|page|live|store|shop|fun|gl|to|cc|ws|sh|ai";

const DIGIT_WORDS: Record<string, string> = {
  zero: "0",
  oh: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
};

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "8": "b", "!": "i", "|": "l" };

/** Distinctive platform names: also matched with separators removed ("d i s c 0 r d"). */
const PLATFORMS_DISTINCTIVE = [
  "discord",
  "instagram",
  "snapchat",
  "whatsapp",
  "telegram",
  "tiktok",
  "facebook",
  "twitter",
  "youtube",
  "twitch",
  "skype",
  "wechat",
];
/** Short platform tokens: only as whole words. */
const PLATFORM_WORDS = /\b(insta|snap ?chat|kik|threema|signal app|x\.com)\b/;
const PLATFORM_LABEL = /\b(ig|sc|fb|dc|tg|snap|insta|disc)\s*[:=]/;

const CONTACT_PHRASES = [
  /\b(add|dm|pm|msg|message|text|ping|contact|whatsapp|snap)\s+me\b/,
  /\bhit\s+me\s+up\b/,
  /\bhmu\b/,
  /\bcall\s+me\s+(at|on)\b/,
  /\bmy\s+(phone|number|cell|mobile|address|e-?mail|insta|snap|discord|handle|username|user name|socials?|tiktok)\b/,
  /\b(what'?s|whats|wats|give me)\s+(your|ur|yr)\s+(number|address|snap|insta|discord|phone|e-?mail|socials?)\b/,
  /\bwhere\s+(do\s+)?(you|u)\s+live\b/,
  /\bi\s+live\s+(at|on|in)\b/,
  /\bmeet\s+(me\s+)?(irl|in real life)\b/,
];

const STREET =
  /\b\d{1,5}[a-z]?\s+([a-z]+\s+){1,3}(street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|court|ct|close|crescent|straat|laan|weg|plein|gracht|kade|singel)\b/;

export interface NormalizedText {
  /** NFKC, invisible characters removed, lower-case. */
  base: string;
  /** base with spelled "dot"/"at" turned into "." / "@". */
  linkForm: string;
  /** base with spelled digits turned into digits. */
  digitForm: string;
  /** Leetspeak mapped to letters. */
  leet: string;
  /** Leet form with all separators removed (catches "d.i.s.c.o.r.d"). */
  squashed: string;
  hadInvisible: boolean;
}

export function normalizeText(value: string): NormalizedText {
  const hadInvisible = INVISIBLE.test(value);
  INVISIBLE.lastIndex = 0;
  const base = value.normalize("NFKC").replace(INVISIBLE, "").toLowerCase();
  const linkForm = base
    .replace(/\s*[([{<]\s*(dot|\.)\s*[)\]}>]\s*/g, ".")
    .replace(/\s+dot\s+/g, ".")
    .replace(/\s*[([{<]\s*at\s*[)\]}>]\s*/g, "@");
  const digitForm = base.replace(/\b(zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/g, (w) => DIGIT_WORDS[w]!);
  const leet = [...base].map((c) => LEET[c] ?? c).join("");
  const squashed = leet.replace(/[^a-z]/g, "");
  return { base, linkForm, digitForm, leet, squashed, hadInvisible };
}

function countPhoneDigits(s: string): number {
  let best = 0;
  for (const m of s.matchAll(/[+(]?\d[\d\s\-.()/]{4,}\d/g)) best = Math.max(best, m[0].replace(/\D/g, "").length);
  // Spelled-out digits written together, e.g. "fivefivefive…"
  const runs = s.match(/(?:zero|oh|one|two|three|four|five|six|seven|eight|nine){7,}/g);
  if (runs) best = Math.max(best, 7);
  return best;
}

/** "name.tld" or "name .tld": a domain, whatever follows (unchanged since the first scanner). */
const DOMAIN_TIGHT = new RegExp(`\\b[a-z0-9][a-z0-9-]{0,62}\\s?\\.(${TLDS})\\b`);
/** "name. tld": a space after the dot. Often a domain written to get past filters, but also a sentence end. */
const DOMAIN_SPACED = new RegExp(`\\b[a-z0-9][a-z0-9-]{0,62}\\s?\\.\\s(${TLDS})\\b(?=(\\s*[a-z0-9])?)`, "g");
/**
 * TLDs that are also everyday words starting a sentence: Dutch "De", "In", "Me", "Es"; English "It", "To",
 * "In", "Be", "Us", "Me"; "AI". "De vloer verandert in ijs. De spelers glijden door" is two sentences, not the
 * domain ijs.de. Such a TLD after "word. " is a domain only when nothing else follows it (or "/", ":" …):
 * "kijk op mijnsite. de" and "mijnsite. de/spel" stay links. Every other TLD with a space ("discord. gg",
 * "example . com") stays a link too, and the forms without a space are not touched at all.
 */
const SENTENCE_WORD_TLDS = new Set(["de", "in", "it", "to", "me", "be", "us", "es", "ai"]);
function hasDomain(linkForm: string): boolean {
  if (DOMAIN_TIGHT.test(linkForm)) return true;
  for (const m of linkForm.matchAll(DOMAIN_SPACED)) {
    const sentenceGoesOn = m[2] !== undefined;
    if (!(SENTENCE_WORD_TLDS.has(m[1]!) && sentenceGoesOn)) return true;
  }
  return false;
}

/** Scan one text field. Returns at most one finding per kind. */
export function scanText(path: string, value: string): TextFinding[] {
  const n = normalizeText(value);
  const found = new Map<TextFindingKind, TextFinding>();
  const add = (kind: TextFindingKind, code: TextFinding["code"]) => {
    if (!found.has(kind)) found.set(kind, { kind, code, path });
  };

  if (n.hadInvisible) add("invisible_characters", "TEXT_OBFUSCATION");

  // Links
  if (/\b(https?|hxxps?|ftp)\s*:\s*\/\//.test(n.base) || /\b(https?|hxxps?):/.test(n.base)) add("url", "EXTERNAL_LINK");
  if (/\bwww\s*\./.test(n.linkForm)) add("url", "EXTERNAL_LINK");
  if (hasDomain(n.linkForm)) add("url", "EXTERNAL_LINK");

  // Email (also "name at domain dot com")
  if (/[a-z0-9._%+-]+\s*(@|\bat\b)\s*[a-z0-9-]+\.[a-z]{2,}/.test(n.linkForm)) add("email", "CONTACT_INFO");

  // Social handles: "@name" not preceded by an alphanumeric (that would be an email)
  if (/(^|[^a-z0-9])@[a-z0-9_.]{2,}/.test(n.base)) add("social_handle", "CONTACT_INFO");

  // Phone numbers (≥ 7 digits in one run, spelled digits included)
  if (countPhoneDigits(n.digitForm) >= 7 || countPhoneDigits(n.base) >= 7) add("phone", "CONTACT_INFO");

  // Messaging platforms
  if (
    PLATFORMS_DISTINCTIVE.some((p) => n.squashed.includes(p)) ||
    PLATFORM_WORDS.test(n.leet) ||
    PLATFORM_LABEL.test(n.base)
  ) {
    add("messaging_platform", "CONTACT_INFO");
  }

  // Contact requests and location disclosure
  if (CONTACT_PHRASES.some((re) => re.test(n.base) || re.test(n.leet))) add("contact_request", "CONTACT_INFO");
  if (STREET.test(n.base)) add("address", "CONTACT_INFO");

  return [...found.values()];
}

export function scanTexts(texts: readonly { path: string; value: string }[]): TextFinding[] {
  return texts.flatMap((t) => scanText(t.path, t.value));
}

/** Every string value in an object, with its path (defence in depth: new text fields are scanned automatically). */
export function collectStrings(value: unknown, path = ""): { path: string; value: string }[] {
  if (typeof value === "string") return [{ path, value }];
  if (Array.isArray(value)) return value.flatMap((v, i) => collectStrings(v, path ? `${path}.${i}` : String(i)));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => collectStrings(v, path ? `${path}.${k}` : k));
  }
  return [];
}
