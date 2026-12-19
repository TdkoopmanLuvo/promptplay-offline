import { z } from "zod";
import { requireTester } from "@/server/alpha/guard";
import { readBodyCapped } from "@/server/alpha/body";
import { parseSong } from "@/music/song";
import { parseMusic } from "@/music/settings";
import { adaptiveBarsFor, AudioJobInputSchema, REPAINT_CHANGES, specForGameMusic, specFromSong } from "@/music-engine/contract";
import { engineStatus, musicQueue, NO_STORE } from "@/music-engine/server";
import { langRoute } from "@/i18n/server";

/**
 * POST /api/music-engine/jobs
 *   { kind: "song", song }                                  → a new AI recording of this composer song
 *   { kind: "repaint", sourceId, start, end, change }       → only that part of an earlier recording made again
 *   { kind: "adaptive", music }                             → a game soundtrack in three intensity layers (one loop)
 * → { ok, id, position } | { ok: false, message }
 *
 * The song is the structured composer song (style, tempo, key, sections, levels): no free text reaches a model.
 */
const BodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("song"), song: z.unknown() }).strict(),
  z.object({ kind: z.literal("adaptive"), music: z.unknown() }).strict(),
  z.object({ kind: z.literal("repaint"), sourceId: z.string().regex(/^[a-f0-9]{24}$/u), start: z.number(), end: z.number(), change: z.enum(REPAINT_CHANGES) }).strict(),
]);

const MESSAGES = {
  off: "AI-audio staat hier niet aan.",
  tester_day: "Je hebt vandaag het maximum aan AI-opnames gemaakt. Je nummer zelf werkt gewoon; probeer het morgen opnieuw.",
  queue_full: "Er staan al genoeg AI-opnames in de wachtrij. Probeer het over een paar minuten opnieuw.",
  source_missing: "De opname om aan te passen is niet meer beschikbaar. Maak eerst een nieuwe AI-opname.",
  invalid: "Dit nummer kan niet als AI-opname gemaakt worden.",
} as const;

async function handlePOST(request: Request) {
  const auth = requireTester(request);
  if (!auth.ok) return auth.response;
  const status = engineStatus();
  if (!status.enabled) return Response.json({ ok: false, message: MESSAGES.off }, { status: 503, headers: NO_STORE });
  const text = await readBodyCapped(request, 8_000);
  if (text === null) return Response.json({ error: "too_large" }, { status: 413 });
  let body: z.infer<typeof BodySchema>;
  try { body = BodySchema.parse(JSON.parse(text)); } catch { return Response.json({ ok: false, message: MESSAGES.invalid }, { status: 400, headers: NO_STORE }); }
  const queue = musicQueue();
  let parsed;
  let sourceId: string | undefined;
  if (body.kind === "song") {
    const song = parseSong(body.song);
    if (!song) return Response.json({ ok: false, message: MESSAGES.invalid }, { status: 400, headers: NO_STORE });
    parsed = AudioJobInputSchema.safeParse({ kind: "song", spec: specFromSong(song) });
  } else if (body.kind === "adaptive") {
    const music = parseMusic(body.music);
    if (!music) return Response.json({ ok: false, message: MESSAGES.invalid }, { status: 400, headers: NO_STORE });
    const bars = adaptiveBarsFor(music.bpm);
    parsed = AudioJobInputSchema.safeParse({ kind: "adaptive", spec: specForGameMusic(music, bars), bars });
  } else {
    const source = queue.get(body.sourceId, auth.tid);
    if (!source || source.state !== "done") return Response.json({ ok: false, message: MESSAGES.source_missing }, { status: 404, headers: NO_STORE });
    sourceId = source.id;
    parsed = AudioJobInputSchema.safeParse({ kind: "repaint", spec: source.input.spec, start: body.start, end: body.end, change: body.change });
  }
  if (!parsed.success) return Response.json({ ok: false, message: MESSAGES.invalid }, { status: 400, headers: NO_STORE });
  const r = queue.create(auth.tid, parsed.data, sourceId);
  if (!r.ok) return Response.json({ ok: false, message: MESSAGES[r.reason] }, { status: 429, headers: NO_STORE });
  console.info(`[promptplay] music-engine job ${parsed.data.kind} ${Math.round(parsed.data.spec.seconds)}s`);
  return Response.json({ ok: true, id: r.job.id, position: queue.position(r.job.id), label: status.label }, { headers: NO_STORE });
}

export const POST = langRoute(handlePOST);
