import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_SFX_CATALOG,
  collectProjectSfxCues,
  createBlankStudioProject,
  extractLocalSfxRecords,
  getSfxById,
  getSfxCount,
  searchSfx,
  type AssetRecord,
} from "@mappie/schema";
import {
  encodePcmToWavBytes,
  getSfxWaveformPeaks,
  measureSfxLoudness,
  SFX_PEAK_CEILING,
  SFX_TARGET_LOUDNESS_LUFS,
  SfxLivePlayer,
  synthesizeSfxPcm,
} from "./sfx-synth.js";

describe("SFX preview mixer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("adjusts active and asynchronously decoded cues together, independently of auditions", async () => {
    const destination = {};
    class Gain {
      context = { currentTime: 2 };
      gain = { value: 1, setTargetAtTime: vi.fn() };
      connect = vi.fn();
    }
    const sources: Gain[] = [];
    class AudioContext {
      sampleRate = 16000;
      destination = destination;
      createGain = () => new Gain();
      createBuffer = () => ({ copyToChannel: vi.fn() });
      createBufferSource = () => ({
        playbackRate: { value: 1 },
        connect: (gain: Gain) => sources.push(gain),
        start: vi.fn(),
      });
    }
    vi.stubGlobal("window", { AudioContext });
    const player = new SfxLivePlayer();
    vi.spyOn(player, "loadExternalBuffer").mockResolvedValue({} as AudioBuffer);
    const project = createBlankStudioProject();
    project.scenes[0]!.sfxEvents = [
      { id: "a", sfx: "pop-soft", volume: 0.8, at: { sec: 0 } },
      { id: "b", sfx: "local.wav", volume: 0.5, at: { sec: 0.1 } },
    ];
    const cues = collectProjectSfxCues(project);
    player.setTimelineVolume(1.5);
    player.triggerWindow(0, 0.2, cues);
    const bus: Gain = sources[0]!.connect.mock.calls[0]![0];
    expect(bus.connect).toHaveBeenCalledWith(destination);
    expect(bus.gain.value).toBe(1.5);
    expect(sources[0]!.gain.value).toBe(0.8);
    player.setTimelineVolume(0.3);
    await Promise.resolve();
    expect(bus.gain.setTargetAtTime).toHaveBeenCalledWith(0.3, 2, expect.any(Number));
    expect(sources[1]!.connect).toHaveBeenCalledWith(bus);
    expect(sources[1]!.gain.value).toBe(0.5);

    for (const [input, expected] of [[2.25, 2.25], [5, 4], [-1, 0], [NaN, 1]] as const) {
      player.setTimelineVolume(input);
      expect(bus.gain.setTargetAtTime).toHaveBeenLastCalledWith(expected, 2, expect.any(Number));
    }

    player.triggerWindow(0.05, 0.2, cues);
    player.setTimelineVolume(0);
    await Promise.resolve();
    expect(bus.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 2, expect.any(Number));
    expect(sources).toHaveLength(2);
    player.play("pop-soft");
    expect(sources[2]!.connect).toHaveBeenCalledWith(destination);
  });
});

describe("Deterministic DSP SFX Catalog & Synthesizer", () => {
  it("ships 85 unique CC0-1.0 SFX presets across 8 categories with bilingual search", () => {
    expect(getSfxCount()).toBe(85);
    const ids = BUILTIN_SFX_CATALOG.map((s) => s.id);
    expect(new Set(ids).size).toBe(85);

    const all = searchSfx({ limit: 200 });
    expect(all.totalCatalog).toBe(85);
    expect(all.sfx.length).toBe(85);

    // Unsegmented Chinese compound queries still hit contained tags
    expect(searchSfx({ q: "鼠标点击", limit: 3 }).sfx[0]?.id).toBe("mouse-click");
    expect(searchSfx({ q: "mouse click", limit: 3 }).sfx[0]?.id).toBe("mouse-click");
    expect(searchSfx({ q: "鼠标双击", limit: 3 }).sfx[0]?.id).toBe("mouse-double-click");
    expect(all.categories.map((c) => c.category).sort()).toEqual([
      "accent",
      "comedy",
      "data",
      "documentary",
      "foley",
      "glitch",
      "transition",
      "ui",
    ]);

    const zhWhoosh = searchSfx({ q: "转场", limit: 10 });
    expect(zhWhoosh.sfx.some((s) => s.id === "whoosh-soft" || s.id === "whoosh-fast")).toBe(true);

    const zhStamp = searchSfx({ q: "盖章", limit: 5 });
    expect(zhStamp.sfx[0]?.id).toBe("stamp-thud");

    const zhGlitch = searchSfx({ q: "故障", category: "glitch", limit: 10 });
    expect(zhGlitch.sfx.some((s) => s.id === "glitch-zap")).toBe(true);

    const zhKnock = searchSfx({ q: "敲黑板", limit: 5 });
    expect(zhKnock.sfx[0]?.id).toBe("wood-knock");

    const zhSword = searchSfx({ q: "拔剑", limit: 5 });
    expect(zhSword.sfx[0]?.id).toBe("sword-unsheathe");

    const zhCash = searchSfx({ q: "收银机", limit: 5 });
    expect(zhCash.sfx[0]?.id).toBe("cash-register");

    expect(getSfxById("sfx://builtin/pop-soft")?.id).toBe("pop-soft");
    expect(getSfxById("sfx://builtin/cinematic-braam")?.id).toBe("cinematic-braam");
  });

  it("deterministically synthesizes unique, non-silent, click-free, loudness-normalized stereo PCM & valid WAV for every preset", () => {
    const fingerprints = new Set<string>();
    for (const preset of BUILTIN_SFX_CATALOG) {
      const pcm = synthesizeSfxPcm(preset.id, { sampleRate: 16000 });
      expect(pcm).not.toBeNull();
      expect(pcm!.left.length).toBeGreaterThan(100);
      expect(pcm!.right.length).toBe(pcm!.left.length);

      let peak = 0;
      let rmsAcc = 0;
      let allFinite = true;
      for (let i = 0; i < pcm!.left.length; i++) {
        const a = Math.max(Math.abs(pcm!.left[i]!), Math.abs(pcm!.right[i]!));
        if (!Number.isFinite(a)) allFinite = false;
        if (a > peak) peak = a;
        rmsAcc += a * a;
      }
      expect(allFinite).toBe(true);
      expect(peak).toBeGreaterThan(0.1);
      expect(peak).toBeLessThanOrEqual(SFX_PEAK_CEILING + 1e-6);

      // Loudness-normalized: every preset within 4.5 dB below the target, never above it
      const lufs = measureSfxLoudness(pcm!.left, pcm!.right, pcm!.sampleRate);
      expect(lufs).toBeLessThanOrEqual(SFX_TARGET_LOUDNESS_LUFS + 0.5);
      expect(lufs).toBeGreaterThan(SFX_TARGET_LOUDNESS_LUFS - 4.5);

      // 20 Hz high-pass leaves no DC offset
      let dc = 0;
      for (let i = 0; i < pcm!.left.length; i++) dc += pcm!.left[i]! + pcm!.right[i]!;
      expect(Math.abs(dc / (2 * pcm!.left.length))).toBeLessThan(0.005);
      expect(Math.sqrt(rmsAcc / pcm!.left.length)).toBeGreaterThan(0.02);

      // Verify each preset produces a distinct acoustic signature (no accidental fallback)
      const peaks = getSfxWaveformPeaks(preset.id, 16);
      const fp = `${pcm!.left.length}:${peaks.join(",")}`;
      expect(fingerprints.has(fp)).toBe(false);
      fingerprints.add(fp);
    }
    expect(fingerprints.size).toBe(85);

    // Verify valid RIFF WAV bytes & deterministic waveform peaks
    const popPcm = synthesizeSfxPcm("pop-soft", { sampleRate: 24000 })!;
    const wav = encodePcmToWavBytes(popPcm);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE");
    expect(wav.byteLength).toBe(44 + popPcm.left.length * 4);

    const peaks = getSfxWaveformPeaks("war-drum", 24);
    expect(peaks.length).toBe(24);
    expect(peaks.every((p) => p >= 0.05 && p <= 1)).toBe(true);

    // Curated realistic presets are widened (L/R decorrelated) instead of near-mono
    for (const widenedId of ["cash-register", "record-scratch", "tape-stop", "camera-shutter"]) {
      const pcm = synthesizeSfxPcm(widenedId, { sampleRate: 16000 })!;
      let lr = 0;
      let ll = 0;
      let rr = 0;
      for (let i = 0; i < pcm.left.length; i++) {
        lr += pcm.left[i]! * pcm.right[i]!;
        ll += pcm.left[i]! ** 2;
        rr += pcm.right[i]! ** 2;
      }
      expect(lr / Math.sqrt(ll * rr)).toBeLessThan(0.98);
    }

    // Verify stereo room reverb decorrelates L/R reflections on spatial presets
    for (const spatialId of ["boom-hit", "gong-soft", "war-horn", "ding-bright"]) {
      const pcm = synthesizeSfxPcm(spatialId, { sampleRate: 16000 })!;
      let maxDiff = 0;
      for (let i = 0; i < pcm.left.length; i++) {
        const d = Math.abs(pcm.left[i]! - pcm.right[i]!);
        if (d > maxDiff) maxDiff = d;
      }
      expect(maxDiff).toBeGreaterThan(0.01);
    }
  });

  it("extracts local custom SFX assets and merges them with built-in SFX in searchSfx", () => {
    const fakeAssets: AssetRecord[] = [
      {
        schemaVersion: 1,
        id: "sfx-applause",
        kind: "media",
        name: "现场热浪掌声",
        version: "1.0.0",
        description: "真人录音棚热浪鼓掌欢呼声",
        author: "Local User",
        license: "User Local",
        entry: "audio.mp3",
        tags: ["sfx", "local-sfx", "comedy", "掌声", "欢呼"],
        trustLevel: "data",
        sfxCategory: "comedy",
        defaultVolume: 0.72,
        durationSec: 2.4,
        sizeBytes: 42100,
        source: "local",
        uri: "asset://local/sfx-applause",
        installed: true,
        builtin: false,
      },
      {
        schemaVersion: 1,
        id: "custom-shader",
        kind: "effect",
        name: "无关滤镜",
        version: "1.0.0",
        description: "not an sfx",
        author: "User",
        license: "GPL-3.0-or-later",
        tags: ["local"],
        trustLevel: "data",
        source: "local",
        uri: "asset://local/custom-shader",
        installed: true,
        builtin: false,
      },
    ];

    const customSfx = extractLocalSfxRecords(fakeAssets);
    expect(customSfx.length).toBe(1);
    expect(customSfx[0]!.id).toBe("asset://local/sfx-applause");
    expect(customSfx[0]!.assetId).toBe("sfx-applause");
    expect(customSfx[0]!.category).toBe("comedy");
    expect(customSfx[0]!.defaultVolume).toBe(0.72);

    const searchAll = searchSfx({ q: "掌声", customSfx, limit: 10 });
    expect(searchAll.totalCatalog).toBe(86);
    expect(searchAll.sfx[0]?.id).toBe("asset://local/sfx-applause");
    expect(searchAll.sfx[0]?.source).toBe("local-file");

    const localOnly = searchSfx({ source: "local-file", customSfx, limit: 50 });
    expect(localOnly.matched).toBe(1);
    expect(localOnly.sfx[0]?.id).toBe("asset://local/sfx-applause");

    const builtinOnly = searchSfx({ q: "掌声", source: "builtin-dsp", customSfx, limit: 10 });
    expect(builtinOnly.sfx.every((s) => s.source === "builtin-dsp")).toBe(true);
  });

  it("collects SFX cues from events (including caption keywords), motion cards, icon stickers, and transitions", () => {
    const base = createBlankStudioProject();
    const s1 = base.scenes[0]!;
    const project = {
      ...base,
      scenes: [
        {
          ...s1,
          id: "S01",
          leadSec: 0.2,
          voice: {
            durationSec: 6,
            narration: "革命爆发了",
            captions: [{ start: 1.5, end: 3.0, text: "武昌起义爆发" }],
          },
          motionCards: [
            {
              id: "mc1",
              template: "title-hero" as const,
              title: "开篇",
              anchor: "center" as const,
              backdropDim: 0,
              items: [],
              sfx: "pop-deep",
              from: { sec: 0.5 },
              to: { sec: 4.0 },
            },
          ],
          iconStickers: [
            {
              id: "st1",
              icon: "solid-star",
              x: 0.8,
              y: 0.2,
              size: 0.08,
              bgShape: "circle" as const,
              strokeWidth: 2,
              rotationDeg: 0,
              opacity: 1,
              animation: "pop" as const,
              sfx: "ding-bright",
              from: { sec: 1.0 },
              to: { sec: 3.0 },
            },
          ],
          sfxEvents: [
            {
              id: "ev_kw",
              sfx: "boom-hit",
              at: { keyword: "爆发", offsetSec: 0.1 },
              volume: 0.8,
            },
          ],
          transitionOut: {
            asset: "asset://official/transition-whip-pan",
            durationSec: 0.4,
            params: {},
            sfx: "whip-pan",
          },
        },
        {
          ...s1,
          id: "S02",
        },
      ],
    };

    const cues = collectProjectSfxCues(project);
    expect(cues.length).toBe(4);
    expect(cues.map((c) => c.origin).sort()).toEqual([
      "event",
      "icon-sticker",
      "motion-card",
      "transition",
    ]);
    const kwCue = cues.find((c) => c.origin === "event")!;
    // caption start 1.5 + leadSec 0.2 + offsetSec 0.1 = 1.8s
    expect(kwCue.timeSec).toBeCloseTo(1.8, 2);
    expect(kwCue.sfx).toBe("boom-hit");

    const transCue = cues.find((c) => c.origin === "transition")!;
    expect(transCue.sfx).toBe("whip-pan");
    expect(transCue.durationSec).toBeCloseTo(0.4, 2);
  });

  it("surfaces installed official/community recorded SFX packs in searchSfx with license & attribution", () => {
    const pack: AssetRecord = {
      schemaVersion: 1,
      id: "sfx-applause-crowd",
      kind: "media",
      name: "观众掌声",
      version: "1.0.0",
      description: "真实录音：中型观众热烈掌声",
      author: "Pie AICut",
      license: "CC-BY-4.0",
      attribution: "Applause by Someone (freesound.org/s/1), CC BY 4.0",
      entry: "applause.ogg",
      tags: ["sfx", "掌声", "applause", "crowd"],
      trustLevel: "data",
      sfxCategory: "comedy",
      durationSec: 3.2,
      source: "official",
      uri: "asset://official/sfx-applause-crowd",
      installed: true,
      builtin: false,
    };
    const notSfx: AssetRecord = { ...pack, id: "bgm-x", uri: "asset://official/bgm-x", tags: ["bgm"], sfxCategory: undefined };
    const notInstalled: AssetRecord = { ...pack, id: "sfx-y", uri: "asset://official/sfx-y", installed: false };
    const records = extractLocalSfxRecords([pack, notSfx, notInstalled]);
    expect(records.map((r) => r.id)).toEqual(["asset://official/sfx-applause-crowd"]);
    expect(records[0]!.origin).toBe("official");

    const res = searchSfx({ q: "掌声", customSfx: records, limit: 5 });
    expect(res.sfx[0]?.id).toBe("asset://official/sfx-applause-crowd");
    expect(res.sfx[0]?.origin).toBe("official");
    expect(res.sfx[0]?.license).toBe("CC-BY-4.0");
    expect(res.sfx[0]?.attribution).toContain("CC BY 4.0");
  });

  it("auto-rotates variants for repeated built-in presets and honours explicit variants", () => {
    const base = createBlankStudioProject();
    const s1 = base.scenes[0]!;
    const project = {
      ...base,
      scenes: [
        {
          ...s1,
          id: "S01",
          sfxEvents: [
            { id: "a", sfx: "pop-soft", at: { sec: 0.5 } },
            { id: "b", sfx: "pop-soft", at: { sec: 1.0 } },
            { id: "c", sfx: "pop-soft", at: { sec: 1.5 } },
            { id: "d", sfx: "pop-soft", at: { sec: 2.0 } },
            { id: "e", sfx: "pop-soft", at: { sec: 2.5 }, variant: 3 },
            { id: "f", sfx: "ding-bright", at: { sec: 3.0 } },
          ],
        },
      ],
    };
    const cues = collectProjectSfxCues(project);
    expect(cues.map((c) => c.variant)).toEqual([0, 1, 2, 0, 2, 0]);

    // Variant 0 is the canonical render; other variants are audibly distinct but equally loud
    const canon = synthesizeSfxPcm("whoosh-soft", { sampleRate: 16000 })!;
    const v0 = synthesizeSfxPcm("whoosh-soft", { sampleRate: 16000, variant: 0 })!;
    expect(v0.left).toEqual(canon.left);
    const lufs0 = measureSfxLoudness(canon.left, canon.right, canon.sampleRate);
    for (const id of ["whoosh-soft", "pop-soft", "ding-bright"]) {
      const a = synthesizeSfxPcm(id, { sampleRate: 16000, variant: 0 })!;
      for (const v of [1, 2]) {
        const b = synthesizeSfxPcm(id, { sampleRate: 16000, variant: v })!;
        let diff = 0;
        for (let i = 0; i < Math.min(a.left.length, b.left.length); i++) {
          diff = Math.max(diff, Math.abs(a.left[i]! - b.left[i]!));
        }
        expect(diff).toBeGreaterThan(0.05);
      }
    }
    const v2 = synthesizeSfxPcm("whoosh-soft", { sampleRate: 16000, variant: 2 })!;
    expect(Math.abs(measureSfxLoudness(v2.left, v2.right, v2.sampleRate) - lufs0)).toBeLessThan(1);
  });
});
