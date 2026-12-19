import type { World } from "@/engine";
import { t } from "@/i18n/lang";
import { PALETTES } from "./themes";

/**
 * Game feel ("juice") on top of drawWorld (4 Dec 2026): particles, floating score text, screen shake, a hit
 * flash, player trails and a win burst. It only READS the world (positions and the engine's feed of events),
 * so rules, randomness and replays are untouched. Its own randomness is a small local generator, so two
 * screens can differ in sparks but never in gameplay.
 */

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; gravity: number; spin?: number; square?: boolean }
interface FloatText { x: number; y: number; text: string; color: string; life: number; max: number; size: number }

const MAX_PARTICLES = 260;

export class GameFx {
  private particles: Particle[] = [];
  private texts: FloatText[] = [];
  private trails = new Map<number, { x: number; y: number }[]>();
  private lastTick = -1;
  private shakeTime = 0;
  private shakePower = 0;
  private flash = 0;
  private flashColor = "#ff2d55";
  private combo = new Map<number, { count: number; until: number }>();
  private seed = 1234567;
  private ended = false;
  private tile = 40;

  /** Reduced motion: no shake, fewer particles (respects the person's system setting). */
  constructor(private readonly reducedMotion = false) {}

  private rand(): number {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  }

  /** Read new engine events since the last call and advance effects by dt seconds. */
  update(w: World, tile: number, dt: number): void {
    const pal = PALETTES[w.spec.arena.theme];
    this.tile = tile;
    if (w.tick < this.lastTick) this.reset(); // a new round started in the same view
    for (const f of w.feed) {
      if (f.tick <= this.lastTick) continue;
      const p = f.playerId !== undefined ? w.players[f.playerId] : undefined;
      const px = p ? p.x * tile : (w.width * tile) / 2;
      const py = p ? p.y * tile : (w.height * tile) / 2;
      const color = p ? pal.players[p.id]! : "#ffffff";
      if (f.kind === "pickup") {
        const what = /rode|red/i.test(f.message) ? "red" : /munt|coin/i.test(f.message) ? "coin" : /snelheid|speed/i.test(f.message) ? "speed" : "shield";
        if (what === "speed" || what === "shield") {
          const c2 = what === "speed" ? pal.speed : pal.shield;
          this.ring(px, py, c2);
          this.text(px, py - tile * 0.5, what === "speed" ? "BOOST!" : t("SCHILD!", "SHIELD!"), c2, tile * 0.5);
          continue;
        }
        const big = what === "red";
        const c = this.combo.get(f.playerId ?? -1);
        const count = c && c.until >= f.tick ? c.count + 1 : 1;
        this.combo.set(f.playerId ?? -1, { count, until: f.tick + 90 });
        this.burst(px, py, big ? 26 : 14, big ? "#ff2e63" : pal.coin, tile * (big ? 5 : 3.5), 0.55, tile * 0.09);
        this.text(px, py - tile * 0.5, big ? "+5" : "+1", big ? "#ff6b8b" : pal.coin, tile * (big ? 0.75 : 0.55));
        if (count >= 3) this.text(px, py - tile * 1.15, `COMBO ×${count}`, "#ffffff", tile * 0.5);
      } else if (f.kind === "life_lost") {
        this.burst(px, py, 22, "#ff2d55", tile * 5, 0.6, tile * 0.1);
        this.shake(0.35, tile * 0.22);
        this.flashOnce("#ff2d55", 0.35);
      } else if (f.kind === "eliminated") {
        this.burst(px, py, 40, color, tile * 7, 0.9, tile * 0.13, true);
        this.ring(px, py, color);
        this.shake(0.5, tile * 0.35);
        this.flashOnce("#ffffff", 0.25);
      } else if (f.kind === "shield") {
        this.ring(px, py, pal.shield);
        this.burst(px, py, 16, pal.shield, tile * 4, 0.5, tile * 0.08);
      } else if (f.kind === "defeat") {
        this.burst(px, py, 20, "#ffe66d", tile * 5, 0.6, tile * 0.1, true);
        this.text(px, py - tile * 0.5, "KO!", "#ffe66d", tile * 0.65);
        this.shake(0.2, tile * 0.12);
      } else if (f.kind === "event") {
        this.shake(0.25, tile * 0.12);
      }
    }
    this.lastTick = w.tick;

    // Win burst: confetti over the whole arena, once.
    if (w.phase === "ended" && !this.ended) {
      this.ended = true;
      const winners = w.result?.winners ?? [];
      const cols = winners.length ? winners.map((id) => pal.players[id]!) : ["#ffffff"];
      for (let k = 0; k < (this.reducedMotion ? 30 : 110); k++) {
        const x = this.rand() * w.width * tile;
        this.particles.push({ x, y: -10 - this.rand() * w.height * tile * 0.4, vx: (this.rand() - 0.5) * tile * 2, vy: tile * (2 + this.rand() * 3), life: 2.6, max: 2.6, size: tile * (0.1 + this.rand() * 0.1), color: k % 4 === 0 ? "#ffd60a" : cols[k % cols.length]!, gravity: tile * 2, spin: this.rand() * 6, square: true });
      }
    }

    // Trails: recent positions of moving players.
    for (const p of w.players) {
      if (!p.alive) { this.trails.delete(p.id); continue; }
      const t = this.trails.get(p.id) ?? [];
      const last = t[t.length - 1];
      if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 0.04) t.push({ x: p.x, y: p.y });
      if (t.length > 10) t.shift();
      this.trails.set(p.id, t);
    }

    for (const q of this.particles) {
      q.life -= dt;
      q.vy += q.gravity * dt;
      q.vx *= 1 - Math.min(1, dt * 2.2);
      q.vy *= q.gravity ? 1 : 1 - Math.min(1, dt * 2.2);
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      if (q.spin) q.spin += dt * 8;
    }
    this.particles = this.particles.filter((q) => q.life > 0);
    for (const t of this.texts) { t.life -= dt; t.y -= tile * 1.2 * dt; }
    this.texts = this.texts.filter((t) => t.life > 0);
    this.shakeTime = Math.max(0, this.shakeTime - dt);
    this.flash = Math.max(0, this.flash - dt * 2.5);
  }

  /** Canvas offset for screen shake (0,0 when calm or with reduced motion). */
  offset(): { x: number; y: number } {
    if (this.reducedMotion || this.shakeTime <= 0) return { x: 0, y: 0 };
    const p = this.shakePower * (this.shakeTime / 0.5);
    return { x: (this.rand() - 0.5) * 2 * p, y: (this.rand() - 0.5) * 2 * p };
  }

  /** Under the players: soft trails (pass as drawWorld's beforePlayers). */
  drawTrails(ctx: CanvasRenderingContext2D, w: World, tile: number): void {
    const pal = PALETTES[w.spec.arena.theme];
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const [id, t] of this.trails) {
      for (let k = 0; k < t.length - 1; k++) {
        const a = (k + 1) / t.length;
        ctx.fillStyle = withAlpha(pal.players[id] ?? "#ffffff", 0.16 * a);
        ctx.beginPath();
        ctx.arc(t[k]!.x * tile, t[k]!.y * tile, tile * 0.32 * a, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** On top of everything: particles, floating text and the hit flash. */
  drawOver(ctx: CanvasRenderingContext2D, w: World, tile: number): void {
    ctx.save();
    for (const q of this.particles) {
      const a = Math.min(1, q.life / (q.max * 0.6));
      ctx.globalAlpha = a;
      ctx.fillStyle = q.color;
      if (q.square) {
        ctx.save();
        ctx.translate(q.x, q.y);
        ctx.rotate(q.spin ?? 0);
        ctx.fillRect(-q.size, -q.size * 0.5, q.size * 2, q.size);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.size * (0.4 + 0.6 * a), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const t of this.texts) {
      const a = Math.min(1, t.life / (t.max * 0.5));
      const pop = 1 + 0.35 * Math.max(0, 1 - (t.max - t.life) / 0.15);
      ctx.globalAlpha = a;
      ctx.font = `900 ${Math.round(t.size * pop)}px system-ui, sans-serif`;
      ctx.lineWidth = Math.max(2, t.size * 0.18);
      ctx.strokeStyle = "rgba(0,0,0,0.75)";
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
    if (this.flash > 0) {
      ctx.fillStyle = withAlpha(this.flashColor, this.flash);
      ctx.fillRect(0, 0, w.width * tile, w.height * tile);
    }
    ctx.restore();
  }

  private reset(): void {
    this.particles = [];
    this.texts = [];
    this.trails.clear();
    this.combo.clear();
    this.shakeTime = 0;
    this.flash = 0;
    this.ended = false;
    this.lastTick = -1;
  }

  private burst(x: number, y: number, n: number, color: string, speed: number, life: number, size: number, sparks = false): void {
    const count = this.reducedMotion ? Math.ceil(n / 3) : n;
    for (let k = 0; k < count && this.particles.length < MAX_PARTICLES; k++) {
      const a = this.rand() * Math.PI * 2;
      const s = speed * (0.35 + this.rand() * 0.65);
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: life * (0.6 + this.rand() * 0.6), max: life, size: size * (0.6 + this.rand() * 0.8), color: sparks && k % 3 === 0 ? "#ffffff" : color, gravity: 0 });
    }
  }

  private ring(x: number, y: number, color: string): void {
    const n = this.reducedMotion ? 8 : 24;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      this.particles.push({ x, y, vx: Math.cos(a) * this.tile * 5.5, vy: Math.sin(a) * this.tile * 5.5, life: 0.45, max: 0.45, size: this.tile * 0.07, color, gravity: 0 });
    }
  }

  private text(x: number, y: number, text: string, color: string, size: number): void {
    this.texts.push({ x, y, text, color, life: 0.9, max: 0.9, size });
    if (this.texts.length > 12) this.texts.shift();
  }

  private shake(time: number, power: number): void {
    this.shakeTime = Math.max(this.shakeTime, time);
    this.shakePower = Math.max(this.shakeTime > 0 ? this.shakePower : 0, power);
  }

  private flashOnce(color: string, strength: number): void {
    this.flashColor = color;
    this.flash = Math.max(this.flash, strength);
  }
}

function withAlpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
