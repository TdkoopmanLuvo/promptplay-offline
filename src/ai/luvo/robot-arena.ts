import { randomInt } from "node:crypto";
import { GameSpecSchema } from "@/spec/schema";
import { t } from "@/i18n/lang";

/** Match the complete request so added mechanics are never silently dropped. */
const FORMS = [
  /^(?:make|create) a game where (?:i|you) zap robots and survive for (\d{1,2}) seconds(?: with shields)?[.!?]?$/iu,
  /^maak een spel waarin (?:ik|je) robots (?:wegzap|wegzapt) en (\d{1,2}) seconden (?:overleef|overleeft)(?: met schilden)?[.!?]?$/iu,
];
const SHIELDS = /(?: with shields| met schilden)[.!?]?$/iu;

export interface RobotArenaRequest { seconds: number; shields: boolean }

export function robotArenaRequest(text: string): RobotArenaRequest | null {
  const normal = text.normalize("NFKC").trim().replace(/\s+/gu, " ");
  const match = FORMS.map(form => form.exec(normal)).find(Boolean);
  if (!match) return null;
  const seconds = Number(match[1]);
  return seconds >= 30 && seconds <= 90 ? { seconds, shields: SHIELDS.test(normal) } : null;
}

const PRESENTATIONS = [
  { title: "Circuitpatrouille", theme: "neon" },
  { title: "Koperen Verdediging", theme: "lava" },
  { title: "Boscircuit", theme: "forest" },
  { title: "Vorstpatrouille", theme: "ice" },
] as const;

export function robotArenaEnvelope(request: RobotArenaRequest, presentationIndex = randomInt(PRESENTATIONS.length)) {
  if (!Number.isInteger(request.seconds) || request.seconds < 30 || request.seconds > 90
    || !Number.isInteger(presentationIndex) || presentationIndex < 0 || presentationIndex >= PRESENTATIONS.length) {
    throw new Error("Invalid robot arena request");
  }
  const presentation = PRESENTATIONS[presentationIndex]!;
  const spec = GameSpecSchema.parse({
    specVersion: "0.1", seed: 7341 + presentationIndex,
    meta: { title: presentation.title, description: t(`Zap de robots die op je jagen en overleef ${request.seconds} seconden.`, `Zap the robots that chase you and survive ${request.seconds} seconds.`) },
    arena: { width: 14, height: 14, initialFloor: "solid", theme: presentation.theme },
    players: {
      count: 1, controllers: ["human"], moveSpeed: 5, lives: 3, abilities: ["dash"],
      attack: { kind: "projectile", damage: 1, projectileSpeed: 11, cooldownSec: 0.4, rangeTiles: 8 },
    },
    enemies: [{ tier: "normal", behavior: "chase", target: "human", speed: 1.5, health: 1, count: 1 }],
    events: [{ trigger: { every: 20 }, warningSec: 2, action: { kind: "enemy.spawn", tier: "normal", count: 1 } }],
    hazards: [],
    pickups: request.shields ? [{ kind: "shield", spawnEverySec: 15, max: 1 }] : [],
    winCondition: { type: "survive", seconds: request.seconds },
    round: { maxDurationSec: request.seconds, countdownSec: 3 },
  });
  return {
    declined: false, declineReason: null, summary: spec.meta.description,
    assumptions: ["One player with three lives and a dash ability.", "Robots chase the player and another appears every 20 seconds."],
    unsupported: [], changedPaths: [], spec,
  };
}
