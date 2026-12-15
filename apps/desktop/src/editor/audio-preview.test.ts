import { computeProjectTimeline, createBlankStudioProject, VideoClipOverlaySchema } from "@mappie/schema";
import { describe, expect, it } from "vitest";
import {
  computeBgmGainAtTime,
  extractWaveformPeaksFromPcm,
  getSoloedAudioTrack,
  toggleSoloAudioTrack,
} from "./audio-preview";

describe("audio preview & waveform helpers", () => {
  it("computes BGM ducking during voiceover windows and opens up during lead/tail pauses", () => {
    const proj = createBlankStudioProject();
    proj.audio = {
      targetLufs: -14,
      truePeakDb: -1.5,
      bgm: {
        file: "bgm.mp3",
        loop: true,
        duckGain: 0.25,
        openGain: 0.7,
        fadeSec: 0.5,
      },
    };
    proj.scenes[0]!.leadSec = 2.0;
    proj.scenes[0]!.tailSec = 2.0;
    proj.scenes[0]!.voice = {
      file: "voice.wav",
      durationSec: 4.0,
      narration: "测试配音",
      captions: [],
    };
    const tl = computeProjectTimeline(proj);

    // At t=0.0 -> fade in = 0
    expect(computeBgmGainAtTime(proj, tl, 0)).toBeCloseTo(0, 3);
    // At t=1.0 -> during leadSec (before voice at 2.0s), after fade-in -> openGain (0.7)
    expect(computeBgmGainAtTime(proj, tl, 1.0)).toBeCloseTo(0.7, 3);
    // At t=3.5 -> middle of voice window [2.0, 6.0] -> duckGain (0.25)
    expect(computeBgmGainAtTime(proj, tl, 3.5)).toBeCloseTo(0.25, 3);
    // At t=6.8 -> during tailSec [6.0, 8.0], before fade-out -> openGain (0.7)
    expect(computeBgmGainAtTime(proj, tl, 6.8)).toBeCloseTo(0.7, 3);
  });

  it("ducks under video audio but never raises a quiet track", () => {
    const p = createBlankStudioProject();
    const sc = p.scenes[0]!;
    const bgm = p.audio.bgm = { file: "bgm.wav", duckGain: 0.32, openGain: 0.07, loop: true, fadeSec: 0.5 };
    sc.voice = { durationSec: 6, narration: "", captions: [] };
    const clip = VideoClipOverlaySchema.parse({ id: "take", file: "take.mp4", from: { sec: 2 }, to: { sec: 4 } });
    sc.videoClips = [clip];
    const gainAt = (t: number) => computeBgmGainAtTime(p, computeProjectTimeline(p), t);
    expect(gainAt(3)).toBeCloseTo(0.07);
    bgm.openGain = 1;
    expect(gainAt(3)).toBeCloseTo(0.32);
    expect(gainAt(1.75)).toBeCloseTo(0.66);
    clip.muted = true;
    expect(gainAt(3)).toBe(1);
    clip.muted = false;
    clip.volume = 0.34;
    expect(gainAt(3)).toBe(1);
  });

  it("extracts normalized peak waveform bars from PCM buffers cleanly", () => {
    const pcm = new Float32Array(400);
    // First quarter silent, second quarter moderate, third quarter loud, fourth quarter quiet
    for (let i = 100; i < 200; i++) pcm[i] = 0.25;
    for (let i = 200; i < 300; i++) pcm[i] = 0.8;
    for (let i = 300; i < 400; i++) pcm[i] = 0.1;

    const peaks = extractWaveformPeaksFromPcm(pcm, 4);
    expect(peaks).toHaveLength(4);
    expect(peaks[0]).toBe(0);
    expect(peaks[2]).toBeCloseTo(1, 3);
    expect(peaks[1]!).toBeGreaterThan(peaks[3]!);
    expect(peaks[2]!).toBeGreaterThan(peaks[1]!);
  });

  it("toggles solo audio track and restores all tracks cleanly", () => {
    const available = { voice: true, bgm: true, sfx: true };
    const initial = { voice: false, bgm: false, sfx: false };
    expect(getSoloedAudioTrack(initial, available)).toBeNull();

    const soloVoice = toggleSoloAudioTrack(initial, "voice", available);
    expect(soloVoice).toEqual({ voice: false, bgm: true, sfx: true });
    expect(getSoloedAudioTrack(soloVoice, available)).toBe("voice");

    // Switching solo directly to bgm
    const soloBgm = toggleSoloAudioTrack(soloVoice, "bgm", available);
    expect(soloBgm).toEqual({ voice: true, bgm: false, sfx: true });
    expect(getSoloedAudioTrack(soloBgm, available)).toBe("bgm");

    // Toggling solo on already soloed track unmutes all
    const restored = toggleSoloAudioTrack(soloBgm, "bgm", available);
    expect(restored).toEqual({ voice: false, bgm: false, sfx: false });
    expect(getSoloedAudioTrack(restored, available)).toBeNull();

    // When only one track is present, solo reports null
    expect(getSoloedAudioTrack({ voice: false, bgm: true, sfx: true }, { voice: true, bgm: false, sfx: false })).toBeNull();
  });
});
