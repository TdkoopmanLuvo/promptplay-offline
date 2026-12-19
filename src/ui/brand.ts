import type { Palette } from "@/render/themes";

/**
 * The artist's own colour in their fan game (4 Dec 2026): taken from the cover (or photo) on the artist's device,
 * or picked by hand. The floor, edges and background are tinted with it; players, coins and hazards keep their
 * own colours so the game stays readable.
 */

const HEX = /^#[0-9a-f]{6}$/i;
export const isBrandColor = (c: unknown): c is string => typeof c === "string" && HEX.test(c);

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function hex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("")}`;
}
/** Mix a towards b by k (0 = a, 1 = b). */
export function mix(a: string, b: string, k: number): string {
  const A = rgb(a), B = rgb(b);
  return hex([A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k]);
}

/** A dark, readable arena in the artist's colour. */
export function brandPalette(base: Palette, color: string): Palette {
  if (!isBrandColor(color)) return base;
  return {
    ...base,
    background: mix(color, "#05050a", 0.86),
    tile: mix(color, "#0b0b14", 0.62),
    tileAlt: mix(color, "#0b0b14", 0.55),
    edge: mix(color, "#000000", 0.35),
    sweeper: mix(color, "#ffffff", 0.45),
  };
}

/**
 * The most striking colour in an image: pixels are sampled on a small canvas, near-grey, near-black and
 * near-white pixels are skipped, and the most common saturated hue wins. Falls back to indigo.
 */
export function dominantColor(img: CanvasImageSource, w: number, h: number): string {
  const size = 48;
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx || !w || !h) return "#6366f1";
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  const buckets = new Map<number, { weight: number; count: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (max < 50 || sat < 0.28) continue;
    let hue: number;
    if (max === r) hue = ((g - b) / (max - min)) % 6;
    else if (max === g) hue = (b - r) / (max - min) + 2;
    else hue = (r - g) / (max - min) + 4;
    const key = Math.floor(((hue * 60 + 360) % 360) / 20);
    const e = buckets.get(key) ?? { weight: 0, count: 0, r: 0, g: 0, b: 0 };
    e.weight += 1 + sat; e.count += 1; e.r += r; e.g += g; e.b += b;
    buckets.set(key, e);
  }
  let best: { weight: number; count: number; r: number; g: number; b: number } | null = null;
  for (const e of buckets.values()) if (!best || e.weight > best.weight) best = e;
  if (!best || best.count < 8) return "#6366f1";
  return hex([best.r / best.count, best.g / best.count, best.b / best.count]);
}

/** dominantColor for a File (cover chosen on the artist's device). */
export async function dominantColorOfFile(file: File): Promise<string> {
  try {
    const bmp = await createImageBitmap(file);
    const c = dominantColor(bmp, bmp.width, bmp.height);
    bmp.close();
    return c;
  } catch {
    return "#6366f1";
  }
}
