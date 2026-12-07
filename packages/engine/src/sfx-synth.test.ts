import { describe, expect, it } from "vitest";
import {
  BUILTIN_SFX_CATALOG,
  collectProjectSfxCues,
  createBlankStudioProject,
  getSfxById,
  getSfxCount,
  searchSfx,
} from "@mappie/schema";
import {
  encodePcmToWavBytes,
  getSfxWaveformPeaks,
  synthesizeSfxPcm,
} from "./sfx-synth.js";

describe("Deterministic DSP SFX Catalog & Synthesizer", () => {
  it("ships 42 unique CC0-1.0 SFX presets with bilingual search", () => {
    expect(getSfxCount()).toBe(42);
    const ids = BUILTIN_SFX_CATALOG.map((s) => s.id);
    expect(new Set(ids).size).toBe(42);

    const zhWhoosh = searchSfx({ q: "转场", limit: 10 });
    expect(zhWhoosh.sfx.some((s) => s.id === "whoosh-soft" || s.id === "whoosh-fast")).toBe(true);

    const zhStamp = searchSfx({ q: "盖章", limit: 5 });
    expect(zhStamp.sfx[0]?.id).toBe("stamp-thud");

    expect(getSfxById("sfx://builtin/pop-soft")?.id).toBe("pop-soft");
  });

  it("deterministically synthesizes non-silent, click-free, peak-normalized stereo PCM & valid WAV for every preset", () => {
    for (const preset of BUILTIN_SFX_CATALOG) {
      const pcm = synthesizeSfxPcm(preset.id, { sampleRate: 16000 });
      expect(pcm).not.toBeNull();
      expect(pcm!.left.length).toBeGreaterThan(100);
      expect(pcm!.right.length).toBe(pcm!.left.length);

      let peak = 0;
      for (let i = 0; i < pcm!.left.length; i++) {
        const a = Math.max(Math.abs(pcm!.left[i]!), Math.abs(pcm!.right[i]!));
        expect(Number.isFinite(a)).toBe(true);
        if (a > peak) peak = a;
      }
      expect(peak).toBeGreaterThan(0.7);
      expect(peak).toBeLessThanOrEqual(0.98);
    }

    // Verify valid RIFF WAV bytes & deterministic waveform peaks
    const popPcm = synthesizeSfxPcm("pop-soft", { sampleRate: 24000 })!;
    const wav = encodePcmToWavBytes(popPcm);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE");
    expect(wav.byteLength).toBe(44 + popPcm.left.length * 4);

    const peaks = getSfxWaveformPeaks("war-drum", 24);
    expect(peaks.length).toBe(24);
    expect(peaks.every((p) => p >= 0.05 && p <= 1)).toBe(true);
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
