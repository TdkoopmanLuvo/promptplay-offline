import { fanPagesEnabled, fanStore } from "@/server/fan/store";
import { fanErrorResponse } from "@/server/fan/http";

/** GET /api/fan-public/:id/image?v=<bytes> → the photographer's photo, streamed; cached for good per version. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const { id } = await ctx.params;
  const img = fanStore().image(id);
  if (!img) return fanErrorResponse("not_found");
  return new Response(img.stream, {
    headers: {
      "Content-Type": img.type,
      "Content-Length": String(img.bytes),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
