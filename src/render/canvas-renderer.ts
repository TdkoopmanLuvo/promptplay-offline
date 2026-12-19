import { blockWarningTicks, sweeperSegment, type World } from "@/engine";
import { t } from "@/i18n/lang";
import { PALETTES, type Palette } from "./themes";

/** Draws the world. Reads world state only; never mutates it. */
/**
 * Draw one frame. With `backdrop` (a maker's photo behind the canvas, 4 Dec 2026) the background is left clear
 * and the floor is drawn see-through, so the photo shows around and faintly through the arena. Players, hazards
 * and pickups stay fully opaque: the game must stay just as readable.
 */
export function drawWorld(ctx: CanvasRenderingContext2D, w: World, tile: number, opts: { backdrop?: boolean; beforePlayers?: () => void; palette?: Palette; light?: boolean } = {}): void {
  const pal = opts.palette ?? PALETTES[w.spec.arena.theme];
  const blink = Math.floor(w.tick / 8) % 2 === 0;
  const W = w.width * tile, H = w.height * tile;
  if (opts.backdrop) ctx.clearRect(0, 0, W, H);
  else drawBackground(ctx, w, tile, pal);
  // Over a maker's photo the floor is a light veil, so the photo stays the picture people see.
  ctx.globalAlpha = opts.backdrop ? 0.42 : 1;

  // Floor: raised tiles with a lit top edge and a side face where the floor ends, so the arena reads as a platform.
  const solid = (x: number, y: number) =>
    x >= w.inset && y >= w.inset && x < w.width - w.inset && y < w.height - w.inset && w.floor[y * w.width + x] === 1;
  // 2.5D: every tile is a block; where the floor ends you see its front face, lit from above
  const depth = Math.max(3, tile * 0.26);
  const rad = Math.max(1, tile * 0.14);
  for (let y = 0; y < w.height; y++) {
    for (let x = 0; x < w.width; x++) {
      if (!solid(x, y) || solid(x, y + 1)) continue;
      ctx.fillStyle = "rgba(0,0,0,0.4)"; // contact shadow on the ground below
      roundRect(ctx, x * tile + 3, y * tile + 6 + depth, tile - 6, tile - 4, rad);
      ctx.fill();
      const face = ctx.createLinearGradient(0, y * tile + tile * 0.5, 0, y * tile + tile + depth);
      face.addColorStop(0, shade(pal.edge, 0.12));
      face.addColorStop(1, shade(pal.edge, -0.45));
      ctx.fillStyle = face;
      roundRect(ctx, x * tile + 1, y * tile + 1 + depth, tile - 2, tile - 2, rad);
      ctx.fill();
    }
  }
  for (let y = 0; y < w.height; y++) {
    for (let x = 0; x < w.width; x++) {
      const i = y * w.width + x;
      if (!solid(x, y)) continue;
      const warn = w.warning[i] && blink;
      const base = warn ? pal.warning : (x + y) % 2 ? pal.tileAlt : pal.tile;
      const tx = x * tile + 1, ty = y * tile + 1, ts = tile - 2;
      ctx.fillStyle = base;
      roundRect(ctx, tx, ty, ts, ts, rad);
      if (warn && opts.backdrop) ctx.globalAlpha = 0.9; // a collapsing tile must stay obvious over a photo too
      ctx.fill();
      if (opts.backdrop) ctx.globalAlpha = 0.42;
      // over a photo: no highlights or theme details, the photo is the detail (weak ice is still drawn below)
      if (!opts.backdrop) {
        // light from the top-left: a soft highlight band and a darker lower edge
        ctx.fillStyle = "rgba(255,255,255,0.10)";
        roundRect(ctx, tx + ts * 0.08, ty + ts * 0.06, ts * 0.84, ts * 0.22, rad * 0.7);
        ctx.fill();
        ctx.fillStyle = "rgba(0,0,0,0.14)";
        ctx.fillRect(tx + rad * 0.5, ty + ts - Math.max(1, ts * 0.1), ts - rad, Math.max(1, ts * 0.1));
        if (!warn) drawTileDetail(ctx, w.spec.arena.theme, x, y, tx, ty, ts, w.tick);
      }
      if (w.weak?.[i]) drawWeakIce(ctx, x * tile, y * tile, tile, w.cracks?.[i] ?? 0, w.spec.arena.weakIce?.crossings ?? 3);
    }
  }

  ctx.globalAlpha = 1;

  // Tiles that a pending event will add: dashed outlines so players can plan ahead
  ctx.strokeStyle = "rgba(255,255,255,0.7)"; // every theme background is dark
  ctx.lineWidth = Math.max(1.5, tile * 0.06);
  ctx.setLineDash([tile * 0.15, tile * 0.1]);
  for (const pe of w.pending) {
    for (const i of pe.adds) {
      if (w.floor[i] === 1) continue;
      ctx.strokeRect((i % w.width) * tile + 3, Math.floor(i / w.width) * tile + 3, tile - 6, tile - 6);
    }
  }
  ctx.setLineDash([]);

  // Escape games: the exit, a glowing green door with a pulsing ring, always fully visible
  if ((w.exitTile ?? -1) >= 0) drawExit(ctx, (w.exitTile % w.width) * tile, Math.floor(w.exitTile / w.width) * tile, tile, w.tick);

  // Falling-block shadows grow as impact approaches
  for (const h of w.hazards) {
    if (h.kind !== "falling_block" || h.target < 0) continue;
    const total = blockWarningTicks(h.speed);
    const t = Math.min(1, Math.max(0, 1 - (h.impactAt - w.tick) / total));
    const cx = ((h.target % w.width) + 0.5) * tile;
    const cy = (Math.floor(h.target / w.width) + 0.5) * tile;
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.arc(cx, cy, tile * (0.15 + 0.35 * t), 0, Math.PI * 2);
    ctx.fill();
  }

  // Pickups
  for (const pk of w.pickups) {
    const cx = (pk.x ?? (pk.tile % w.width) + 0.5) * tile;
    const cy = (pk.y ?? Math.floor(pk.tile / w.width) + 0.5) * tile;
    const bob = Math.sin(w.tick / 9 + pk.tile) * tile * 0.05;
    const gy = cy + bob;
    // soft ground shadow and halo, then the pickup itself floating slightly
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + tile * 0.28, tile * 0.18, tile * 0.06, 0, 0, Math.PI * 2);
    ctx.fill();
    if (pk.kind === "coin" && pal.coinShape === "suitcase") {
      drawSuitcase(ctx, cx, gy, tile * 0.28, pal.coin, w.tick);
      continue;
    }
    if (pk.kind === "coin" || pk.kind === "red_coin") {
      drawCoin(ctx, cx, gy, tile * (pk.kind === "red_coin" ? 0.27 : 0.22), pk.kind === "red_coin" ? "#ff2e63" : pal.coin, w.tick, pk.kind === "red_coin");
      continue;
    }
    halo(ctx, cx, gy, tile * 0.42, pk.kind === "speed" ? pal.speed : pal.shield, 0.22);
    ctx.beginPath();
    if (pk.kind === "speed") {
      ctx.fillStyle = pal.speed;
      ctx.moveTo(cx + tile * 0.05, gy - tile * 0.3);
      ctx.lineTo(cx - tile * 0.18, gy + tile * 0.05);
      ctx.lineTo(cx, gy + tile * 0.05);
      ctx.lineTo(cx - tile * 0.05, gy + tile * 0.3);
      ctx.lineTo(cx + tile * 0.18, gy - tile * 0.05);
      ctx.lineTo(cx, gy - tile * 0.05);
      ctx.closePath();
      ctx.fill();
    } else {
      // a bubble: tinted fill, bright rim and a glint
      ctx.fillStyle = withAlpha(pal.shield, 0.28);
      ctx.arc(cx, gy, tile * 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.shield;
      ctx.lineWidth = Math.max(2, tile * 0.07);
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      ctx.beginPath();
      ctx.ellipse(cx - tile * 0.08, gy - tile * 0.09, tile * 0.06, tile * 0.035, -0.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Sweepers and roamers
  for (const h of w.hazards) {
    if (h.kind === "sweeper") {
      const s = sweeperSegment(w, h);
      ctx.lineCap = "round";
      // glow, beam and a bright core
      for (const [width, color] of [[0.75, withAlpha(pal.sweeper, 0.18)], [0.3, pal.sweeper], [0.1, "rgba(255,255,255,0.85)"]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(2, tile * width);
        ctx.beginPath();
        ctx.moveTo(s.x1 * tile, s.y1 * tile);
        ctx.lineTo(s.x2 * tile, s.y2 * tile);
        ctx.stroke();
      }
      const hx = (w.width / 2) * tile, hy = (w.height / 2) * tile;
      halo(ctx, hx, hy, tile * 0.6, pal.hazard, 0.3);
      ctx.fillStyle = pal.hazard;
      ctx.beginPath();
      ctx.arc(hx, hy, tile * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.beginPath();
      ctx.arc(hx - tile * 0.08, hy - tile * 0.08, tile * 0.09, 0, Math.PI * 2);
      ctx.fill();
    } else if (h.kind === "roamer") {
      groundShadow(ctx, h.x * tile, h.y * tile, tile * 0.38, tile);
      drawSaw(ctx, h.x * tile, h.y * tile, tile * 0.38, pal.hazard, w.tick / 12);
    }
  }

  // Enemies: tier-coloured spiky discs with health pips; flash white when hit
  const ENEMY_COLORS = { normal: "#e5383b", strong: "#f77f00", elite: "#7b2cbf" } as const;
  const ENEMY_SCALE = { normal: 0.38, strong: 0.46, elite: 0.54 } as const;
  for (const e of w.enemies) {
    const r = tile * ENEMY_SCALE[e.tier];
    const cx = e.x * tile;
    const cy = e.y * tile;
    groundShadow(ctx, cx, cy, r, tile);
    ctx.fillStyle = w.tick < e.hitUntil ? "#ffffff" : ENEMY_COLORS[e.tier];
    ctx.beginPath();
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + w.tick / 30;
      const rr = k % 2 === 0 ? r : r * 0.72;
      ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    if (w.tick >= e.hitUntil) {
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.beginPath();
      ctx.arc(cx - r * 0.25, cy - r * 0.3, r * 0.35, 0, Math.PI * 2);
      ctx.fill();
      drawEyes(ctx, cx, cy, r * 0.62, 0, 0, true);
    }
    if (e.maxHealth > 1) {
      const pip = Math.max(2, tile * 0.08);
      const total = e.maxHealth * (pip + 1.5);
      for (let k = 0; k < e.maxHealth; k++) {
        ctx.fillStyle = k < e.health ? "#ffffff" : "rgba(255,255,255,0.25)";
        ctx.fillRect(cx - total / 2 + k * (pip + 1.5), cy - r - pip - 3, pip, pip);
      }
    }
  }

  // Projectiles
  for (const pr of w.projectiles) halo(ctx, pr.x * tile, pr.y * tile, tile * 0.3, "#ffe66d", 0.35);
  ctx.fillStyle = "#ffe66d";
  for (const pr of w.projectiles) {
    ctx.beginPath();
    ctx.arc(pr.x * tile, pr.y * tile, Math.max(2, tile * 0.12), 0, Math.PI * 2);
    ctx.fill();
  }

  if (opts.light !== false) drawLight(ctx, w, tile, pal, Boolean(opts.backdrop));

  opts.beforePlayers?.();

  // Players
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `bold ${Math.round(tile * 0.4)}px system-ui, sans-serif`;
  for (const p of w.players) {
    if (!p.alive) continue;
    const airborne = w.tick < p.airborneUntil;
    const invulnerable = w.tick < p.invulnerableUntil;
    const r = tile * 0.4 * (airborne ? 1.25 : 1);
    const px = p.x * tile;
    // 2.5D: the body stands a little above the floor; its shadow stays on the floor (higher when jumping)
    const py = p.y * tile - tile * 0.1 - (airborne ? tile * 0.2 : 0);
    if (airborne) {
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.beginPath();
      ctx.ellipse(p.x * tile, p.y * tile + tile * 0.2, r * 0.8, r * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!airborne) {
      ctx.fillStyle = "rgba(0,0,0,0.38)";
      ctx.beginPath();
      ctx.ellipse(px + tile * 0.05, p.y * tile + r * 0.62, r * 0.9, r * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = invulnerable && blink ? 0.45 : 1;
    const color = pal.players[p.id]!;
    if (w.tick < p.boostUntil || w.tick < p.dashUntil) halo(ctx, px, py, r * 1.9, color, 0.35);
    // body: shaded ball with a rim and a highlight, eyes looking where the player moves
    const g = ctx.createRadialGradient(px - r * 0.35, py - r * 0.4, r * 0.1, px, py, r);
    g.addColorStop(0, shade(color, 0.35));
    g.addColorStop(1, color);
    ctx.fillStyle = "rgba(0,0,0,0.55)"; // dark ring: readable on light floors (ice, candy) too
    ctx.beginPath();
    ctx.arc(px, py, r + Math.max(1.5, tile * 0.05), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = Math.max(1.5, tile * 0.05);
    ctx.stroke();
    drawEyes(ctx, px, py - r * 0.12, r * 0.8, p.facing.x, p.facing.y, false);
    if (p.shield) {
      ctx.fillStyle = withAlpha(pal.shield, 0.18);
      ctx.strokeStyle = pal.shield;
      ctx.lineWidth = Math.max(2, tile * 0.06);
      ctx.beginPath();
      ctx.arc(px, py, r + Math.max(3, tile * 0.1), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // player number in a small badge, so players stay easy to tell apart
    const br = Math.max(7, tile * 0.21);
    const bx = px + r * 0.72, by = py - r * 0.72;
    ctx.fillStyle = "#0b0b12";
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, tile * 0.04);
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.font = `bold ${Math.round(br * 1.35)}px system-ui, sans-serif`;
    ctx.fillText(String(p.id + 1), bx, by + 0.5);
    ctx.globalAlpha = 1;
  }

  // Falling-block target markers are drawn above players so they are never hidden.
  for (const h of w.hazards) {
    if (h.kind !== "falling_block" || h.target < 0) continue;
    const total = blockWarningTicks(h.speed);
    const t = Math.min(1, Math.max(0, 1 - (h.impactAt - w.tick) / total));
    const x = (h.target % w.width) * tile;
    const y = Math.floor(h.target / w.width) * tile;
    ctx.strokeStyle = pal.hazard;
    ctx.lineWidth = Math.max(2, tile * (0.05 + 0.1 * t));
    ctx.strokeRect(x + 2, y + 2, tile - 4, tile - 4);
    if (t > 0.85) {
      const drop = (1 - (t - 0.85) / 0.15) * tile * 0.6; // the block comes down onto its tile
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = shade(pal.hazard, -0.3);
      roundRect(ctx, x + tile * 0.1, y + tile * 0.16 - drop, tile * 0.8, tile * 0.8, tile * 0.1);
      ctx.fill();
      ctx.fillStyle = pal.hazard;
      roundRect(ctx, x + tile * 0.1, y + tile * 0.1 - drop, tile * 0.8, tile * 0.74, tile * 0.1);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      ctx.fillRect(x + tile * 0.18, y + tile * 0.16 - drop, tile * 0.64, tile * 0.1);
      ctx.globalAlpha = 1;
    }
  }

  // Countdown
  if (w.phase === "countdown") {
    const remaining = (w.playStartTick - w.tick) / 60;
    const left = Math.ceil(remaining);
    const frac = left - remaining; // 0 at the start of each second → 1 at its end
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, w.width * tile, w.height * tile);
    const scale = 1.6 - 0.6 * Math.min(1, frac * 4); // each number lands with a pop
    bigText(ctx, String(left), (w.width / 2) * tile, (w.height / 2) * tile, tile * 3 * scale, "#ffffff", 1 - Math.max(0, frac - 0.75) * 2);
  } else if (w.phase === "playing" && w.tick - w.playStartTick < 45) {
    const k = (w.tick - w.playStartTick) / 45;
    bigText(ctx, t("GO!", "GO!"), (w.width / 2) * tile, (w.height / 2) * tile, tile * (2.4 + k * 1.5), "#ffd60a", 1 - k);
  }
}

/** Weak ice: a pale patch with more crack lines after every crossing; the last stage blinks red-ish. */
function drawWeakIce(ctx: CanvasRenderingContext2D, x: number, y: number, tile: number, cracks: number, crossings: number): void {
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.fillRect(x + 3, y + 3, tile - 6, tile - 6);
  const lines: [number, number, number, number][] = [
    [0.5, 0.5, 0.2, 0.25], [0.5, 0.5, 0.8, 0.3], [0.5, 0.5, 0.35, 0.82], [0.5, 0.5, 0.78, 0.75], [0.2, 0.25, 0.12, 0.55], [0.8, 0.3, 0.9, 0.12],
  ];
  const shown = Math.min(lines.length, 1 + Math.round((cracks / Math.max(1, crossings - 1)) * (lines.length - 1)));
  ctx.strokeStyle = cracks >= crossings - 1 ? "#c1121f" : "rgba(29,53,87,0.85)";
  ctx.lineWidth = Math.max(1, tile * (cracks > 0 ? 0.05 : 0.03));
  ctx.beginPath();
  for (const [ax, ay, bx, by] of lines.slice(0, shown)) {
    ctx.moveTo(x + ax * tile, y + ay * tile);
    ctx.lineTo(x + bx * tile, y + by * tile);
  }
  ctx.stroke();
}

// ── Drawing helpers (4 Dec 2026: richer graphics; reads world state only, deterministic per tick) ─────────

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** "#rrggbb" → rgba with alpha; other colour strings are returned as they are. */
export function withAlpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Lighten (amount > 0) or darken (amount < 0) a "#rrggbb" colour. */
export function shade(color: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  const f = (c: number) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount));
  const hex = (c: number) => f(c).toString(16).padStart(2, "0");
  return `#${hex((n >> 16) & 255)}${hex((n >> 8) & 255)}${hex(n & 255)}`;
}

function halo(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, a: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, withAlpha(color, a));
  g.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawBackground(ctx: CanvasRenderingContext2D, w: World, tile: number, pal: (typeof PALETTES)[keyof typeof PALETTES]): void {
  const W = w.width * tile, H = w.height * tile;
  ctx.fillStyle = pal.background;
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W / 2, H * 0.45, tile, W / 2, H / 2, Math.max(W, H) * 0.75);
  // Subtle: holes in the floor must stay clearly dark, they are what players avoid.
  g.addColorStop(0, withAlpha(pal.edge, 0.1));
  g.addColorStop(1, "rgba(0,0,0,0.45)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // a few slow specks for depth (stars, embers, snow, fireflies, sprinkles)
  const speck = { neon: "#a5b4fc", lava: "#ffb703", ice: "#ffffff", forest: "#d9f99d", candy: "#ffffff" }[w.spec.arena.theme];
  for (let k = 0; k < 24; k++) {
    const sx = ((k * 97) % 100) / 100 * W;
    const drift = w.spec.arena.theme === "lava" ? -1 : w.spec.arena.theme === "ice" ? 1 : 0;
    const sy = ((((k * 53) % 100) / 100 * H + drift * w.tick * 0.25 * (0.5 + (k % 3) * 0.3)) % H + H) % H;
    ctx.fillStyle = withAlpha(speck, 0.12 + 0.18 * (0.5 + 0.5 * Math.sin(w.tick / 20 + k)));
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(1, tile * 0.04 * (1 + (k % 3))), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Small theme details on a tile, chosen per tile so the floor looks less flat. Deterministic. */
function drawTileDetail(ctx: CanvasRenderingContext2D, theme: string, x: number, y: number, tx: number, ty: number, ts: number, tick: number): void {
  const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
  if (h % 3 !== 0) return;
  const ox = tx + ts * (0.25 + (h % 50) / 100), oy = ty + ts * (0.3 + ((h >> 6) % 45) / 100);
  if (theme === "neon") {
    ctx.strokeStyle = `rgba(124,92,255,${0.25 + 0.2 * Math.sin(tick / 15 + h)})`;
    ctx.lineWidth = Math.max(1, ts * 0.04);
    ctx.strokeRect(tx + ts * 0.18, ty + ts * 0.18, ts * 0.64, ts * 0.64);
  } else if (theme === "lava") {
    ctx.strokeStyle = `rgba(255,120,40,${0.35 + 0.25 * Math.sin(tick / 12 + h)})`;
    ctx.lineWidth = Math.max(1, ts * 0.05);
    ctx.beginPath();
    ctx.moveTo(tx + ts * 0.2, oy);
    ctx.lineTo(ox, oy - ts * 0.12);
    ctx.lineTo(tx + ts * 0.8, oy + ts * 0.1);
    ctx.stroke();
  } else if (theme === "ice") {
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = Math.max(1, ts * 0.05);
    ctx.beginPath();
    ctx.moveTo(tx + ts * 0.2, ty + ts * 0.55);
    ctx.lineTo(tx + ts * 0.45, ty + ts * 0.3);
    ctx.stroke();
  } else if (theme === "forest") {
    ctx.fillStyle = "rgba(190,242,100,0.45)";
    for (let k = 0; k < 3; k++) ctx.fillRect(ox + (k - 1) * ts * 0.1, oy - ts * (0.05 + 0.05 * (k % 2)), Math.max(1, ts * 0.04), ts * 0.12);
  } else if (theme === "candy") {
    const cols = ["#ffffff", "#7dd3fc", "#fde047"];
    ctx.fillStyle = cols[h % 3]!;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate((h % 7) / 2);
    ctx.fillRect(-ts * 0.08, -ts * 0.025, ts * 0.16, ts * 0.05);
    ctx.restore();
  }
}

/** A small upright cabin suitcase (branded games): body with ribs, a pull handle, two wheels and a glint; it rocks gently. */
function drawSuitcase(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, tick: number): void {
  halo(ctx, x, y, r * 2, color, 0.25);
  const w = r * 1.25, h = r * 1.75, rad = r * 0.22;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(tick / 16 + x) * 0.08);
  // pull handle
  ctx.strokeStyle = shade(color, -0.45);
  ctx.lineWidth = Math.max(1, r * 0.13);
  ctx.beginPath();
  ctx.moveTo(-w * 0.22, -h / 2);
  ctx.lineTo(-w * 0.22, -h / 2 - r * 0.45);
  ctx.lineTo(w * 0.22, -h / 2 - r * 0.45);
  ctx.lineTo(w * 0.22, -h / 2);
  ctx.stroke();
  // wheels
  ctx.fillStyle = "#1f2937";
  for (const wx of [-w * 0.3, w * 0.3]) { ctx.beginPath(); ctx.arc(wx, h / 2 + r * 0.06, r * 0.13, 0, Math.PI * 2); ctx.fill(); }
  // body: darker side, then the face
  const body = (dx: number, dy: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(-w / 2 + dx, -h / 2 + dy, w, h, rad);
    ctx.fill();
  };
  body(r * 0.08, r * 0.08, shade(color, -0.35));
  body(0, 0, color);
  // ribs
  ctx.strokeStyle = shade(color, -0.2);
  ctx.lineWidth = Math.max(1, r * 0.08);
  for (const rx of [-w * 0.2, 0, w * 0.2]) { ctx.beginPath(); ctx.moveTo(rx, -h / 2 + rad); ctx.lineTo(rx, h / 2 - rad); ctx.stroke(); }
  // glint
  ctx.fillStyle = "rgba(255,255,255,0.65)";
  ctx.beginPath();
  ctx.ellipse(-w * 0.28, -h * 0.28, r * 0.1, r * 0.28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** A coin that spins (its width breathes) with a rim, a face and a glint. */
function drawCoin(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, tick: number, special: boolean): void {
  halo(ctx, x, y, r * 2, color, special ? 0.4 : 0.25);
  const sx = 0.55 + 0.45 * Math.abs(Math.cos(tick / 14 + x));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(sx, 1);
  ctx.fillStyle = shade(color, -0.3);
  ctx.beginPath();
  ctx.arc(0, r * 0.08, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = special ? "#ffffff" : shade(color, 0.45);
  ctx.lineWidth = Math.max(1, r * (special ? 0.22 : 0.14));
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.beginPath();
  ctx.ellipse(-r * 0.35, -r * 0.4, r * 0.22, r * 0.12, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** A spinning saw blade: teeth, a metal disc and a hub. */
function drawSaw(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, angle: number): void {
  halo(ctx, x, y, r * 1.6, color, 0.25);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  const teeth = 10;
  for (let k = 0; k < teeth * 2; k++) {
    const a = (k / (teeth * 2)) * Math.PI * 2;
    const rr = k % 2 === 0 ? r : r * 0.78;
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#d4d4d8";
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.lineWidth = Math.max(1, r * 0.08);
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.45, (k * 2 * Math.PI) / 3, (k * 2 * Math.PI) / 3 + 1.2);
    ctx.stroke();
  }
  ctx.fillStyle = "#3f3f46";
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Two eyes that look in a direction; angry eyebrows for enemies. */
function drawEyes(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, fx: number, fy: number, angry: boolean): void {
  const er = size * 0.22, gap = size * 0.3;
  const len = Math.hypot(fx, fy) || 1;
  const lx = (fx / len) * er * 0.4, ly = (fy / len) * er * 0.4;
  for (const side of [-1, 1]) {
    const ex = x + side * gap;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(ex, y, er, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#111827";
    ctx.beginPath();
    ctx.arc(ex + lx, y + ly, er * 0.5, 0, Math.PI * 2);
    ctx.fill();
    if (angry) {
      ctx.strokeStyle = "#111827";
      ctx.lineWidth = Math.max(1, er * 0.45);
      ctx.beginPath();
      ctx.moveTo(ex - side * er, y - er * 1.4);
      ctx.lineTo(ex + side * er * 0.2, y - er * 0.8);
      ctx.stroke();
    }
  }
}

function bigText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, alpha: number): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 ${Math.round(size)}px system-ui, sans-serif`;
  ctx.lineWidth = Math.max(3, size * 0.08);
  ctx.strokeStyle = "rgba(0,0,0,0.7)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.25;
  ctx.fillText(text, x, y);
  ctx.restore();
}

// ── Light (4 Dec 2026, "2.5D en licht"): the arena is a little darker, players, coins, shots and the centre of a
// sweeper give light, and warnings glow. Dangers stay visible: the darkness never goes above 45%, a collapsing
// tile is always lit, and players are drawn after the light, so they are never darkened. Reads world state only.

const DARKNESS: Record<string, number> = { neon: 0.45, lava: 0.36, forest: 0.34, ice: 0.16, candy: 0.14 };
let lightCanvas: HTMLCanvasElement | null = null;

function drawLight(ctx: CanvasRenderingContext2D, w: World, tile: number, pal: Palette, backdrop: boolean): void {
  if (typeof document === "undefined") return; // server or tests without a DOM: no light pass
  const W = w.width * tile, H = w.height * tile;
  const dark = (DARKNESS[w.spec.arena.theme] ?? 0.3) * (backdrop ? 0.5 : 1);
  lightCanvas ??= document.createElement("canvas");
  if (lightCanvas.width !== W || lightCanvas.height !== H) { lightCanvas.width = W; lightCanvas.height = H; }
  const l = lightCanvas.getContext("2d");
  if (!l) return;
  l.globalCompositeOperation = "source-over";
  l.clearRect(0, 0, W, H);
  // key light from the top-left: that corner a little brighter, the opposite corner darker (never above 45%)
  const amb = l.createLinearGradient(0, 0, W, H);
  amb.addColorStop(0, `rgba(4,4,18,${dark * 0.55})`);
  amb.addColorStop(1, `rgba(4,4,18,${Math.min(0.45, dark * 1.2)})`);
  l.fillStyle = amb;
  l.fillRect(0, 0, W, H);
  // cut light out of the darkness
  l.globalCompositeOperation = "destination-out";
  const flicker = 1 + Math.sin(w.tick / 11) * 0.025;
  const hole = (x: number, y: number, r: number, strength = 1) => {
    const g = l.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(0,0,0,${strength})`);
    g.addColorStop(0.55, `rgba(0,0,0,${strength * 0.6})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    l.fillStyle = g;
    l.fillRect(x - r, y - r, r * 2, r * 2);
  };
  for (const p of w.players) if (p.alive) hole(p.x * tile, p.y * tile, tile * 4 * flicker);
  for (const pk of w.pickups) hole((pk.x ?? (pk.tile % w.width) + 0.5) * tile, (pk.y ?? Math.floor(pk.tile / w.width) + 0.5) * tile, tile * 1.2, 0.8);
  if ((w.exitTile ?? -1) >= 0) hole(((w.exitTile % w.width) + 0.5) * tile, (Math.floor(w.exitTile / w.width) + 0.5) * tile, tile * 2, 1);
  for (const pr of w.projectiles) hole(pr.x * tile, pr.y * tile, tile * 1.3, 0.9);
  for (const e of w.enemies) hole(e.x * tile, e.y * tile, tile * 1.1, 0.7); // enemies are never hidden in the dark
  for (const h of w.hazards) {
    if (h.kind === "sweeper") {
      hole((w.width / 2) * tile, (w.height / 2) * tile, tile * 2.2, 0.8);
      // the whole beam lights up its path, so it is never hidden in the dark
      const sg = sweeperSegment(w, h);
      l.strokeStyle = "rgba(0,0,0,0.85)";
      l.lineCap = "round";
      l.lineWidth = tile * 1.1;
      l.beginPath();
      l.moveTo(sg.x1 * tile, sg.y1 * tile);
      l.lineTo(sg.x2 * tile, sg.y2 * tile);
      l.stroke();
    }
    else if (h.kind === "roamer") hole(h.x * tile, h.y * tile, tile * 1.1, 0.7);
    else if (h.target >= 0) hole(((h.target % w.width) + 0.5) * tile, (Math.floor(h.target / w.width) + 0.5) * tile, tile * 1.2, 1);
  }
  for (let i = 0; i < w.warning.length; i++) if (w.warning[i]) hole(((i % w.width) + 0.5) * tile, (Math.floor(i / w.width) + 0.5) * tile, tile * 0.9, 1);
  ctx.drawImage(lightCanvas, 0, 0, W, H);
  // coloured glow, added on top: players in their colour, coins golden, warnings in the warning colour
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const glow = (x: number, y: number, r: number, color: string, a: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, withAlpha(color, a));
    g.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const soft = backdrop ? 0.5 : 1;
  for (const p of w.players) if (p.alive) glow(p.x * tile, p.y * tile, tile * 1.8, pal.players[p.id]!, 0.22 * soft);
  for (const pk of w.pickups) if (pk.kind === "coin" || pk.kind === "red_coin") glow((pk.x ?? (pk.tile % w.width) + 0.5) * tile, (pk.y ?? Math.floor(pk.tile / w.width) + 0.5) * tile, tile * 0.9, pk.kind === "red_coin" ? "#ff2e63" : pal.coin, 0.22 * soft);
  for (const h of w.hazards) if (h.kind === "sweeper") glow((w.width / 2) * tile, (w.height / 2) * tile, tile * 1.6, pal.sweeper, 0.18 * soft);
  if (Math.floor(w.tick / 8) % 2 === 0) for (let i = 0; i < w.warning.length; i++) if (w.warning[i]) glow(((i % w.width) + 0.5) * tile, (Math.floor(i / w.width) + 0.5) * tile, tile * 0.8, pal.warning, 0.3 * soft);
  ctx.restore();
}

/** A soft shadow on the floor under something that floats (light from the top-left). */
function groundShadow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, tile: number): void {
  ctx.fillStyle = "rgba(0,0,0,0.32)";
  ctx.beginPath();
  ctx.ellipse(x + tile * 0.06, y + r * 0.7, r * 0.9, r * 0.32, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** The exit of an escape game: a green door with a pulsing ring around it. */
function drawExit(ctx: CanvasRenderingContext2D, x: number, y: number, tile: number, tick: number): void {
  const cx = x + tile / 2;
  const cy = y + tile / 2;
  const pulse = 0.5 + 0.5 * Math.sin(tick / 12);
  ctx.save();
  ctx.strokeStyle = `rgba(80,255,150,${0.45 + 0.45 * pulse})`;
  ctx.lineWidth = Math.max(2, tile * 0.08);
  ctx.beginPath();
  ctx.arc(cx, cy, tile * (0.55 + 0.15 * pulse), 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#1fd16b";
  ctx.strokeStyle = "#0b3d22";
  ctx.lineWidth = Math.max(1.5, tile * 0.05);
  const dw = tile * 0.5;
  const dh = tile * 0.66;
  ctx.beginPath();
  ctx.moveTo(cx - dw / 2, cy + dh / 2);
  ctx.lineTo(cx - dw / 2, cy - dh / 2 + dw / 2);
  ctx.arc(cx, cy - dh / 2 + dw / 2, dw / 2, Math.PI, 0);
  ctx.lineTo(cx + dw / 2, cy + dh / 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#0b3d22";
  ctx.beginPath();
  ctx.arc(cx + dw * 0.22, cy + dh * 0.08, Math.max(1, tile * 0.04), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
