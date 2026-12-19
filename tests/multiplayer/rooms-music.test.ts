import { describe, expect, it } from "vitest";
import { closeRoomForTest, createRoom, joinRoom, RoomError, setRoomMusic, startRoom, tickRoom } from "@/server/multiplayer/rooms";
import { musicFromDescription } from "@/music/settings";

describe("music in a live room", () => {
  it("shares only light settings and one start time with every player", () => {
    const music = musicFromDescription("funk", "vrolijk");
    const host = createRoom(undefined, music);
    try {
      const guest = joinRoom(host.roomId);
      expect(host.state.music).toEqual(music);
      expect(host.state.musicStartAt).toBeNull();
      const before = Date.now();
      const started = startRoom(host.roomId, host.token);
      // Bar 0 is the end of the countdown (3 s for the live coin race).
      expect(started.musicStartAt).toBeGreaterThanOrEqual(before + 2900);
      expect(started.musicStartAt).toBeLessThanOrEqual(Date.now() + 3100);
      const a = tickRoom(host.roomId, host.token);
      const b = tickRoom(host.roomId, guest.token);
      expect(a.music).toEqual(b.music);
      expect(a.musicStartAt).toBe(b.musicStartAt);
      expect(typeof a.serverNow).toBe("number");
      // The music adds a few bytes per poll, never audio.
      const extra = JSON.stringify({ music: a.music, musicStartAt: a.musicStartAt, serverNow: a.serverNow }).length;
      expect(extra).toBeLessThan(200);
    } finally { closeRoomForTest(host.roomId); }
  });

  it("works without music, ignores invalid music and lets only the maker change it between rounds", () => {
    const silent = createRoom();
    try {
      expect(silent.state.music).toBeNull();
      const guest = joinRoom(silent.roomId);
      expect(startRoom(silent.roomId, silent.token).status).toBe("playing");
      expect(() => setRoomMusic(silent.roomId, silent.token, musicFromDescription("metal"))).toThrowError(RoomError); // running
      expect(() => setRoomMusic(silent.roomId, guest.token, null)).toThrowError(RoomError);
    } finally { closeRoomForTest(silent.roomId); }
    const odd = createRoom(undefined, { v: 1, style: "polka", bpm: 999 });
    try {
      expect(odd.state.music).toBeNull();
      joinRoom(odd.roomId);
      expect(() => setRoomMusic(odd.roomId, odd.token, { style: "polka" })).toThrowError(RoomError);
      const set = setRoomMusic(odd.roomId, odd.token, musicFromDescription("ballad"));
      expect(set.music?.style).toBe("ballad");
      expect(setRoomMusic(odd.roomId, odd.token, null).music).toBeNull();
    } finally { closeRoomForTest(odd.roomId); }
  });
});
