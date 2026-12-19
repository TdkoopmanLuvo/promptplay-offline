"use client";

import { useEffect } from "react";
import { HOUSE_TRACKS, masterSong } from "@/music/dj-catalog";
import { encodeWav, normalize, renderSongBuffer } from "@/music/render";

/** Renders one house track to a WAV master with the normal PromptPlay synthesizer (for the render script). */
export function MasterRender() {
  useEffect(() => {
    const render = async (id: string, rate = 44_100): Promise<string> => {
      const t = HOUSE_TRACKS.find((x) => x.id === id);
      if (!t) throw new Error(`unknown ${id}`);
      const buffer = await renderSongBuffer(masterSong(t), rate);
      normalize(buffer.getChannelData(0));
      const bytes = new Uint8Array(await encodeWav(buffer).arrayBuffer());
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    };
    Object.defineProperty(window, "__renderMaster", { value: render, configurable: true });
    Object.defineProperty(window, "__masterIds", { value: HOUSE_TRACKS.map((t) => ({ id: t.id, name: t.name, style: t.song.music.style, bpm: t.song.music.bpm })), configurable: true });
  }, []);
  return <main className="page"><h1 data-testid="masters-ready">Master render</h1></main>;
}
