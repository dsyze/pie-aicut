import { describe, expect, it } from "vitest";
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
  synthesizeSfxPcm,
} from "./sfx-synth.js";

describe("Deterministic DSP SFX Catalog & Synthesizer", () => {
  it("ships 84 unique CC0-1.0 SFX presets across 8 categories with bilingual search", () => {
    expect(getSfxCount()).toBe(84);
    const ids = BUILTIN_SFX_CATALOG.map((s) => s.id);
    expect(new Set(ids).size).toBe(84);

    const all = searchSfx({ limit: 200 });
    expect(all.totalCatalog).toBe(84);
    expect(all.sfx.length).toBe(84);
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

  it("deterministically synthesizes unique, non-silent, click-free, peak-normalized stereo PCM & valid WAV for every preset", () => {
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
      expect(peak).toBeGreaterThan(0.7);
      expect(peak).toBeLessThanOrEqual(0.98);
      expect(Math.sqrt(rmsAcc / pcm!.left.length)).toBeGreaterThan(0.02);

      // Verify each preset produces a distinct acoustic signature (no accidental fallback)
      const peaks = getSfxWaveformPeaks(preset.id, 16);
      const fp = `${pcm!.left.length}:${peaks.join(",")}`;
      expect(fingerprints.has(fp)).toBe(false);
      fingerprints.add(fp);
    }
    expect(fingerprints.size).toBe(84);

    // Verify valid RIFF WAV bytes & deterministic waveform peaks
    const popPcm = synthesizeSfxPcm("pop-soft", { sampleRate: 24000 })!;
    const wav = encodePcmToWavBytes(popPcm);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE");
    expect(wav.byteLength).toBe(44 + popPcm.left.length * 4);

    const peaks = getSfxWaveformPeaks("war-drum", 24);
    expect(peaks.length).toBe(24);
    expect(peaks.every((p) => p >= 0.05 && p <= 1)).toBe(true);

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
    expect(searchAll.totalCatalog).toBe(85);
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
});
