import { requireTester } from "@/server/alpha/guard";
import { libraryAudio, libraryEntry } from "@/music-engine/library";

/** GET /api/music-engine/library/:id → the pack audio (FLAC or WAV), for testers. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const entry = /^[a-z0-9-]{2,40}$/u.test(id) ? libraryEntry(id) : null;
  const audio = entry ? libraryAudio(entry) : null;
  if (!entry || !audio) return Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(new Uint8Array(audio), {
    headers: {
      "Content-Type": entry.format === "flac" ? "audio/flac" : "audio/wav",
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
