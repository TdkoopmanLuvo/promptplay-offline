import { announce } from "../feed";
import { insetTiles, isSolid, tileAt, tileCenter } from "../floor";
import { int, next } from "../rng";
import { DT, secToTicks, type Pickup, type World } from "../types";
import { t } from "@/i18n/lang";

export const PICKUP_RADIUS = 0.6;
export const BOOST_TICKS = secToTicks(5);
/** Moving pickups glide at this speed (tiles/s): slower than any player, so they can always be caught. */
export const PICKUP_GLIDE_SPEED = 1.2;
export const PICKUP_POINTS = { coin: 1, red_coin: 5 } as const;
const NAMES = {
  get coin() { return t("een munt", "a coin"); },
  get red_coin() { return t("een rode munt (+5)", "a red coin (+5)"); },
  get speed() { return t("een snelheidsboost", "a speed boost"); },
  get shield() { return t("een schild", "a shield"); },
};

export function updatePickups(w: World): void {
  w.spec.pickups.forEach((def, i) => {
    if (w.tick < w.nextPickupSpawn[i]!) return;
    // Runtime values (equal to the spec unless a `modify` changed them).
    const rate = w.runtime.pickups[def.kind];
    w.nextPickupSpawn[i] = w.tick + secToTicks(rate.spawnEverySec);
    if (w.pickups.filter((p) => p.kind === def.kind).length >= rate.max) return;
    const occupied = new Set(w.pickups.map((p) => p.tile));
    const free = insetTiles(w).filter((t) => isSolid(w, t) && !w.warning[t] && !occupied.has(t));
    if (free.length === 0) return;
    const tile = free[int(w.rng.spawn, free.length)]!;
    const c = tileCenter(w, tile);
    let vx = 0;
    let vy = 0;
    if (def.moving) {
      const a = next(w.rng.items) * Math.PI * 2;
      vx = Math.cos(a) * PICKUP_GLIDE_SPEED;
      vy = Math.sin(a) * PICKUP_GLIDE_SPEED;
    }
    w.pickups.push({ kind: def.kind, tile, x: c.x, y: c.y, vx, vy });
  });

  for (const pk of w.pickups) if (pk.vx !== 0 || pk.vy !== 0) glide(w, pk);

  w.pickups = w.pickups.filter((pk) => {
    const p = w.players.find((pl) => pl.alive && Math.hypot(pl.x - pk.x, pl.y - pk.y) < PICKUP_RADIUS);
    if (!p) return true;
    if (pk.kind === "coin" || pk.kind === "red_coin") p.points += PICKUP_POINTS[pk.kind];
    else if (pk.kind === "speed") p.boostUntil = w.tick + BOOST_TICKS;
    else p.shield = true;
    announce(w, { kind: "pickup", message: t(`Speler ${p.id + 1} pakte ${NAMES[pk.kind]}`, `Player ${p.id + 1} got ${NAMES[pk.kind]}`), playerId: p.id });
    return false;
  });
}

/** A moving pickup glides over solid floor and bounces off holes and walls (it never leaves the floor). */
function glide(w: World, pk: Pickup): void {
  const solidAt = (x: number, y: number) => isSolid(w, tileAt(w, x, y));
  if (!solidAt(pk.x + pk.vx * DT + Math.sign(pk.vx) * 0.3, pk.y)) pk.vx = -pk.vx;
  if (!solidAt(pk.x, pk.y + pk.vy * DT + Math.sign(pk.vy) * 0.3)) pk.vy = -pk.vy;
  const x = pk.x + pk.vx * DT;
  const y = pk.y + pk.vy * DT;
  if (!solidAt(x, y)) return;
  pk.x = x;
  pk.y = y;
  pk.tile = tileAt(w, x, y);
}
