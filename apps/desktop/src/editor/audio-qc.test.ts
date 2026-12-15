import { describe, expect, it, vi } from "vitest";
import { MappieProjectSchema } from "@mappie/schema";
import { runProjectAudioQc } from "./audio-qc";
import { inspectAudioMixQc } from "../tauri-bridge";

vi.mock("../tauri-bridge", async importOriginal => ({
  ...await importOriginal<typeof import("../tauri-bridge")>(), inspectAudioMixQc: vi.fn(),
}));

const project = MappieProjectSchema.parse({
  schemaVersion: 1, meta: { id: "p", title: "test", aspect: "9:16" },
  audio: { bgm: { file: "music.wav", openGain: 0.07 } },
  scenes: [{ id: "s", leadSec: 0, tailSec: 0,
    voice: { durationSec: 4, narration: "原声", captions: [{ start: 0, end: 2, text: "原声" }] },
    videoClips: ["a", "b"].map(id => ({
      id, file: "a.mp4", from: { sec: 0 }, to: { sec: 4 }, volume: 0.8, trimInSec: 3,
      muted: id === "b", playbackRate: 2,
    })),
  }],
});

describe("audio QC project integration", () => {
  it.each([true, false])("uses the export interval and measured original audio (audible=%s)", async audible => {
    const mock = vi.mocked(inspectAudioMixQc);
    mock.mockResolvedValueOnce({
      trackMetrics: [{ kind: "video", id: "video:s:a", effective: audible ? { peakDb: -10 } : null }],
    } as Awaited<ReturnType<typeof inspectAudioMixQc>>);
    const options = { startSec: 1, endSec: 2, minBgmUnderVoiceDb: 15 };
    const result = await runProjectAudioQc(project, "D:/test/p.mappie.json", options);
    expect(mock).toHaveBeenLastCalledWith(expect.objectContaining({
      totalDurationSec: 1,
      videoAudioClips: [expect.objectContaining({ gain: 0.8, sourceOffsetSec: 5, durationSec: 1 })],
      bgm: expect.objectContaining({ openGain: 0.07, sourceOffsetSec: 1 }),
    }), [
      expect.objectContaining({ id: "video:s:a", durationSec: 1 }),
      expect.objectContaining({ id: "bgm:main", durationSec: 1 }),
    ], options);
    expect(result.timelineIssues.some(issue => issue.code === "voice_file_unbound")).toBe(!audible);
  });
});
