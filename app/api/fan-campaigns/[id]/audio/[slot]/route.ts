import { requireTester } from "@/server/alpha/guard";
import { fanPagesEnabled, fanStore, MAX_FILE_BYTES } from "@/server/fan/store";
import { fanErrorResponse } from "@/server/fan/http";

/** PUT /api/fan-campaigns/:id/audio/:slot → one audio file (raw body, at most 9 MB), recognised by its first bytes. */
export async function PUT(request: Request, ctx: { params: Promise<{ id: string; slot: string }> }) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  if (!fanPagesEnabled()) return fanErrorResponse("disabled");
  const { id, slot } = await ctx.params;
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_FILE_BYTES) return fanErrorResponse("too_big");
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FILE_BYTES) { await reader.cancel().catch(() => {}); return fanErrorResponse("too_big"); }
      chunks.push(value);
    }
  }
  const m = fanStore().putAudio(auth.tid, id, slot, new Uint8Array(Buffer.concat(chunks)));
  if (typeof m === "string") return fanErrorResponse(m);
  return Response.json({ ok: true, files: Object.keys(m.files) }, { headers: { "Cache-Control": "no-store" } });
}
