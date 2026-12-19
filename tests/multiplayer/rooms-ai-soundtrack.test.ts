import { describe, expect, it } from "vitest";
import { closeRoomForTest, createRoom, joinRoom, RoomError, roomMusicPackJob, setRoomMusic, setRoomMusicPack, tickRoom } from "@/server/multiplayer/rooms";
import { encodeMusic, musicFromDescription } from "@/music/settings";

const music = musicFromDescription("chiptune", "snel");
const pack = (code = encodeMusic(music)) => ({ jobId: "a".repeat(24), code, layerFrames: 1000, bpm: 140, bars: 16, label: "AI-gegenereerd (proef, niet commercieel)" });

describe("adaptive AI soundtrack shared with a live room", () => {
  it("lets the maker share a pack for the room's music; every member sees the layout, never the job id", () => {
    const host = createRoom(undefined, music);
    try {
      const guest = joinRoom(host.roomId);
      const shared = setRoomMusicPack(host.roomId, host.token, pack());
      expect(shared.musicPack).toMatchObject({ code: encodeMusic(music), bars: 16 });
      const seen = tickRoom(host.roomId, guest.token);
      expect(seen.musicPack).toEqual(shared.musicPack);
      expect(JSON.stringify(seen)).not.toContain("a".repeat(24));
      // A member fetches the audio through the room; the server looks the job up.
      expect(roomMusicPackJob(host.roomId, guest.token)).toBe("a".repeat(24));
      expect(seen.roundSec).toBeGreaterThan(0);
    } finally { closeRoomForTest(host.roomId); }
  });

  it("refuses a pack made for other music, a guest sharing one, and outsiders fetching it", () => {
    const host = createRoom(undefined, music);
    try {
      const guest = joinRoom(host.roomId);
      expect(() => setRoomMusicPack(host.roomId, host.token, pack("dance.120.1.1b.0"))).toThrow(RoomError);
      expect(() => setRoomMusicPack(host.roomId, guest.token, pack())).toThrow(RoomError);
      setRoomMusicPack(host.roomId, host.token, pack());
      expect(() => roomMusicPackJob(host.roomId, "f".repeat(48))).toThrow(RoomError);
    } finally { closeRoomForTest(host.roomId); }
  });

  it("drops the shared pack when the maker changes the music, keeps it when the music stays the same", () => {
    const host = createRoom(undefined, music);
    try {
      setRoomMusicPack(host.roomId, host.token, pack());
      expect(setRoomMusic(host.roomId, host.token, music).musicPack).not.toBeNull();
      expect(setRoomMusic(host.roomId, host.token, musicFromDescription("rock", "hard")).musicPack).toBeNull();
      expect(() => roomMusicPackJob(host.roomId, host.token)).toThrow(RoomError);
    } finally { closeRoomForTest(host.roomId); }
  });
});
