import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32, engineMarkers, enginePackFiles, enginePackZip, wavBytes, type EnginePackInput } from "@/music/engine-export";

/**
 * Studio export of an adaptive soundtrack (3 Dec 2026). With EXPORT_DIR set, the files are also written out,
 * so CI can let Godot parse the GDScript and compile the Unity script (.github/workflows/engine-export.yml).
 */
const rate = 48_000;
const tone = (frames: number, f: number) => Float32Array.from({ length: frames }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / rate));
const bar = (bpm: number) => Math.round(((4 * 60) / bpm) * rate);

function pack(): EnginePackInput {
  const frames = bar(120) * 2;
  return {
    layers: [220, 330, 440].map((f) => [tone(frames, f), tone(frames, f)]),
    fill: [tone(bar(120), 550), tone(bar(120), 550)],
    ending: [tone(rate, 110), tone(rate, 110)],
    sampleRate: rate, bpm: 120, bars: 2, label: "Test",
  };
}

describe("engine export", () => {
  it("writes standard 16-bit stereo WAV files of the right length", () => {
    const w = wavBytes([tone(100, 440), tone(100, 440)], rate);
    const v = new DataView(w.buffer);
    expect(new TextDecoder().decode(w.subarray(0, 4))).toBe("RIFF");
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(rate);
    expect(v.getUint32(40, true)).toBe(100 * 2 * 2);
    expect(w.length).toBe(44 + 400);
  });

  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("markers say how to loop, switch and time the fill", () => {
    const m = engineMarkers(pack());
    expect(m).toMatchObject({ format: "promptplay-adaptive-1", bpm: 120, bars: 2, bar_seconds: 2, sample_rate: rate, channels: 2, layer_frames: bar(120) * 2, loop_seconds: 4 });
    expect(m.fill).toMatchObject({ file: "fill.wav", seconds: 2 });
    expect(m.ending).toMatchObject({ file: "ending.wav", seconds: 1 });
    expect(m.rights).toMatch(/not for commercial use/);
  });

  it("the zip opens in a standard unzip tool and holds every file", () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-export-"));
    const zip = join(dir, "pack.zip");
    writeFileSync(zip, enginePackZip(pack()));
    const listed = execFileSync("python3", ["-I", "-c", "import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print('\\n'.join(z.namelist()))", zip], { encoding: "utf8" }).trim().split("\n");
    expect(listed).toEqual([
      "promptplay_soundtrack/calm.wav", "promptplay_soundtrack/normal.wav", "promptplay_soundtrack/intense.wav",
      "promptplay_soundtrack/fill.wav", "promptplay_soundtrack/ending.wav", "promptplay_soundtrack/markers.json",
      "promptplay_soundtrack/README.md", "promptplay_soundtrack/godot/promptplay_adaptive_music.gd", "promptplay_soundtrack/unity/PromptPlayAdaptiveMusic.cs",
    ]);
  });

  it("a pack without fill or ending leaves them out", () => {
    const p = pack();
    delete p.fill; delete p.ending;
    const names = enginePackFiles(p).map((f) => f.name);
    expect(names.some((n) => n.endsWith("fill.wav") || n.endsWith("ending.wav"))).toBe(false);
    expect(engineMarkers(p)).not.toHaveProperty("fill");
  });

  it("writes the files for the engine checks in CI when EXPORT_DIR is set", () => {
    const out = process.env.EXPORT_DIR;
    if (!out) return;
    for (const f of enginePackFiles(pack())) {
      const path = join(out, f.name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, f.data);
    }
  });
});
