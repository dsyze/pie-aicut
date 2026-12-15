import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { AudioMixConfig, TrackAudioQcResultDto } from "../tauri-bridge";
import { bgmFilter, measureWebMix } from "./web-audio-qc";

const raw: TrackAudioQcResultDto[] = ["voice", "bgm"].map(kind => ({
  kind, file: kind, id: kind, exists: true, metrics: null, warnings: [], whistles: [], silences: [],
}));
const config: AudioMixConfig = {
  videoPath: "", outPath: "", totalDurationSec: 3,
  voiceClips: [{ file: "voice", startSec: 1, durationSec: 1 }],
  bgm: { file: "bgm", loopBgm: false, openGain: 0.07, duckGain: 0.32 },
};

describe("web audio QC", () => {
  it("uses real voice and loud video windows, ignoring SFX and quiet video", () => {
    const tr = { file: "", id: "", startSec: 2, durationSec: 1 };
    const spec = { file: "", openGain: 1, duckGain: 0.2, fadeSec: 0.1 };
    const filter = bgmFilter(spec, [
      { ...tr, kind: "voice" }, { ...tr, startSec: 5, kind: "video", gain: 0.35 },
      { ...tr, startSec: 7, kind: "sfx" }, { ...tr, startSec: 8, kind: "video", gain: 0.2 },
    ], 1.5);
    expect(filter).toContain("PTS+1.500/TB");
    expect(filter).toContain("between(t,1.900,3.100)");
    expect(filter).toContain("between(t,4.900,6.100)");
    expect(filter.match(/between/g)).toHaveLength(2);
  });

  it("keeps raw metrics when FFmpeg is unavailable", async () => {
    const result = await measureWebMix(raw, config, undefined, {
      tempo: () => [], speed: () => [],
      run: async () => { throw new Error("unavailable"); },
    });
    expect(result.balance.pass).toBeNull();
    expect(result.measurementError).toContain("unavailable");
    expect(result.trackMetrics[0]?.effective).toBeNull();
  });

  it.skipIf(spawnSync("ffmpeg", ["-version"]).status !== 0)("measures filtered stereo levels in the same time window", async () => {
    const result = await measureWebMix(raw, config, undefined, {
      tempo: () => [], speed: () => [],
      run: async (_args, graph, outputs) => {
        const inputs = [-14, -20].flatMap(db => {
          const wave = `${10 ** (db / 20) * Math.SQRT2}*sin(2*PI*440*t)`;
          return ["-f", "lavfi", "-i", `aevalsrc=${wave}|${wave}:d=3:s=48000`];
        });
        const run = spawnSync("ffmpeg", ["-hide_banner", ...inputs, "-filter_complex", graph,
          ...outputs.flatMap(o => ["-map", o]), "-f", "null", "-"], { encoding: "utf8" });
        return { code: run.status ?? 1, stderr: run.stderr };
      },
    });
    expect(result.measurementError).toBeUndefined();
    expect(result.balance.bgmUnderVoiceDb).toBeCloseTo(29.098, 2);
    expect(result.balance.pass).toBe(true);
    expect(result.trackMetrics[1]?.effective?.rmsDb).toBeCloseTo(-43.098, 2);
  });
});
