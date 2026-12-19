import { describe, expect, it } from "vitest";
import { musicFromDescription } from "@/music/settings";
import { closeRoomForTest, createRoom, defaultLiveSpec, joinRoom, RoomError, startRoom, tickRoom, voteRush } from "@/server/multiplayer/rooms";

describe("authoritative room on separate devices", () => {
  it("shares one advancing world and applies each phone's input to its own player", async () => {
    const host = createRoom();
    try {
      const guest = joinRoom(host.roomId);
      expect(guest.playerId).toBe(1);
      expect(() => startRoom(host.roomId, guest.token)).toThrowError(RoomError);
      const initial = startRoom(host.roomId, host.token);
      expect(initial.world?.players).toHaveLength(2);
      const x = initial.world!.players[0]!.x;
      tickRoom(host.roomId, host.token, { dx: 1, dy: 0 });
      tickRoom(host.roomId, guest.token, { dx: -1, dy: 0 });
      await new Promise((resolve) => setTimeout(resolve, 3200));
      tickRoom(host.roomId, host.token, { dx: 1, dy: 0 });
      tickRoom(host.roomId, guest.token, { dx: -1, dy: 0 });
      await new Promise((resolve) => setTimeout(resolve, 420));
      const a = tickRoom(host.roomId, host.token);
      const b = tickRoom(host.roomId, guest.token);
      expect(a.world?.tick).toBeGreaterThan(10);
      expect(a.world?.tick).toBe(b.world?.tick);
      expect(a.world?.players[0]!.x).toBeGreaterThan(x);
      expect(a.world?.players[1]!.x).toBeLessThan(initial.world!.players[1]!.x);
      expect(a.world?.rng).toBeUndefined();
    } finally { closeRoomForTest(host.roomId); }
  });

  it("lets separate players vote once for one shared ten-second rule change", async () => {
    const host = createRoom();
    try {
      const guest = joinRoom(host.roomId);
      startRoom(host.roomId, host.token);
      expect(() => voteRush(host.roomId, host.token)).toThrowError(RoomError); // countdown
      await new Promise(resolve => setTimeout(resolve, 3200));
      const first = voteRush(host.roomId, host.token);
      expect(first.rush).toMatchObject({ votes: 1, needed: 2, hasVoted: true, activated: false });
      expect(first.world?.speedMultiplier).toBe(1);
      expect(voteRush(host.roomId, host.token).rush.votes).toBe(1); // duplicate vote
      expect(() => voteRush(host.roomId, "0".repeat(48))).toThrowError(RoomError);
      const decided = voteRush(host.roomId, guest.token);
      expect(decided.rush).toMatchObject({ votes: 2, activated: true, secondsLeft: 10 });
      expect(decided.world?.speedMultiplier).toBe(1.5);
      expect(tickRoom(host.roomId, host.token).rush.activated).toBe(true);
      expect(() => voteRush(host.roomId, host.token)).toThrowError(RoomError);
    } finally { closeRoomForTest(host.roomId); }
  });

  it("lets the host replay with the same members and resets the shared vote", async () => {
    const spec = defaultLiveSpec();
    spec.round.maxDurationSec = 30;
    if (spec.winCondition.type === "most_points") spec.winCondition.seconds = 30;
    const music = musicFromDescription("funk");
    const host = createRoom(spec, music);
    try {
      const guest = joinRoom(host.roomId);
      const firstStart = startRoom(host.roomId, host.token).musicStartAt;
      await new Promise(resolve => setTimeout(resolve, 3200));
      voteRush(host.roomId, host.token);
      voteRush(host.roomId, guest.token);
      await new Promise(resolve => setTimeout(resolve, 31_000));
      const finished = tickRoom(host.roomId, guest.token);
      expect(finished.status).toBe("ended");
      expect(finished.series.round).toBe(1);
      expect(finished.series.wins.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1);
      expect(() => startRoom(host.roomId, guest.token)).toThrowError(RoomError);
      const replay = startRoom(host.roomId, host.token);
      expect(replay.status).toBe("playing");
      expect(replay.playerCount).toBe(2);
      expect(replay.series.round).toBe(2);
      expect(replay.series.wins).toEqual(finished.series.wins);
      expect(replay.world?.players.every(p => p.points === 0)).toBe(true);
      expect(replay.rush).toMatchObject({ votes: 0, hasVoted: false, activated: false });
      // The rematch keeps the music and gets one new shared start time (clients key the song by round).
      expect(replay.music).toEqual(music);
      expect(replay.musicStartAt).toBeGreaterThan(firstStart! + 30_000);
      expect(tickRoom(host.roomId, guest.token).status).toBe("playing");
    } finally { closeRoomForTest(host.roomId); }
  }, 40_000);

  it("a private continuation link transfers a player's slot and invalidates the old device", () => {
    const host = createRoom();
    try {
      joinRoom(host.roomId);
      const resumed = joinRoom(host.roomId, host.token);
      expect(resumed.playerId).toBe(0);
      expect(resumed.token).not.toBe(host.token);
      expect(() => tickRoom(host.roomId, host.token)).toThrowError(RoomError);
      expect(tickRoom(host.roomId, resumed.token).playerId).toBe(0);
      expect(startRoom(host.roomId, resumed.token).world?.players).toHaveLength(2);
    } finally { closeRoomForTest(host.roomId); }
  });

  it("keeps a four-player lobby bounded and refuses an unsupported generated game", () => {
    const host = createRoom();
    try {
      joinRoom(host.roomId); joinRoom(host.roomId); joinRoom(host.roomId);
      expect(() => joinRoom(host.roomId)).toThrowError(RoomError);
      expect(startRoom(host.roomId, host.token).world?.players).toHaveLength(4);
    } finally { closeRoomForTest(host.roomId); }
    // A game without coins cannot be played live (a coin game with enemies goes online simplified: online-ambition.test.ts).
    const invalid = structuredClone(defaultLiveSpec());
    invalid.pickups = [];
    expect(() => createRoom(invalid)).toThrowError(RoomError);
  });
});
