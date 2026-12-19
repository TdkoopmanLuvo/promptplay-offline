import { z } from "zod";
import { AiGameSpecSchema } from "@/spec/schema";

/**
 * The AI interpreter's response envelope. The spec is the only thing the
 * engine runs; the rest is shown to the user (and is itself safety-scanned).
 */

export const LIMITS_ENVELOPE = { summary: 300, item: 160, items: 6, changedPaths: 20 } as const;

const UnsupportedItemSchema = z.object({
  request: z.string().max(LIMITS_ENVELOPE.item),
  substitution: z.string().max(LIMITS_ENVELOPE.item).nullable(),
});

const envelopeShape = {
  declined: z.boolean(),
  declineReason: z.string().max(200).nullable(),
  summary: z.string().max(LIMITS_ENVELOPE.summary),
  assumptions: z.array(z.string().max(LIMITS_ENVELOPE.item)).max(LIMITS_ENVELOPE.items),
  unsupported: z.array(UnsupportedItemSchema).max(LIMITS_ENVELOPE.items),
  changedPaths: z.array(z.string().max(80)).max(LIMITS_ENVELOPE.changedPaths),
};

/** Full envelope, used to derive the structured-output JSON Schema. */
export const EnvelopeSchema = z.object({ ...envelopeShape, spec: AiGameSpecSchema.nullable() });

/** Envelope with the spec left unvalidated, so spec problems become precise repair feedback. */
export const LooseEnvelopeSchema = z.object({ ...envelopeShape, spec: z.unknown() });

export type Envelope = z.infer<typeof EnvelopeSchema>;
export type LooseEnvelope = z.infer<typeof LooseEnvelopeSchema>;
export type UnsupportedItem = z.infer<typeof UnsupportedItemSchema>;

/** User-visible AI-authored text, which must pass the text safety pipeline too. */
export function envelopeTexts(e: LooseEnvelope): { path: string; value: string }[] {
  const out = [{ path: "envelope.summary", value: e.summary }];
  e.assumptions.forEach((a, i) => out.push({ path: `envelope.assumptions.${i}`, value: a }));
  e.unsupported.forEach((u, i) => {
    out.push({ path: `envelope.unsupported.${i}.request`, value: u.request });
    if (u.substitution) out.push({ path: `envelope.unsupported.${i}.substitution`, value: u.substitution });
  });
  if (e.declineReason) out.push({ path: "envelope.declineReason", value: e.declineReason });
  return out;
}
