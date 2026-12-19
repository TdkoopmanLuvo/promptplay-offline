import { announce } from "../feed";
import { nearestSafeTile, tileCenter } from "../floor";
import { secToTicks, type Player, type World } from "../types";
import { t } from "@/i18n/lang";

const INVULNERABLE_AFTER_HIT = secToTicks(1.5);

export type DamageCause = "fall" | "sweeper" | "falling_block" | "roamer" | "enemy";

const CAUSE_TEXT: Record<DamageCause, string> = {
  get fall() { return t("viel naar beneden", "fell down"); },
  get sweeper() { return t("werd weggeveegd", "was swept away"); },
  get falling_block() { return t("werd geraakt door een blok", "was hit by a block"); },
  get roamer() { return t("botste tegen een zwerver", "bumped into a roamer"); },
  get enemy() { return t("werd gepakt door een vijand", "was caught by an enemy"); },
};

function relocate(w: World, p: Player): void {
  const c = tileCenter(w, nearestSafeTile(w, p.x, p.y));
  p.x = c.x;
  p.y = c.y;
  p.vx = 0;
  p.vy = 0;
}

/** Apply a hit or fall. Falls always relocate a surviving player to safe ground. */
export function damage(w: World, p: Player, cause: DamageCause): void {
  if (!p.alive) return;
  const fell = cause === "fall";
  if (w.tick < p.invulnerableUntil) {
    if (fell) relocate(w, p);
    return;
  }
  if (p.shield) {
    p.shield = false;
    p.invulnerableUntil = w.tick + INVULNERABLE_AFTER_HIT;
    if (fell) relocate(w, p);
    announce(w, { kind: "shield", message: t(`Het schild redde speler ${p.id + 1}`, `The shield saved player ${p.id + 1}`), playerId: p.id });
    return;
  }
  p.lives -= 1;
  w.lifeLosses += 1;
  if (p.lives > 0) {
    p.invulnerableUntil = w.tick + INVULNERABLE_AFTER_HIT;
    relocate(w, p);
    announce(w, { kind: "life_lost", message: t(`Speler ${p.id + 1} ${CAUSE_TEXT[cause]}`, `Player ${p.id + 1} ${CAUSE_TEXT[cause]}`), playerId: p.id });
    return;
  }
  p.alive = false;
  p.eliminatedAt = w.tick;
  announce(w, { kind: "eliminated", message: t(`Speler ${p.id + 1} ${CAUSE_TEXT[cause]} en is af`, `Player ${p.id + 1} ${CAUSE_TEXT[cause]} and is out`), playerId: p.id });
}
