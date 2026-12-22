import { computeProjectTimeline, createBlankStudioProject, VideoClipOverlaySchema } from "@mappie/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AudioTrackPreviewPlayer,
  DEFAULT_TRACK_VOLUMES,
  NO_TRACK_MUTES,
  availableAudioTracks,
  computeBgmGainAtTime,
  extractWaveformPeaksFromPcm,
  getSoloedAudioTrack,
  loadTrackVolumes,
  previewGains,
  saveTrackVolumes,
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
});

describe("preview mixer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("only exposes video audio for unmuted clips with positive volume", () => {
    const project = createBlankStudioProject();
    const clip = VideoClipOverlaySchema.parse({ id: "take", file: "take.mp4", from: { sec: 0 }, to: { sec: 4 } });
    project.scenes[0]!.videoClips = [{ ...clip, muted: true }, { ...clip, id: "silent", volume: 0 }];
    expect(availableAudioTracks(project, false).video).toBe(false);
    project.scenes[0]!.videoClips.push({ ...clip, id: "quiet", volume: 0.2 });
    expect(availableAudioTracks(project, true)).toEqual({ video: true, voice: false, bgm: false, sfx: true });
  });

  it("keeps valid mixer settings local to each project and defaults invalid or missing entries to unity", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
    const mix = { video: 0, voice: 1.8, bgm: 0.1, sfx: 2 };
    saveTrackVolumes("a", mix);
    expect(loadTrackVolumes("a")).toEqual(mix);
    expect(loadTrackVolumes("b")).toEqual({ video: 1, voice: 1, bgm: 1, sfx: 1 });
    const [key] = data.keys();
    data.set(key!, '{"video":-1,"voice":"0.3","bgm":0.5,"sfx":2.01}');
    expect(loadTrackVolumes("a")).toEqual({ ...DEFAULT_TRACK_VOLUMES, bgm: 0.5 });
    data.set(key!, "{");
    expect(loadTrackVolumes("a")).toEqual(DEFAULT_TRACK_VOLUMES);
  });

  it("combines master, track volume and mute without overwriting slider positions", () => {
    const mix = { video: 0.4, voice: 1, bgm: 0, sfx: 0.6 };
    expect(previewGains(0.5, mix, { ...NO_TRACK_MUTES, sfx: true })).toEqual({
      video: 0.2, voice: 0.5, bgm: 0, sfx: 0,
    });
    expect(previewGains(0.5, mix, NO_TRACK_MUTES).sfx).toBe(0.3);
    expect(previewGains(0, mix, NO_TRACK_MUTES)).toEqual({ video: 0, voice: 0, bgm: 0, sfx: 0 });
  });

  it("retains unity at 100% and applies both boost stages without capping the mix at unity", () => {
    expect(previewGains(1, DEFAULT_TRACK_VOLUMES, NO_TRACK_MUTES)).toEqual(DEFAULT_TRACK_VOLUMES);
    const mix = { video: 2, voice: 1.5, bgm: 0.25, sfx: 2 };
    expect(previewGains(2, mix, { ...NO_TRACK_MUTES, sfx: true })).toEqual({
      video: 4, voice: 3, bgm: 0.5, sfx: 0,
    });
    expect(previewGains(1.5, mix, NO_TRACK_MUTES).sfx).toBe(3);
    expect(previewGains(2, { ...mix, video: 3 }, NO_TRACK_MUTES).video).toBe(4);
  });

  it("updates live voice and ducked music independently, keeping muted audio in sync and out of the meter", () => {
    const elements = new Map<string, FakeAudio>();
    class FakeAudio {
      paused = true;
      currentTime = 0;
      set src(file: string) { elements.set(file, this); }
      async play() { this.paused = false; }
      pause() { this.paused = true; }
    }
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("window", {});
    vi.stubGlobal("fetch", async () => ({ ok: false })); // use fallback meter levels
    const project = createBlankStudioProject();
    project.scenes[0]!.voice = { file: "voice.wav", durationSec: 5, narration: "", captions: [] };
    project.audio.bgm = { file: "bgm.mp3", loop: true, openGain: 0.8, duckGain: 0.25, fadeSec: 0.5 };
    const timeline = computeProjectTimeline(project);
    const player = new AudioTrackPreviewPlayer();
    player.prepareProject(project, (file) => file);
    const sync = (voice: number, bgm: number, offset = 1) =>
      player.sync(project, timeline, timeline.scenes[0]!.voiceStartSec + offset, true, 1, {
        ...DEFAULT_TRACK_VOLUMES, voice, bgm,
      });
    expect(sync(0.5, 0.8).level).toBeCloseTo(0.45 * 0.5);
    expect(elements.get("voice.wav")).toMatchObject({ muted: false, volume: 0.5 });
    expect(elements.get("bgm.mp3")).toMatchObject({ muted: false, volume: 0.2 });
    const musicOnly = sync(0, 0.8, 2);
    expect(musicOnly.level).toBeCloseTo(0.35 * 0.2);
    expect(musicOnly.bgmGain).toBeCloseTo(0.2);
    expect(elements.get("voice.wav")).toMatchObject({ muted: true, volume: 0, paused: false, currentTime: 2 });
    expect(sync(0, 0, 3).level).toBe(0);
    expect(elements.get("bgm.mp3")).toMatchObject({ muted: true, volume: 0, paused: false });
    expect(sync(0.4, 0, 4)).toMatchObject({ voiceActive: true, bgmActive: false });
    expect(elements.get("voice.wav")).toMatchObject({ muted: false, volume: 0.4 });
  });

  it("switches solo between available tracks and restores all tracks cleanly", () => {
    const available = { video: true, voice: true, bgm: true, sfx: true };
    expect(getSoloedAudioTrack(NO_TRACK_MUTES, available)).toBeNull();

    const soloVoice = toggleSoloAudioTrack(NO_TRACK_MUTES, "voice", available);
    expect(soloVoice).toEqual({ video: true, voice: false, bgm: true, sfx: true });
    expect(getSoloedAudioTrack(soloVoice, available)).toBe("voice");

    const soloVideo = toggleSoloAudioTrack(soloVoice, "video", available);
    expect(soloVideo).toEqual({ video: false, voice: true, bgm: true, sfx: true });
    expect(getSoloedAudioTrack(soloVideo, available)).toBe("video");

    const restored = toggleSoloAudioTrack(soloVideo, "video", available);
    expect(restored).toEqual(NO_TRACK_MUTES);
    expect(getSoloedAudioTrack(restored, available)).toBeNull();

    const videoOnly = { video: true, voice: false, bgm: false, sfx: false };
    expect(getSoloedAudioTrack(soloVideo, videoOnly)).toBeNull();
    expect(toggleSoloAudioTrack(restored, "bgm", videoOnly)).toEqual(NO_TRACK_MUTES);
  });
});
