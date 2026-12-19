import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createWorld, NO_INPUT, step, TICK_HZ, type InputFrame, type World } from "@/engine";
import { coinCreateEnvelope } from "@/ai/luvo/coin-create";
import { locallyValidSpec } from "@/pipeline/local-check";
import type { GameSpec } from "@/spec/schema";
import { encodeMusic, parseMusic, type MusicSettings } from "@/music/settings";

const MAX_ROOMS = 12;
const MAX_ACTIVE = 2;
const MAX_PLAYERS = 4;
const ROOM_LIFETIME_MS = 15 * 60_000;
const RESULT_LIFETIME_MS = 2 * 60_000;
const INPUT_STALE_MS = 500;
const empty = (): InputFrame => ({ ...NO_INPUT });
const id = () => randomBytes(16).toString("hex");
const token = () => randomBytes(24).toString("hex");
const matches = (a: string, b: string) => /^[a-f0-9]{48}$/.test(a) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

type Member = { token: string; input: InputFrame; updatedAt: number };
type Room = {
  id: string; spec: GameSpec; members: Member[]; world: World | null;
  createdAt: number; lastAccess: number; endedAt: number | null; timer: ReturnType<typeof setInterval> | null;
  rushVotes: Set<number>; rushActivated: boolean; roundNumber: number; wins: number[]; simplified: boolean; series: number;
  /** Music settings only (style, tempo, seed). Each device makes the sound itself; the server sends no audio. */
  music: MusicSettings | null;
  /** Server time (ms) at which the round's first bar starts: the end of the countdown. */
  musicStartAt: number | null;
  /**
   * Adaptive AI soundtrack shared with the room: a finished pack job of the maker (music-engine queue) that
   * belongs to the room's current music. Every phone fetches the same pack and plays it on the same server-time
   * grid; the shared game state (start, boost, finale, end) picks the layer, so all phones change on the same beat.
   */
  musicPack: SharedPack | null;
};
/** A shared AI pack: the maker's own finished job, or a ready-made pack from the library. */
export type SharedPack = ({ jobId: string; libraryId?: undefined } | { libraryId: string; jobId?: undefined }) & { code: string; layerFrames: number; rate?: number; bpm: number; bars: number; label: string; accents?: { fill?: number; ending?: number } };
const globalStore = globalThis as typeof globalThis & { __promptplayRooms?: Map<string, Room> };
const rooms = globalStore.__promptplayRooms ??= new Map<string, Room>();

function sweep(now = Date.now()) {
  for (const [key, room] of rooms) {
    if ((room.endedAt !== null && now - room.endedAt > RESULT_LIFETIME_MS) ||
        now - room.lastAccess > ROOM_LIFETIME_MS || now - room.createdAt > ROOM_LIFETIME_MS) {
      if (room.timer) clearInterval(room.timer);
      rooms.delete(key);
    }
  }
}

export function defaultLiveSpec(): GameSpec {
  return coinCreateEnvelope({ title: "Live Coin Race", theme: "neon", arenaSize: 12 }, { seconds: 90 }).spec;
}

/** Rounds a player has to win to become champion of the room (13 Dec 2026: something to play for). */
export const SERIES_TARGET = 3;

/**
 * The version of a game that can be played live. A simple coin game goes online as it is. A coin game with
 * extras (enemies, hazards, events, attacks, other pickups or another goal) goes online as a coin race on the same
 * arena, theme and coins, without the extras (`simplified`), so a pupil's first quick game can be played with
 * friends too. A game without coins cannot be played live yet.
 */
export function onlineSpec(input: unknown): { spec: GameSpec; simplified: boolean } | null {
  const spec = locallyValidSpec(input);
  if (!spec) return null;
  const coins = spec.pickups.filter((p) => p.kind === "coin");
  if (!coins.length) return null;
  // Every phone is a human player; the room sets the player count when a round starts (startRoom).
  const solo = spec.players.count === 1 && spec.players.controllers[0] === "human";
  const strict = solo && !spec.players.attack && !spec.enemies.length && !spec.hazards.length && !spec.events.length &&
    spec.pickups.length === 1 && spec.winCondition.type === "most_points" && spec.winCondition.source === "pickups";
  if (strict) return { spec, simplified: false };
  const wanted = "seconds" in spec.winCondition ? spec.winCondition.seconds : spec.round.maxDurationSec;
  const seconds = Math.max(30, Math.min(300, wanted, spec.round.maxDurationSec));
  const simple = locallyValidSpec({
    ...spec,
    players: { ...spec.players, count: 1, controllers: ["human"], attack: null },
    enemies: [], hazards: [], events: [], pickups: [coins[0]],
    winCondition: { type: "most_points", seconds, source: "pickups" },
  });
  return simple ? { spec: simple, simplified: true } : null;
}

export class RoomError extends Error {
  constructor(readonly code: "not_found" | "full" | "running" | "unsupported" | "capacity" | "forbidden" | "not_ready") { super(code); }
}

function get(roomId: string): Room {
  sweep();
  const room = /^[a-f0-9]{32}$/.test(roomId) ? rooms.get(roomId) : null;
  if (!room) throw new RoomError("not_found");
  room.lastAccess = Date.now();
  return room;
}
function member(room: Room, secret: string): number {
  const n = room.members.findIndex((p) => matches(secret, p.token));
  if (n < 0) throw new RoomError("forbidden");
  return n;
}

export function createRoom(input: unknown = defaultLiveSpec(), music: unknown = null) {
  sweep();
  if (rooms.size >= MAX_ROOMS) throw new RoomError("capacity");
  const online = onlineSpec(input);
  if (!online) throw new RoomError("unsupported");
  const spec = online.spec;
  const room: Room = { id: id(), spec, simplified: online.simplified, series: 1, members: [{ token: token(), input: empty(), updatedAt: Date.now() }], world: null, createdAt: Date.now(), lastAccess: Date.now(), endedAt: null, timer: null, rushVotes: new Set(), rushActivated: false, roundNumber: 0, wins: [0], music: parseMusic(music), musicStartAt: null, musicPack: null };
  rooms.set(room.id, room);
  return { roomId: room.id, token: room.members[0]!.token, playerId: 0, state: view(room, 0) };
}

export function joinRoom(roomId: string, resumeToken?: string) {
  const room = get(roomId);
  if (resumeToken) {
    const playerId = member(room, resumeToken);
    // A continuation on another device takes over; the old device cannot send input.
    const nextToken = token();
    room.members[playerId]!.token = nextToken;
    return { roomId, token: nextToken, playerId, state: view(room, playerId) };
  }
  if (room.world) throw new RoomError("running");
  if (room.members.length >= MAX_PLAYERS) throw new RoomError("full");
  room.members.push({ token: token(), input: empty(), updatedAt: Date.now() });
  room.wins.push(0);
  const playerId = room.members.length - 1;
  return { roomId, token: room.members[playerId]!.token, playerId, state: view(room, playerId) };
}

export function startRoom(roomId: string, secret: string) {
  const room = get(roomId);
  if (member(room, secret) !== 0) throw new RoomError("forbidden");
  if ((room.world && room.world.phase !== "ended") || room.members.length < 2) throw new RoomError("not_ready");
  if ([...rooms.values()].filter((r) => r.timer).length >= MAX_ACTIVE) throw new RoomError("capacity");
  // A champion was crowned last round: a new series starts with everyone back at zero.
  if (room.wins.some((w) => w >= SERIES_TARGET)) { room.wins = room.wins.map(() => 0); room.series += 1; }
  const count = room.members.length;
  const spec = locallyValidSpec({ ...room.spec, players: { ...room.spec.players, count, controllers: Array(count).fill("human") } });
  if (!spec) throw new RoomError("unsupported");
  room.world = createWorld(spec);
  room.roundNumber += 1;
  room.musicStartAt = Date.now() + Math.round(((room.world.playStartTick - room.world.tick) * 1000) / TICK_HZ);
  room.endedAt = null;
  room.rushVotes.clear();
  room.rushActivated = false;
  for (const m of room.members) { m.input = empty(); m.updatedAt = 0; }
  const interval = 1000 / TICK_HZ;
  let last = performance.now();
  let accumulated = 0;
  room.timer = setInterval(() => {
    const now = performance.now();
    accumulated += Math.min(250, now - last);
    last = now;
    let steps = 0;
    while (accumulated >= interval && steps++ < 4 && room.world?.phase !== "ended") {
      const inputs = room.members.map((m) => Date.now() - m.updatedAt < INPUT_STALE_MS ? m.input : empty());
      step(room.world!, inputs);
      accumulated -= interval;
    }
    if (room.world?.phase === "ended") {
      for (const winner of room.world.result?.winners ?? []) room.wins[winner] = (room.wins[winner] ?? 0) + 1;
      room.endedAt = Date.now(); clearInterval(room.timer!); room.timer = null;
    }
  }, interval);
  room.timer.unref?.();
  return view(room, 0);
}

/** The maker can choose or change the music between rounds. `null` turns music off. */
export function setRoomMusic(roomId: string, secret: string, music: unknown) {
  const room = get(roomId);
  if (member(room, secret) !== 0) throw new RoomError("forbidden");
  if (room.world && room.world.phase !== "ended") throw new RoomError("running");
  const parsed = music === null ? null : parseMusic(music);
  if (music !== null && !parsed) throw new RoomError("unsupported");
  room.music = parsed;
  // A shared AI pack only belongs to the music it was made for.
  if (!parsed || room.musicPack?.code !== encodeMusic(parsed)) room.musicPack = null;
  return view(room, 0);
}

/**
 * The maker shares an AI soundtrack pack with the room. The caller (route) has already checked that the job is
 * the maker's own, finished, adaptive and made for exactly these music settings. `null` stops sharing.
 */
export function setRoomMusicPack(roomId: string, secret: string, pack: SharedPack | null) {
  const room = get(roomId);
  if (member(room, secret) !== 0) throw new RoomError("forbidden");
  if (room.world && room.world.phase !== "ended") throw new RoomError("running");
  if (pack && (!room.music || pack.code !== encodeMusic(room.music))) throw new RoomError("unsupported");
  room.musicPack = pack;
  return view(room, 0);
}

/** Where the shared pack's audio is (the maker's job or a library pack), for a member of the room. */
export function roomMusicPackSource(roomId: string, secret: string): { jobId: string } | { libraryId: string } {
  const room = get(roomId);
  member(room, secret);
  if (!room.musicPack) throw new RoomError("not_found");
  return room.musicPack.jobId ? { jobId: room.musicPack.jobId } : { libraryId: room.musicPack.libraryId! };
}

/** The shared pack's job, for a member of the room (the route then streams its audio). */
export function roomMusicPackJob(roomId: string, secret: string): string {
  const s = roomMusicPackSource(roomId, secret);
  if (!("jobId" in s)) throw new RoomError("not_found");
  return s.jobId;
}

/** Music settings of a room (to check a pack against), for its maker. */
export function roomMusicFor(roomId: string, secret: string): MusicSettings | null {
  const room = get(roomId);
  if (member(room, secret) !== 0) throw new RoomError("forbidden");
  return room.music;
}

/** One shared rule change per round. Every active player has one vote. */
export function voteRush(roomId: string, secret: string) {
  const room = get(roomId);
  const playerId = member(room, secret);
  if (!room.world || room.world.phase !== "playing" || room.rushActivated) throw new RoomError("not_ready");
  room.rushVotes.add(playerId);
  if (room.rushVotes.size >= Math.floor(room.members.length / 2) + 1) {
    room.world.speedMultiplier = 1.5;
    room.world.speedUntil = room.world.tick + 10 * TICK_HZ;
    room.rushActivated = true;
  }
  return view(room, playerId);
}

function frame(input: unknown): InputFrame {
  if (!input || typeof input !== "object") return empty();
  const v = input as Record<string, unknown>;
  const direction = (n: unknown): -1 | 0 | 1 => n === -1 || n === 1 ? n : 0;
  return { dx: direction(v.dx), dy: direction(v.dy), dash: v.dash === true, jump: v.jump === true, fire: v.fire === true };
}

export function tickRoom(roomId: string, secret: string, input?: unknown) {
  const room = get(roomId);
  const playerId = member(room, secret);
  room.members[playerId]!.input = frame(input);
  room.members[playerId]!.updatedAt = Date.now();
  return view(room, playerId);
}

function view(room: Room, playerId: number) {
  const world = room.world;
  return {
    roomId: room.id, playerId, playerCount: room.members.length,
    series: { round: room.roundNumber, wins: [...room.wins], target: SERIES_TARGET, number: room.series, champion: (() => { const c = room.wins.findIndex((w) => w >= SERIES_TARGET); return c >= 0 ? c : null; })() },
    simplified: room.simplified, title: room.spec.meta.title,
    status: !world ? "waiting" : world.phase === "ended" ? "ended" : "playing",
    music: room.music, musicStartAt: room.musicStartAt, serverNow: Date.now(),
    // Layout only; the job id stays on the server (members fetch the audio through the room).
    musicPack: room.musicPack ? { code: room.musicPack.code, layerFrames: room.musicPack.layerFrames, ...(room.musicPack.rate ? { rate: room.musicPack.rate } : {}), bpm: room.musicPack.bpm, bars: room.musicPack.bars, label: room.musicPack.label, ...(room.musicPack.accents ? { accents: room.musicPack.accents } : {}) } : null,
    roundSec: room.spec.winCondition.type === "most_points" ? Math.min(room.spec.round.maxDurationSec, (room.spec.winCondition as { seconds: number }).seconds) : room.spec.round.maxDurationSec,
    rush: {
      votes: room.rushVotes.size, needed: Math.floor(room.members.length / 2) + 1,
      hasVoted: room.rushVotes.has(playerId), activated: room.rushActivated,
      secondsLeft: world && room.rushActivated ? Math.max(0, Math.ceil((world.speedUntil - world.tick) / TICK_HZ)) : 0,
    },
    // The RNG is private server state. The renderer needs typed floor arrays only.
    world: world ? { ...structuredClone(world), rng: undefined, floor: Array.from(world.floor), warning: Array.from(world.warning) } : null,
  };
}

/** Isolate direct unit tests; production never calls this. */
export function closeRoomForTest(roomId: string) {
  const room = rooms.get(roomId);
  if (room?.timer) clearInterval(room.timer);
  rooms.delete(roomId);
}
