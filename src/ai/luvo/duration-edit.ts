import type { GameSpec } from "@/spec/schema";
import { t } from "@/i18n/lang";

/**
 * Exact play-time edits ("Change the playing time to 45 seconds").
 * Deliberately whole-request only: any extra instruction uses the general interpreter.
 */
const UNIT = String.raw`(\d{1,3}) ?(?:seconds?|secs?|s|seconden|seconde|sec)`;
const EN_TIME = String.raw`(?:the )?(?:playing |play |game |round )?(?:time|timer|duration|length)`;
const NL_TIME = String.raw`(?:de )?(?:speeltijd|speelduur|tijd|timer|duur)`;
const FORMS = [
  new RegExp(String.raw`^(?:change|set|make) ${EN_TIME} (?:to |at |into )?${UNIT}$`, "iu"),
  new RegExp(String.raw`^make (?:the )?(?:game|round) (?:last |take )?${UNIT}(?: long)?$`, "iu"),
  new RegExp(String.raw`^(?:the )?(?:game|round) (?:should )?(?:last|takes?) ${UNIT}$`, "iu"),
  new RegExp(String.raw`^(?:verander|zet|maak) ${NL_TIME} (?:naar |op |in )?${UNIT}$`, "iu"),
  new RegExp(String.raw`^(?:laat|maak) (?:het )?(?:spel|potje|rondje) ${UNIT} (?:duren|lang)$`, "iu"),
];
const MIN = 30;
const MAX = 300;

/** Requested seconds, or null when the request is not exactly a play-time change. */
export function durationEditSeconds(request: string): number | null {
  const text = request.normalize("NFKC").trim().replace(/\s+/gu, " ")
    .replace(/\.\s*(?:Preserve everything else|Keep everything else unchanged)[.!?]?$/iu, "")
    .replace(/[.!?]$/u, "");
  for (const form of FORMS) {
    const m = form.exec(text);
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * Builds the modify envelope. Values outside the engine's 30..300 s range are not
 * clamped silently: they return null so the general interpreter explains the limit.
 */
export function durationEditEnvelope(current: GameSpec, seconds: number) {
  if (!Number.isInteger(seconds) || seconds < MIN || seconds > MAX) return null;
  const spec = structuredClone(current);
  const changedPaths: string[] = [];
  const before = current.winCondition.type === "last_alive" ? current.round.maxDurationSec : current.winCondition.seconds;
  if (spec.round.maxDurationSec !== seconds) {
    spec.round.maxDurationSec = seconds;
    changedPaths.push("round.maxDurationSec");
  }
  if (spec.winCondition.type !== "last_alive" && spec.winCondition.seconds !== seconds) {
    spec.winCondition.seconds = seconds;
    changedPaths.push("winCondition.seconds");
  }
  // Keep the visible description truthful when it states the old length.
  const description = spec.meta.description.replace(new RegExp(String.raw`\b${before} (seconds|seconden)\b`, "gu"), `${seconds} $1`);
  if (description !== spec.meta.description) {
    spec.meta.description = description;
    changedPaths.push("meta.description");
  }
  return {
    declined: false, declineReason: null,
    summary: changedPaths.length ? t(`Speeltijd veranderd van ${before} naar ${seconds} seconden.`, `Play time changed from ${before} to ${seconds} seconds.`) : t(`De speeltijd is al ${seconds} seconden.`, `The play time is already ${seconds} seconds.`),
    assumptions: [], unsupported: [], changedPaths, spec,
  };
}
