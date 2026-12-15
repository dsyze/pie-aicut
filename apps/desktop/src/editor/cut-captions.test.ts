import { describe, expect, it } from "vitest";
import { createChinaStarterProject } from "@mappie/schema";
import { applyProjectPatchOps, type TalkingHeadCutSpec } from "./agent-bridge";

function assemble(cut: Partial<TalkingHeadCutSpec>) {
  return applyProjectPatchOps(createChinaStarterProject(), [{
    op: "assemble_talking_head_cut", sourceFile: "video.mp4",
    cuts: [{ inSec: 0, outSec: 4, playbackRate: 2, ...cut }],
  }]);
}

describe("ASR → talking head captions", () => {
  it("maps raw ASR times even at zero in-point and protects words across a snapped boundary", () => {
    const result = assemble({ captions: [
      { text: "甲，乙", startSec: 1.2, endSec: 2.6, words: [
        { text: "甲", startSec: 1, endSec: 1.6 },
        { text: "，", startSec: 1.6, endSec: 2 },
        { text: "乙", startSec: 2, endSec: 3 },
      ] },
      { text: "外", startSec: 4, endSec: 5 },
    ] });
    expect(result.ok && result.project.scenes[0]!.voice.captions).toEqual([
      { text: "甲，乙", start: 0.5, end: 1.5, words: [
        { text: "甲", start: 0.5, end: 0.8 },
        { text: "，", start: 0.8, end: 1 },
        { text: "乙", start: 1, end: 1.5 },
      ] },
    ]);
  });

  it("clips out-of-range words and maps partial source cues through a speed curve", () => {
    const result = assemble({ inSec: 1, speedRamp: { keys: [
      { at: { sec: 0 }, rate: 2, ease: "linear" }, { at: { sec: 1 }, rate: 2, ease: "linear" },
    ] }, captions: [{ text: "早晚", startSec: 0, endSec: 5, words: [
      { text: "早", startSec: 0, endSec: 1 }, { text: "晚", startSec: 1.5, endSec: 5 },
    ] }] });
    expect(result.ok && result.project.scenes[0]!.voice.captions[0]).toMatchObject({
      text: "晚", words: [{ text: "晚", start: 0.25, end: expect.closeTo(1.5, 6) }],
    });
  });

  it("supports explicit time bases and retains legacy relative timing", () => {
    const captions = [{ text: "A", start: 1, end: 2 }];
    for (const [basis, start] of [["source", 0.375], ["clip", 1], [undefined, 1]] as const) {
      const r = assemble({ inSec: 0.25, captions, captionTimeBase: basis });
      expect(r.ok && r.project.scenes[0]!.voice.captions[0]!.start).toBe(start);
    }
  });

  it("preserves source orientation on each cut", () => {
    const r = applyProjectPatchOps(createChinaStarterProject(), [{
      op: "assemble_talking_head_cut", sourceFile: "source.mp4", sourceRotate: 270,
      cuts: [{ inSec: 0, outSec: 2 }, { inSec: 3, outSec: 5 }],
    }]);
    expect(r.ok && r.project.scenes.map((s) => s.videoClips?.[0]?.sourceRotate)).toEqual([270, 270]);
  });

  it("returns an indexed validation error for malformed words", () => {
    const r = assemble({ captions: [{ text: "甲", start: 0, end: 1, words: [
      { text: "甲", startSec: 1, endSec: NaN },
    ] }] });
    expect(!r.ok && r.error).toContain("cuts[0].captions[0].words[0]");
  });
});
