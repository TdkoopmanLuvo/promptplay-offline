import type { GameSpec } from "@/spec/schema";
import { durationEditSeconds } from "@/ai/luvo/duration-edit";
import { speedEditDirection } from "@/ai/luvo/speed-edit";

/** Verify bounded, explicit edits against the result, not the model's summary or unrelated changes. */
export function missingRequestedEditEffects(request: string, current: GameSpec, spec: GameSpec): string[] {
  const missing: string[] = [];
  const text = request.normalize("NFKC").toLowerCase();
  const number = String.raw`(1|2|3|one|two|three|een|één|twee|drie)`;
  const lives = new RegExp(String.raw`\b${number}\s+(?:lives|levens)\b`, "iu").exec(text)
    ?? new RegExp(String.raw`\b(?:lives|levens)\s+(?:to|op|naar)\s+${number}\b`, "iu").exec(text);
  if (lives) {
    const counts: Record<string, number> = { "1": 1, one: 1, een: 1, "één": 1, "2": 2, two: 2, twee: 2, "3": 3, three: 3, drie: 3 };
    const target = counts[lives[1]!];
    if (target !== undefined && (spec.players.lives !== target || current.players.lives === target)) missing.push(`${target} lives`);
  }

  // A different event running every N seconds is not enough; the floor rule itself must change.
  if (/\b(?:floor|vloer|tiles?|tegels?)\b/iu.test(text) && /\b(?:disappear|vanish|collapse|verdwijn\w*|instort\w*|wegvall\w*|change|verander\w*)\b/iu.test(text)) {
    const interval = /\b(?:every|elke|iedere)\s+(\d{1,3})\s*(?:seconds?|seconden|sec|s)\b/iu.exec(text);
    if (interval) {
      const seconds = Number(interval[1]);
      const floorEvents = (game: GameSpec) => game.events.filter((event) =>
        event.action.kind === "floor.collapse" || event.action.kind === "floor.reshuffle");
      const matches = floorEvents(spec).some((event) => "every" in event.trigger && event.trigger.every === seconds);
      const alreadyMatches = floorEvents(current).some((event) => "every" in event.trigger && event.trigger.every === seconds);
      if (!matches || alreadyMatches) missing.push(`floor event every ${seconds} seconds`);
    }
  }

  const duration = durationEditSeconds(request);
  if (duration !== null) {
    const seconds = (game: GameSpec) => game.winCondition.type === "last_alive" ? game.round.maxDurationSec : game.winCondition.seconds;
    if (seconds(spec) !== duration || spec.round.maxDurationSec !== duration || seconds(current) === duration) missing.push(`${duration} seconds of play`);
  }

  const speed = speedEditDirection(request);
  if (speed === "faster" && spec.players.moveSpeed <= current.players.moveSpeed) missing.push("faster player movement");
  if (speed === "slower" && spec.players.moveSpeed >= current.players.moveSpeed) missing.push("slower player movement");
  return missing;
}
