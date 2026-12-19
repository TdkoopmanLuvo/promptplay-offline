import { LIMITS, type GameSpec } from "@/spec/schema";
import { t } from "@/i18n/lang";

/**
 * Exact pickup-frequency edits ("Make coins appear twice as often", "Laat de munten vaker verschijnen").
 * Whole-request only, like the speed and play-time edits: any extra instruction uses the general
 * interpreter. A bounded, deterministic change needs no generation; every outer check still runs.
 */
export type PickupRate = { kind: "coin" | "speed" | "shield"; direction: "more" | "less" };

const KIND = String.raw`(coins?|munten|muntjes|speed (?:boosts?|pickups?)|snelheidsboosts?|shields?|schilden)`;
const MORE = String.raw`(?:twice as often|two times as often|more often|faster|more frequently|vaker|sneller|twee keer zo vaak|dubbel zo vaak)`;
const LESS = String.raw`(?:half as often|less often|slower|less frequently|minder vaak|langzamer|half zo vaak)`;
const FORMS: { re: RegExp; direction: "more" | "less" }[] = [
  { re: new RegExp(String.raw`^(?:make )?(?:the )?${KIND} (?:appear|spawn|show up|come) ${MORE}$`, "iu"), direction: "more" },
  { re: new RegExp(String.raw`^(?:make )?(?:the )?${KIND} (?:appear|spawn|show up|come) ${LESS}$`, "iu"), direction: "less" },
  { re: new RegExp(String.raw`^(?:laat|maak) (?:de )?${KIND} ${MORE} (?:verschijnen|komen)$`, "iu"), direction: "more" },
  { re: new RegExp(String.raw`^(?:laat|maak) (?:de )?${KIND} ${LESS} (?:verschijnen|komen)$`, "iu"), direction: "less" },
];

export function pickupRateEdit(request: string): PickupRate | null {
  const text = request.normalize("NFKC").trim().replace(/\s+/gu, " ").replace(/[.!?]$/u, "");
  for (const { re, direction } of FORMS) {
    const m = re.exec(text);
    if (!m) continue;
    const word = m[1]!.toLowerCase();
    const kind = /^(?:coin|munt)/u.test(word) ? "coin" : /^(?:speed|snelheid)/u.test(word) ? "speed" : "shield";
    return { kind, direction };
  }
  return null;
}

const MIN_SEC = 2;
const MAX_SEC = 30;
const NAMES = {
  get coin() { return t("Munten", "Coins"); },
  get speed() { return t("Snelheidsboosts", "Speed boosts"); },
  get shield() { return t("Schilden", "Shields"); },
};

/** Why the edit cannot change this game, or null when it can. */
export function pickupRateLimit(spec: GameSpec, edit: PickupRate): string | null {
  const p = spec.pickups.find((x) => x.kind === edit.kind);
  if (!p) return t(`Deze game heeft geen ${NAMES[edit.kind].toLowerCase()}. Je game is niet veranderd.`, `This game has no ${NAMES[edit.kind].toLowerCase()}. Your game has not changed.`);
  if (edit.direction === "more" && p.spawnEverySec <= MIN_SEC)
    return t(`${NAMES[edit.kind]} verschijnen al elke ${MIN_SEC} seconden, het vaakst dat kan. Je game is niet veranderd.`, `${NAMES[edit.kind]} already appear every ${MIN_SEC} seconds, the most often possible. Your game has not changed.`);
  if (edit.direction === "less" && p.spawnEverySec >= MAX_SEC)
    return t(`${NAMES[edit.kind]} verschijnen al maar elke ${MAX_SEC} seconden, het minst vaak dat kan. Je game is niet veranderd.`, `${NAMES[edit.kind]} already appear only every ${MAX_SEC} seconds, the least often possible. Your game has not changed.`);
  return null;
}

/** The modify envelope: interval halved or doubled within 2..30 s. Null when the edit cannot apply. */
export function pickupRateEnvelope(current: GameSpec, edit: PickupRate) {
  if (pickupRateLimit(current, edit)) return null;
  const i = current.pickups.findIndex((x) => x.kind === edit.kind);
  const before = current.pickups[i]!.spawnEverySec;
  const raw = edit.direction === "more" ? before / 2 : before * 2;
  const after = Math.min(MAX_SEC, Math.max(MIN_SEC, Math.round(raw * 2) / 2));
  const spec = structuredClone(current);
  spec.pickups[i]!.spawnEverySec = after;
  return {
    declined: false, declineReason: null,
    summary: t(`${NAMES[edit.kind]} verschijnen nu elke ${after} seconden in plaats van elke ${before}.`, `${NAMES[edit.kind]} now appear every ${after} seconds instead of every ${before}.`),
    assumptions: [], unsupported: [], changedPaths: [`pickups.${i}.spawnEverySec`], spec,
  };
}

/**
 * Exact "add speed and/or shield pickups" requests (the suggestion PromptPlay itself offers for
 * items with their own effects). Bounded: one speed boost every 8 s and/or one shield every 12 s.
 */
const ADD_EN = /^(?:add|give(?: me| us)?) (?:some )?(speed(?: boost)?|shield)(?: and (speed(?: boost)?|shield))? (?:pickups?|power-?ups?)$/iu;
const ADD_NL = /^voeg (snelheids|schild)(?:- en (snelheids|schild))?(?:bonussen|boosts|pickups) toe$/iu;
const ADDED = { speed: { kind: "speed", spawnEverySec: 8, max: 1 }, shield: { kind: "shield", spawnEverySec: 12, max: 1 } } as const;

export function pickupAddEdit(request: string): ("speed" | "shield")[] | null {
  const text = request.normalize("NFKC").trim().replace(/\s+/gu, " ").replace(/[.!?]$/u, "");
  const m = ADD_EN.exec(text) ?? ADD_NL.exec(text);
  if (!m) return null;
  const kinds = [m[1], m[2]].filter(Boolean).map((w) => (/^(?:speed|snelheid)/iu.test(w!) ? "speed" : "shield")) as ("speed" | "shield")[];
  return [...new Set(kinds)];
}

/** Why the add edit cannot change this game, or null when it can. */
export function pickupAddLimit(spec: GameSpec, kinds: ("speed" | "shield")[]): string | null {
  const add = kinds.filter((k) => !spec.pickups.some((p) => p.kind === k));
  if (add.length === 0) return t("Deze game heeft die bonussen al. Je game is niet veranderd.", "This game already has those pickups. Your game has not changed.");
  if (spec.pickups.length + add.length > LIMITS.pickupsMax) return t(`Deze game heeft al het maximale aantal soorten bonussen (${LIMITS.pickupsMax}). Je game is niet veranderd.`, `This game already has the maximum number of pickup kinds (${LIMITS.pickupsMax}). Your game has not changed.`);
  return null;
}

/** Adds the missing pickups; null when nothing can be added (already there, or no room). */
export function pickupAddEnvelope(current: GameSpec, kinds: ("speed" | "shield")[]) {
  const add = kinds.filter((k) => !current.pickups.some((p) => p.kind === k));
  if (add.length === 0 || current.pickups.length + add.length > LIMITS.pickupsMax) return null;
  const spec = structuredClone(current);
  for (const k of add) spec.pickups.push({ ...ADDED[k] });
  const names = add.map((k) => (k === "speed" ? t("snelheidsboosts (elke 8 seconden)", "speed boosts (every 8 seconds)") : t("schilden (elke 12 seconden)", "shields (every 12 seconds)")));
  return {
    declined: false, declineReason: null,
    summary: t(`Toegevoegd: ${names.join(" en ")}.`, `Added: ${names.join(" and ")}.`),
    assumptions: [], unsupported: [], changedPaths: ["pickups"], spec,
  };
}
