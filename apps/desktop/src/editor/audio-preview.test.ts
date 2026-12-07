import { computeProjectTimeline, createBlankStudioProject } from "@mappie/schema";
import { describe, expect, it } from "vitest";
import { computeBgmGainAtTime, extractWaveformPeaksFromPcm } from "./audio-preview";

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
});
