import { requireTester } from "@/server/alpha/guard";
import { fanPagesEnabled, fanStore, MAX_IMAGE_BYTES } from "@/server/fan/store";
import { fanErrorResponse, readUploadCapped } from "@/server/fan/http";

/** PUT /api/fan-campaigns/:id/image → the photographer's photo (raw body, at most 4 MB; JPEG, PNG or WebP by its first bytes). */
export async function PUT(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const { id } = await ctx.params;
  const body = await readUploadCapped(request, MAX_IMAGE_BYTES);
  if (body === "too_big") return fanErrorResponse("too_big");
  const m = fanStore().putImage(auth.tid, id, body);
  if (typeof m === "string") return fanErrorResponse(m);
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
