/**
 * Export of an adaptive AI soundtrack for a studio's own game engine (3 Dec 2026, studio pitch step 1):
 * the three layers that run in step, the fill into a game moment and the ending as separate WAV files, plus
 * `markers.json` (tempo, bars, loop length, how to time the fill), a README for FMOD and Wwise, and small
 * scripts for Godot 4.3+ and Unity. Everything is built in the browser from the pack already on the page;
 * nothing is uploaded. The scripts are checked in CI (Godot parses the GDScript, the C# compiles against
 * stand-ins for the Unity classes it uses).
 */

export const EXPORT_FORMAT = "promptplay-adaptive-1";
export const LAYER_FILES = ["calm", "normal", "intense"] as const;

export interface EnginePackInput {
  /** Channel data per layer (calm, normal, intense), all the same length: a whole number of bars. */
  layers: Float32Array[][];
  fill?: Float32Array[];
  ending?: Float32Array[];
  sampleRate: number;
  bpm: number;
  bars: number;
  label: string;
  /** Where the music comes from and what it may be used for; default: the local AI model's trial terms. */
  rights?: string;
}

// ── WAV and ZIP (no dependencies) ───────────────────────────────────────────────────────────────────────

/** 16-bit PCM WAV with all channels interleaved. */
export function wavBytes(channels: Float32Array[], sampleRate: number): Uint8Array {
  const ch = Math.max(1, channels.length);
  const frames = channels[0]?.length ?? 0;
  const data = frames * ch * 2;
  const out = new Uint8Array(44 + data);
  const v = new DataView(out.buffer);
  const text = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  text(0, "RIFF"); v.setUint32(4, 36 + data, true); text(8, "WAVE");
  text(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, data, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const x = Math.max(-1, Math.min(1, channels[c]?.[i] ?? 0));
      v.setInt16(o, Math.round(x * 0x7fff), true);
      o += 2;
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP archive without compression (WAV barely compresses; every unzip tool reads "stored" entries). */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true); lv.setUint16(12, 0x21, true); lv.setUint32(14, crc, true);
    lv.setUint32(18, f.data.length, true); lv.setUint32(22, f.data.length, true); lv.setUint16(26, name.length, true); lv.setUint16(28, 0, true);
    local.set(name, 30);
    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true); cv.setUint16(14, 0x21, true); cv.setUint32(16, crc, true); cv.setUint32(20, f.data.length, true); cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
    cd.set(name, 46);
    parts.push(local, f.data);
    central.push(cd);
    offset += local.length + f.data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let o = 0;
  for (const p of [...parts, ...central, end]) { out.set(p, o); o += p.length; }
  return out;
}

// ── The pack ────────────────────────────────────────────────────────────────────────────────────────────

export function engineMarkers(p: EnginePackInput) {
  const frames = p.layers[0]?.[0]?.length ?? 0;
  const barSec = (4 * 60) / p.bpm;
  const sec = (n: number) => Math.round((n / p.sampleRate) * 1000) / 1000;
  const fillFrames = p.fill?.[0]?.length ?? 0;
  const endingFrames = p.ending?.[0]?.length ?? 0;
  return {
    format: EXPORT_FORMAT,
    label: p.label,
    bpm: p.bpm,
    beats_per_bar: 4,
    bars: p.bars,
    bar_seconds: Math.round(barSec * 1000) / 1000,
    sample_rate: p.sampleRate,
    channels: p.layers[0]?.length ?? 1,
    layer_frames: frames,
    loop_seconds: sec(frames),
    layers: { calm: "calm.wav", normal: "normal.wav", intense: "intense.wav" },
    switching: "Start all three layers at the same moment and keep them running; change only their volume. Switch on a bar line (every bar_seconds from the start).",
    ...(fillFrames ? {
      fill: {
        file: "fill.wav", frames: fillFrames, seconds: sec(fillFrames),
        rule: "The fill ends exactly on a bar line. Start it so that its end falls on the bar line where the game moment happens (start = moment bar - fill seconds); switch to 'intense' on that bar.",
      },
    } : {}),
    ...(endingFrames ? {
      ending: { file: "ending.wav", frames: endingFrames, seconds: sec(endingFrames), rule: "At the end of a round, stop the layers on the next bar line and play the ending there." },
    } : {}),
    rights: p.rights ?? AI_RIGHTS,
  };
}

export function enginePackFiles(p: EnginePackInput): { name: string; data: Uint8Array }[] {
  const enc = new TextEncoder();
  const dir = "promptplay_soundtrack/";
  const files = LAYER_FILES.map((name, i) => ({ name: `${dir}${name}.wav`, data: wavBytes(p.layers[i] ?? [], p.sampleRate) }));
  if (p.fill?.length) files.push({ name: `${dir}fill.wav`, data: wavBytes(p.fill, p.sampleRate) });
  if (p.ending?.length) files.push({ name: `${dir}ending.wav`, data: wavBytes(p.ending, p.sampleRate) });
  files.push({ name: `${dir}markers.json`, data: enc.encode(JSON.stringify(engineMarkers(p), null, 2) + "\n") });
  files.push({ name: `${dir}README.md`, data: enc.encode(README) });
  files.push({ name: `${dir}godot/promptplay_adaptive_music.gd`, data: enc.encode(GODOT_SCRIPT) });
  files.push({ name: `${dir}unity/PromptPlayAdaptiveMusic.cs`, data: enc.encode(UNITY_SCRIPT) });
  return files;
}

export const AI_RIGHTS = "AI-generated with a local ACE-Step 1.5 model (trial, not for commercial use until the model licence is confirmed in writing).";

export const enginePackZip = (p: EnginePackInput): Uint8Array => zipStore(enginePackFiles(p));

// ── What goes in the box ─────────────────────────────────────────────────────────────────────────────────

export const README = `# PromptPlay adaptive soundtrack

Three layers that run in step (calm, normal, intense), plus a fill that lands on a
game moment and an ending. Tempo, length and timing rules are in \`markers.json\`.

## The idea

Start calm.wav, normal.wav and intense.wav at the same moment, looping, and never restart them. Change only
their volumes: one audible at a time, switched on a bar line. Before a game moment, play fill.wav so that it
ends on the bar where the moment happens. At the end of a round, stop on the next bar and play ending.wav.

## FMOD Studio

1. New event (Timeline). Add three audio tracks: calm.wav, normal.wav, intense.wav, all starting at 0.
2. Add a Loop Region over the whole length (markers.json: loop_seconds). Set the event tempo with a
   Tempo Marker (markers.json: bpm, 4/4).
3. Add a parameter \`intensity\` (0 = calm, 1 = normal, 2 = intense) and automate each track's volume so only
   one is audible per value. Quantise parameter changes to the bar (Transition quantization: 1 bar).
4. fill.wav and ending.wav: separate one-shot events. Start the fill fill.seconds before the moment's bar.

## Wwise

1. Music Playlist Container, Continuous, Loop, with one Music Segment that holds the three layers as Music Tracks.
2. Set the segment tempo and time signature from markers.json; Entry Cue at 0, Exit Cue at loop_seconds.
3. Drive the track volumes with an RTPC \`intensity\` (0/1/2), or use a Music Switch Container per layer with
   transitions "Next Bar".
4. fill.wav and ending.wav: Music Stingers (fill: "Next Bar" timed to the moment; ending on "Next Bar").

## Godot 4.3+

Copy this folder into your project, add \`godot/promptplay_adaptive_music.gd\` to a Node, set \`pack_dir\`.
Call \`set_intensity("intense")\`, \`fill_before_moment(seconds_until)\` and \`play_ending()\` from your game.

## Unity

Add \`unity/PromptPlayAdaptiveMusic.cs\` to a GameObject and drag the five clips in. Call \`SetIntensity(2)\`,
\`FillBeforeMoment(secondsUntil)\` and \`PlayEnding()\`. Import the clips with "Load In Background" off and
"Preload Audio Data" on, so the layers start together.

## Rights

Where the music comes from and what it may be used for is in \`markers.json\` (\`rights\`). The scripts in this
folder are free to use (MIT).
`;

export const GODOT_SCRIPT = `extends Node
## PromptPlay adaptive soundtrack for Godot 4.3+ (needs AudioStreamSynchronized).
## Three layers run in step; only their volume changes, on a bar line. MIT licence.

@export_dir var pack_dir: String = "res://promptplay_soundtrack"

const LAYERS: Array[String] = ["calm", "normal", "intense"]

var bpm: float = 120.0
var _layers: AudioStreamSynchronized = AudioStreamSynchronized.new()
var _music: AudioStreamPlayer = AudioStreamPlayer.new()
var _accent: AudioStreamPlayer = AudioStreamPlayer.new()
var _intensity: String = "calm"
var _fill: AudioStream
var _ending: AudioStream


func _ready() -> void:
	var markers: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(pack_dir.path_join("markers.json")))
	bpm = float(markers["bpm"])
	_layers.stream_count = LAYERS.size()
	for i in LAYERS.size():
		var wav: AudioStreamWAV = load(pack_dir.path_join(LAYERS[i] + ".wav"))
		wav.loop_mode = AudioStreamWAV.LOOP_FORWARD
		wav.loop_begin = 0
		wav.loop_end = int(markers["layer_frames"])
		_layers.set_sync_stream(i, wav)
	if markers.has("fill"):
		_fill = load(pack_dir.path_join("fill.wav"))
	if markers.has("ending"):
		_ending = load(pack_dir.path_join("ending.wav"))
	_music.stream = _layers
	add_child(_music)
	add_child(_accent)
	_apply_intensity()
	_music.play()


func bar_seconds() -> float:
	return 4.0 * 60.0 / bpm


func _until_next_bar() -> float:
	if not _music.playing:
		return 0.0
	var bar: float = bar_seconds()
	return bar - fmod(_music.get_playback_position(), bar)


## "calm", "normal" or "intense": switches on the next bar line.
func set_intensity(layer: String) -> void:
	_intensity = layer
	var wait: float = _until_next_bar()
	if wait <= 0.01:
		_apply_intensity()
	else:
		get_tree().create_timer(wait).timeout.connect(_apply_intensity)


func _apply_intensity() -> void:
	for i in LAYERS.size():
		_layers.set_sync_stream_volume(i, 0.0 if LAYERS[i] == _intensity else -80.0)


## Plays the fill so that it ends on the bar line nearest to the moment, then switches to intense there.
func fill_before_moment(seconds_until_moment: float) -> void:
	if _fill == null or not _music.playing:
		return
	var bar: float = bar_seconds()
	var pos: float = _music.get_playback_position()
	var moment_bar: float = round((pos + seconds_until_moment) / bar) * bar - pos
	var start: float = moment_bar - _fill.get_length()
	if start < 0.05:
		return
	get_tree().create_timer(start).timeout.connect(_play_fill)
	get_tree().create_timer(moment_bar).timeout.connect(func() -> void: set_intensity("intense"))


func _play_fill() -> void:
	_accent.stream = _fill
	_accent.play()


## At the end of a round: stop the layers on the next bar line and play the ending there.
func play_ending() -> void:
	get_tree().create_timer(_until_next_bar()).timeout.connect(_end_now)


func _end_now() -> void:
	_music.stop()
	if _ending != null:
		_accent.stream = _ending
		_accent.play()
`;

export const UNITY_SCRIPT = `using System.Collections;
using UnityEngine;

/// <summary>
/// PromptPlay adaptive soundtrack for Unity. Three layers start on the same DSP time and keep running;
/// only their volume changes, on a bar line. MIT licence.
/// </summary>
public class PromptPlayAdaptiveMusic : MonoBehaviour
{
    public AudioClip calm;
    public AudioClip normal;
    public AudioClip intense;
    public AudioClip fill;
    public AudioClip ending;
    public float bpm = 120f;

    private AudioSource[] layers;
    private AudioSource accent;
    private double startDsp;

    private double BarSeconds { get { return 4.0 * 60.0 / bpm; } }

    void Start()
    {
        AudioClip[] clips = { calm, normal, intense };
        layers = new AudioSource[clips.Length];
        startDsp = AudioSettings.dspTime + 0.2;
        for (int i = 0; i < clips.Length; i++)
        {
            AudioSource source = gameObject.AddComponent<AudioSource>();
            source.clip = clips[i];
            source.loop = true;
            source.volume = i == 0 ? 1f : 0f;
            source.PlayScheduled(startDsp);
            layers[i] = source;
        }
        accent = gameObject.AddComponent<AudioSource>();
    }

    private double NextBar(double time)
    {
        double since = time - startDsp;
        return startDsp + System.Math.Ceiling(since / BarSeconds) * BarSeconds;
    }

    /// <summary>0 = calm, 1 = normal, 2 = intense. Switches on the next bar line.</summary>
    public void SetIntensity(int layer)
    {
        StartCoroutine(SwitchAt(NextBar(AudioSettings.dspTime), layer));
    }

    private IEnumerator SwitchAt(double at, int layer)
    {
        while (AudioSettings.dspTime < at) yield return null;
        for (int i = 0; i < layers.Length; i++) layers[i].volume = i == layer ? 1f : 0f;
    }

    /// <summary>Plays the fill so that it ends on the bar line nearest to the moment; intense from there.</summary>
    public void FillBeforeMoment(float secondsUntilMoment)
    {
        if (fill == null) return;
        double moment = AudioSettings.dspTime + secondsUntilMoment;
        double end = startDsp + System.Math.Round((moment - startDsp) / BarSeconds) * BarSeconds;
        double start = end - fill.length;
        if (start < AudioSettings.dspTime + 0.05) return;
        accent.clip = fill;
        accent.PlayScheduled(start);
        StartCoroutine(SwitchAt(end, 2));
    }

    /// <summary>At the end of a round: stop the layers on the next bar line and play the ending there.</summary>
    public void PlayEnding()
    {
        double at = NextBar(AudioSettings.dspTime);
        foreach (AudioSource source in layers) source.SetScheduledEndTime(at);
        if (ending == null) return;
        accent.clip = ending;
        accent.PlayScheduled(at);
    }
}
`;
