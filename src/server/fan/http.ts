import "server-only";
import type { FanError } from "./store";

const STATUS: Record<FanError, number> = { disabled: 404, invalid: 400, rights: 400, too_many: 409, full: 507, not_found: 404, too_big: 413, not_audio: 415, not_image: 415, forbidden: 403 };

export function fanErrorResponse(error: FanError): Response {
  return Response.json({ ok: false, error }, { status: STATUS[error], headers: { "Cache-Control": "no-store" } });
}

/** A raw upload body, read in pieces and stopped as soon as it passes `max` bytes ("too_big"). */
export async function readUploadCapped(request: Request, max: number): Promise<Uint8Array | "too_big"> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return "too_big";
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) { await reader.cancel().catch(() => {}); return "too_big"; }
      chunks.push(value);
    }
  }
  return new Uint8Array(Buffer.concat(chunks));
}
