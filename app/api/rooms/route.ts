import { NextRequest, NextResponse } from "next/server";
import { fanPagesEnabled, requireTester } from "@/server/alpha/guard";
import { createRoom, joinRoom, RoomError, roomMusicFor, roomMusicPackSource, setRoomMusic, setRoomMusicPack, startRoom, tickRoom, voteRush } from "@/server/multiplayer/rooms";
import { encodeMusic } from "@/music/settings";
import { engineStatus, musicQueue } from "@/music-engine/server";
import { libraryAudio, libraryEntry, libraryMatches } from "@/music-engine/library";
import { langRoute } from "@/i18n/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

async function handlePOST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (origin) {
    let allowed = false;
    try { allowed = Boolean(host && new URL(origin).host === host); } catch { /* Reject malformed origins. */ }
    if (!allowed) return NextResponse.json({ error: "forbidden" }, { status: 403, headers });
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) return NextResponse.json({ error: "invalid_request" }, { status: 400, headers });
  let data: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 40_000) throw new Error("too large");
    data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("invalid");
  } catch { return NextResponse.json({ error: "invalid_request" }, { status: 400, headers }); }
  // Closed access: only signed-in testers start a room or choose its music, also when the proxy is bypassed.
  // With fan pages on (10 Dec 2026), friends join through the invite link without a code: they need the room's
  // 128-bit id and then play with the member token the server gives them. There is no chat or free text in a room.
  const guest = fanPagesEnabled() && ["join", "start", "tick", "vote_rush", "music_pack"].includes(String(data.action));
  const auth = guest ? ({ ok: true, tid: "guest", session: null } as const) : requireTester(request);
  if (!auth.ok) return auth.response;
  try {
    switch (data.action) {
      case "create": return NextResponse.json(data.spec === undefined ? createRoom(undefined, data.music ?? null) : createRoom(data.spec, data.music ?? null), { headers });
      case "set_music": return NextResponse.json(setRoomMusic(String(data.roomId ?? ""), String(data.token ?? ""), data.music ?? null), { headers });
      case "join": return NextResponse.json(joinRoom(String(data.roomId ?? ""), data.token ? String(data.token) : undefined), { headers });
      case "start": return NextResponse.json(startRoom(String(data.roomId ?? ""), String(data.token ?? "")), { headers });
      case "tick": return NextResponse.json(tickRoom(String(data.roomId ?? ""), String(data.token ?? ""), data.input), { headers });
      case "vote_rush": return NextResponse.json(voteRush(String(data.roomId ?? ""), String(data.token ?? "")), { headers });
      case "set_music_pack": {
        // The maker shares an adaptive AI soundtrack: only their own finished pack, made for the room's music.
        const roomId = String(data.roomId ?? ""), secret = String(data.token ?? "");
        if (data.jobId === null) return NextResponse.json(setRoomMusicPack(roomId, secret, null), { headers });
        const status = engineStatus();
        if (!status.enabled) throw new RoomError("unsupported");
        const music = roomMusicFor(roomId, secret);
        if (data.libraryId !== undefined) {
          // A ready-made pack from the library, made for exactly the room's music.
          const entry = libraryEntry(String(data.libraryId));
          if (!music || !entry || !libraryMatches(entry, music)) throw new RoomError("unsupported");
          const p = entry.pack;
          return NextResponse.json(setRoomMusicPack(roomId, secret, { libraryId: entry.id, code: encodeMusic(music), layerFrames: p.layerFrames, rate: p.rate, bpm: p.bpm, bars: p.bars, label: status.label, ...(p.accents ? { accents: p.accents } : {}) }), { headers });
        }
        const jobId = String(data.jobId ?? "");
        const job = /^[a-f0-9]{24}$/u.test(jobId) ? musicQueue().get(jobId, auth.tid) : null;
        const pack = job?.report?.pack;
        if (!music || !job || job.state !== "done" || job.input.kind !== "adaptive" || !pack) throw new RoomError("unsupported");
        const spec = job.input.spec;
        if (spec.style !== music.style || spec.bpm !== music.bpm || spec.seed !== music.seed >>> 0 || spec.root !== music.root) throw new RoomError("unsupported");
        return NextResponse.json(setRoomMusicPack(roomId, secret, { jobId, code: encodeMusic(music), layerFrames: pack.layerFrames, bpm: pack.bpm, bars: pack.bars, rate: pack.rate, label: status.label, ...(pack.accents ? { accents: pack.accents } : {}) }), { headers });
      }
      case "music_pack": {
        // Any member: the shared pack's audio (WAV), through the room, so the job id never leaves the server.
        const source = roomMusicPackSource(String(data.roomId ?? ""), String(data.token ?? ""));
        const entry = "libraryId" in source ? libraryEntry(source.libraryId) : null;
        const audio = "jobId" in source ? musicQueue().sharedAudio(source.jobId) : entry ? libraryAudio(entry) : null;
        if (!audio) throw new RoomError("not_found");
        return new NextResponse(new Uint8Array(audio), { headers: { ...headers, "Content-Type": entry?.format === "flac" ? "audio/flac" : "audio/wav", "X-Content-Type-Options": "nosniff" } });
      }
      default: return NextResponse.json({ error: "invalid_request" }, { status: 400, headers });
    }
  } catch (error) {
    const kind = error instanceof RoomError ? error.code : "unavailable";
    const status = kind === "forbidden" ? 403 : kind === "not_found" ? 404 : kind === "capacity" ? 503 : 409;
    return NextResponse.json({ error: kind }, { status, headers });
  }
}

export const POST = langRoute(handlePOST);
