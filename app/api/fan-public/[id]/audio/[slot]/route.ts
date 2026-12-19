import { fanPagesEnabled, fanStore } from "@/server/fan/store";
import { fanErrorResponse } from "@/server/fan/http";

/** GET /api/fan-public/:id/audio/:slot?v=<bytes> → the artist's audio, streamed; cached for good per version. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string; slot: string }> }) {
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const { id, slot } = await ctx.params;
  const a = fanStore().audio(id, slot);
  if (!a) return fanErrorResponse("not_found");
  return new Response(a.stream, {
    headers: {
      "Content-Type": a.type,
      "Content-Length": String(a.bytes),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
