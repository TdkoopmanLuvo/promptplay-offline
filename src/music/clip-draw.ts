import { deriveSeed } from "@/engine/rng";
import { FORMAT_SIZE, THEME_COLORS, type Clip, type ClipFrame } from "./clip";
import { SECTION_LABEL } from "./song";

/**
 * Draws one frame of a music video on a 2D canvas. Deterministic: the same clip, seed and frame give the
 * same picture. Only shapes, colours, the maker's own text and (optionally) their own photo: no model
 * makes the picture.
 */

/** A source the canvas can draw (a decoded photo), with its size. */
export interface ClipImage { source: CanvasImageSource; width: number; height: number }

const rand = (seed: number, i: number) => (deriveSeed(seed, i) % 10_000) / 10_000;

function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

export function drawClipFrame(ctx: CanvasRenderingContext2D, clip: Clip, f: ClipFrame, seed: number, image?: ClipImage | null): void {
  const { width: w, height: h } = FORMAT_SIZE[clip.format];
  const [top, bottom, a1, a2, text] = THEME_COLORS[clip.theme];
  const s = Math.min(w, h);
  const energy = 0.35 + 0.65 * f.glow;

  // Background.
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, top);
  bg.addColorStop(1, bottom);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // The maker's own photo, gently zooming on the kick, darkened so shapes and text stay readable.
  if (image && image.width > 0 && image.height > 0) {
    const zoom = 1.04 + 0.03 * f.kick + 0.04 * f.progress;
    const scale = Math.max(w / image.width, h / image.height) * zoom;
    const dw = image.width * scale, dh = image.height * scale;
    ctx.drawImage(image.source, (w - dw) / 2, (h - dh) / 2, dw, dh);
    ctx.fillStyle = `rgba(0,0,0,${(0.45 - 0.15 * f.glow).toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);
  }

  // A soft glow in the middle that breathes with the bass.
  const cx = w / 2, cy = clip.format === "16:9" ? h * 0.5 : h * 0.46;
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * (0.45 + 0.12 * f.bass));
  glow.addColorStop(0, alpha(a1, 0.28 * energy + 0.2 * f.kick));
  glow.addColorStop(1, alpha(a1, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  ctx.globalCompositeOperation = "lighter";
  switch (clip.visual) {
    case "bars": {
      const n = 24;
      const bw = w / n;
      const base = clip.format === "16:9" ? h * 0.82 : h * 0.72;
      for (let i = 0; i < n; i++) {
        const band = i / (n - 1); // low → high
        const drive = band < 0.33 ? Math.max(f.kick, f.bass) : band < 0.66 ? Math.max(f.snare, f.bass * 0.6) : Math.max(f.lead, f.snare * 0.5);
        const wobble = 0.5 + 0.5 * Math.sin(f.t * (2 + rand(seed, i) * 3) + i);
        const bh = s * (0.06 + 0.5 * energy * (0.35 * wobble + 0.65 * drive));
        ctx.fillStyle = alpha(i % 2 ? a2 : a1, 0.55 + 0.45 * drive);
        ctx.fillRect(i * bw + bw * 0.15, base - bh, bw * 0.7, bh);
        ctx.fillStyle = alpha(i % 2 ? a2 : a1, 0.18);
        ctx.fillRect(i * bw + bw * 0.15, base + 6, bw * 0.7, bh * 0.35); // reflection
      }
      break;
    }
    case "rings": {
      for (let i = 0; i < 6; i++) {
        const r = s * (0.08 + i * 0.07) * (1 + 0.18 * f.kick * (1 - i / 7)) + s * 0.02 * Math.sin(f.t * 1.5 + i);
        ctx.lineWidth = s * (0.006 + 0.012 * energy) * (i === 0 ? 1 + f.snare : 1);
        ctx.strokeStyle = alpha(i % 2 ? a2 : a1, 0.35 + 0.5 * energy - i * 0.04);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        // A dot travelling round each ring.
        const ang = f.t * (0.6 + i * 0.25) * (i % 2 ? -1 : 1) + rand(seed, i) * 6.28;
        ctx.fillStyle = alpha(text, 0.6 + 0.4 * f.lead);
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, s * 0.008 * (1 + f.kick), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "particles": {
      const n = 90;
      for (let i = 0; i < n; i++) {
        const speed = 0.02 + 0.06 * rand(seed, i * 3 + 1);
        const y = (1 - ((rand(seed, i * 3 + 2) + f.t * speed * (0.5 + energy)) % 1)) * h;
        const x = rand(seed, i * 3) * w + Math.sin(f.t + i) * s * 0.01;
        const size = s * (0.003 + 0.008 * rand(seed, i * 3 + 4)) * (1 + 1.2 * f.kick + 0.8 * f.crash);
        ctx.fillStyle = alpha(i % 3 ? a1 : a2, 0.35 + 0.5 * energy + 0.3 * f.snare);
        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "waves": {
      for (let k = 0; k < 4; k++) {
        const amp = s * (0.03 + 0.09 * energy * (0.4 + 0.6 * f.bass)) * (1 - k * 0.15);
        const y0 = cy + (k - 1.5) * s * 0.07;
        ctx.lineWidth = s * (0.005 + 0.004 * f.lead);
        ctx.strokeStyle = alpha(k % 2 ? a2 : a1, 0.5 + 0.4 * energy - k * 0.07);
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const y = y0 + Math.sin(x / (s * (0.12 + k * 0.03)) + f.t * (1.2 + k * 0.4)) * amp + Math.sin(x / (s * 0.05) - f.t * 3) * amp * 0.25 * f.kick;
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      break;
    }
  }
  ctx.globalCompositeOperation = "source-over";

  // Crash: a short flash of light.
  if (f.crash > 0.02) {
    ctx.fillStyle = alpha(a2, 0.22 * f.crash);
    ctx.fillRect(0, 0, w, h);
  }

  // The maker's text: large during the first seconds, then small at the top.
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const title = clip.title.trim();
  if (title) {
    const big = Math.max(0, Math.min(1, (4 - f.t) / 1.2));
    if (big > 0) {
      const size = Math.round(s * 0.1 * (1 + 0.04 * f.kick));
      ctx.font = `800 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.fillStyle = alpha(text, big);
      ctx.shadowColor = alpha(a1, 0.8 * big);
      ctx.shadowBlur = s * 0.03;
      wrapText(ctx, title, cx, h * 0.3, w * 0.86, size * 1.15);
      ctx.shadowBlur = 0;
    }
    if (big < 1) {
      ctx.font = `700 ${Math.round(s * 0.045)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.fillStyle = alpha(text, 0.9 * (1 - big));
      ctx.fillText(title, cx, h * 0.08, w * 0.9);
    }
  }
  if (clip.showParts) {
    ctx.font = `600 ${Math.round(s * 0.035)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.fillStyle = alpha(text, 0.75);
    ctx.fillText(f.label ? `${f.label} · ${SECTION_LABEL[f.section]}` : SECTION_LABEL[f.section], cx, h * 0.9, w * 0.9);
  }

  // Thin progress line at the bottom.
  ctx.fillStyle = alpha(text, 0.18);
  ctx.fillRect(0, h - 6, w, 6);
  ctx.fillStyle = alpha(a1, 0.9);
  ctx.fillRect(0, h - 6, w * f.progress, 6);
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, line: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && cur) { lines.push(cur); cur = word; } else cur = next;
  }
  if (cur) lines.push(cur);
  const start = y - ((lines.length - 1) * line) / 2;
  lines.slice(0, 3).forEach((l, i) => ctx.fillText(l, x, start + i * line, maxWidth));
}
