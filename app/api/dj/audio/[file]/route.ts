import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { HOUSE_TRACKS } from "@/music/dj-catalog";
import { requireTester } from "@/server/alpha/guard";

/**
 * GET /api/dj/audio/<id>.<m4a|webm>  → a PromptPlay master (audio file) for the AI-DJ.
 * GET /api/dj/audio/manifest.json     → which masters exist, with length and size.
 *
 * The masters are rendered once from PromptPlay's own recipes (scripts/dj-catalog-render.mjs) and live
 * outside the code, in PROMPTPLAY_DJ_AUDIO_DIR (read-only mount). Only names from the house collection
 * are served; nothing else on disk can be reached. Same access as the rest of the app (tester session).
 */
const DIR = () => process.env.PROMPTPLAY_DJ_AUDIO_DIR || "/dj-audio";
const IDS = new Set(HOUSE_TRACKS.map((t) => t.id));
const TYPES: Record<string, string> = { m4a: "audio/mp4", webm: "audio/webm" };

export async function GET(request: Request, ctx: { params: Promise<{ file: string }> }): Promise<Response> {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const { file } = await ctx.params;
  if (file === "manifest.json") {
    try {
      const body = await readFile(path.join(DIR(), "manifest.json"), "utf8");
      return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "private, no-cache" } });
    } catch {
      return Response.json({ error: "no_masters" }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
  }
  const m = /^(h\d{2})\.(m4a|webm)$/.exec(file);
  if (!m || !IDS.has(m[1]!)) return Response.json({ error: "not_found" }, { status: 404 });
  const full = path.join(DIR(), file);
  try {
    const info = await stat(full);
    if (!info.isFile() || info.size > 20_000_000) return Response.json({ error: "not_found" }, { status: 404 });
    const data = await readFile(full);
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": TYPES[m[2]!]!, "Content-Length": String(data.length), "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
}
