import type { GameSpec } from "@/spec/schema";
import { locallyValidSpec } from "@/pipeline/local-check";
import { t } from "@/i18n/lang";

const MAX_JSON = 32000;
const MAX_CODE = 16000;

export async function shareCode(spec: GameSpec): Promise<string> {
  const valid = locallyValidSpec(spec);
  if (!valid) throw new Error(t("Deze game kan niet gedeeld worden.", "This game can't be shared."));
  const json = JSON.stringify(valid);
  if (json.length > MAX_JSON) throw new Error(t("Deze game is te groot om te delen.", "This game is too big to share."));
  const encoded = new TextEncoder().encode(json);
  const stream = new ReadableStream<BufferSource>({
    start(controller) { controller.enqueue(encoded); controller.close(); },
  }).pipeThrough(new CompressionStream("gzip"));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const code = btoa(Array.from(compressed, byte => String.fromCharCode(byte)).join(""))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (code.length > MAX_CODE) throw new Error(t("Deze game is te groot om te delen.", "This game is too big to share."));
  return code;
}

export async function gameFromCode(code: string): Promise<GameSpec | null> {
  if (!/^[A-Za-z0-9_-]+$/.test(code) || code.length > MAX_CODE) return null;
  try {
    const raw = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(raw, char => char.charCodeAt(0));
    const stream = new ReadableStream<BufferSource>({
      start(controller) { controller.enqueue(bytes); controller.close(); },
    }).pipeThrough(new DecompressionStream("gzip"));
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_JSON) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const combined = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { combined.set(chunk, offset); offset += chunk.length; }
    return locallyValidSpec(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(combined)));
  } catch { return null; }
}
