import type { World } from "./types";

/** FNV-1a hash over the simulation state — used to prove determinism. */
export function hashWorld(w: World): string {
  let h = 0x811c9dc5;
  const mix = (n: number) => {
    h ^= n & 0xffffffff;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  const q = (x: number) => mix(Math.round(x * 1000));
  mix(w.tick);
  mix(w.inset);
  for (const b of w.floor) mix(b);
  for (const b of w.warning) mix(b);
  for (const p of w.players) {
    q(p.x);
    q(p.y);
    mix(p.alive ? 1 : 0);
    mix(p.lives);
    mix(p.points);
    mix(p.shield ? 1 : 0);
  }
  for (const hz of w.hazards) {
    if (hz.kind === "sweeper") q(hz.angle);
    else if (hz.kind === "falling_block") mix(hz.target);
    else {
      q(hz.x);
      q(hz.y);
    }
  }
  for (const pk of w.pickups) {
    mix(pk.tile);
    // Positions only for moving pickups, so the hashes of every other game stay as they were.
    if (pk.vx !== 0 || pk.vy !== 0) {
      q(pk.x);
      q(pk.y);
    }
  }
  for (let i = 0; i < w.cracks.length; i++) if (w.cracks[i]) mix(i * 7 + w.cracks[i]!);
  mix(w.rng.events.s);
  mix(w.rng.spawn.s);
  mix(w.rng.bots.s);
  return h.toString(16).padStart(8, "0");
}
