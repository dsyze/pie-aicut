import { describe, expect, it } from "vitest";
import { findKeywordTime } from "@mappie/schema";
import {
  activeSegmentIndex,
  buildCaptionWordTimeline,
  cardEndsWithHardCut,
  chunkCaptionWords,
  computeFlashAlpha,
  computeMotionTransitionPose,
  computeShakeOffset,
  computeZoomPunchScale,
  evaluateCardTransitionPose,
  isIdentityPose,
  isMotionTransition,
  isStrobeOn,
  kineticSegments,
  maskRevealState,
  parseHeroValue,
  resolveCaptionStyle,
  resolveSegmentStarts,
  splitGlyphTokens,
} from "./index.js";

describe("kinetic-type helpers", () => {
  it("splits the title into segments when there are no items", () => {
    expect(kineticSegments({ title: "快切|卡点|爆字", items: [] }).map((s) => s.label)).toEqual(["快切", "卡点", "爆字"]);
    expect(kineticSegments({ title: "x", items: [{ label: "A" }, { label: "B" }] }).map((s) => s.label)).toEqual(["A", "B"]);
  });

  it("fills missing segment starts evenly and keeps them monotonic", () => {
    expect(resolveSegmentStarts(4, 4)).toEqual([0, 1, 2, 3]);
    const s = resolveSegmentStarts(4, 8, [0, null, null, 6]);
    expect(s).toEqual([0, 2, 4, 6]);
    const m = resolveSegmentStarts(3, 6, [2, 1, null]);
    expect(m[1]).toBeGreaterThanOrEqual(m[0]!);
    expect(activeSegmentIndex([0, 2, 4], 3)).toBe(1);
    expect(activeSegmentIndex([0, 2, 4], 9)).toBe(2);
  });

  it("parses hero numbers and glyph tokens", () => {
    expect(parseHeroValue({ label: "工具", value: 32 }, "")?.value).toBe(32);
    expect(parseHeroValue(undefined, "$1,299 起")?.value).toBe(1299);
    expect(splitGlyphTokens("AI 剪辑").map((t) => t.text).join("")).toBe("AI 剪辑");
  });

  it("mask reveal pulls through at the end of the card", () => {
    const early = maskRevealState(0.2, 4, 1);
    const late = maskRevealState(3.98, 4, 1);
    expect(late.scale).toBeGreaterThan(early.scale * 5);
  });
});

describe("beat effect envelopes", () => {
  it("shake decays to rest", () => {
    const a = computeShakeOffset({}, 0.02, 0.4);
    const b = computeShakeOffset({}, 0.399, 0.4);
    expect(Math.hypot(a.x, a.y)).toBeGreaterThan(Math.hypot(b.x, b.y));
  });

  it("zoom punch peaks after the attack and returns to 1", () => {
    expect(computeZoomPunchScale({ amount: 1.2 }, 0.05, 1)).toBeCloseTo(1.2, 2);
    expect(computeZoomPunchScale({ amount: 1.2 }, 0.6, 0)).toBeCloseTo(1, 2);
  });

  it("flash is strongest on the hit and gone after the decay", () => {
    expect(computeFlashAlpha({ intensity: 0.8 }, 0, 0.4)).toBeCloseTo(0.8, 2);
    expect(computeFlashAlpha({ intensity: 0.8, decaySec: 0.2 }, 0.5, 0.1)).toBeLessThan(0.02);
  });

  it("strobe toggles at rateHz with the duty cycle", () => {
    expect(isStrobeOn({ rateHz: 10, duty: 0.5 }, 0.01)).toBe(true);
    expect(isStrobeOn({ rateHz: 10, duty: 0.5 }, 0.07)).toBe(false);
  });
});

describe("motion transitions", () => {
  it("peaks at the cut and rests far from it", () => {
    expect(isMotionTransition("asset://official/transition-zoom-through")).toBe(true);
    expect(isMotionTransition("asset://official/transition-crossfade")).toBe(false);
    const atCut = computeMotionTransitionPose("asset://official/transition-zoom-through", "out", 1);
    const far = computeMotionTransitionPose("asset://official/transition-zoom-through", "out", 0);
    expect(atCut.scale).toBeGreaterThan(2);
    expect(far.scale).toBeCloseTo(1);
    const inStart = computeMotionTransitionPose("asset://official/transition-whip-blur", "in", 0, { direction: "left" });
    const inEnd = computeMotionTransitionPose("asset://official/transition-whip-blur", "in", 1, { direction: "left" });
    expect(Math.abs(inStart.dx)).toBeGreaterThan(Math.abs(inEnd.dx));
    expect(inEnd.dx).toBeCloseTo(0);
  });
});

describe("card enter/exit transitions", () => {
  it("keeps the legacy fade when enter/exit are unset", () => {
    const mid = evaluateCardTransitionPose({}, 1, 1, 2, false, false, 1920, 1080);
    expect(isIdentityPose(mid)).toBe(true);
    const start = evaluateCardTransitionPose({}, 0, 2, 2, false, false, 1920, 1080);
    expect(start.opacity).toBeLessThan(0.05);
  });

  it("cut means fully visible from the first frame and end-exclusive", () => {
    const p = evaluateCardTransitionPose({ enter: "cut", exit: "cut" }, 0, 2, 2, false, false, 1920, 1080);
    expect(p.opacity).toBe(1);
    expect(cardEndsWithHardCut({ exit: "cut" })).toBe(true);
    expect(cardEndsWithHardCut({})).toBe(false);
  });
});

describe("caption word timeline", () => {
  it.each([
    ["甲", "，", "乙"],
    ["甲，", "乙"],
    ["甲", "乙"],
    ["甲", "，乙"],
  ])("aligns Chinese punctuation once for both display and anchors (%s, %s)", (...tokens) => {
    const cue = {
      text: "甲，乙",
      start: 0,
      end: 1,
      words: tokens.map((text) => ({
        text, start: text.includes("乙") ? 0.5 : text === "甲" || text === "甲，" ? 0 : 0.2,
        end: text.includes("乙") ? 1 : text === "，" ? 0.5 : 0.2,
      })),
    };
    const spans = buildCaptionWordTimeline(cue);
    expect(spans.map(({ text, start }) => [text, start])).toEqual([["甲，", 0], ["乙", 0.5]]);
    expect(findKeywordTime([cue], "乙")).toBe(0.5);
  });

  it("preserves English contractions, spaces, quotes and Unicode offsets across occurrences", () => {
    const cue = {
      text: "Don't stop, “𠮷” — don't stop!",
      start: 0,
      end: 5,
      words: ["Don't", "stop", "𠮷", "don't", "stop"].map((text, i) => ({ text, start: i, end: i + 1 })),
    };
    const spans = buildCaptionWordTimeline(cue);
    expect(spans.map((s) => s.text)).toEqual(["Don't ", "stop, ", "“𠮷” — ", "don't ", "stop!"]);
    expect(spans.map((s) => cue.text.slice(s.from, s.to)).join("")).toBe(cue.text);
    expect(findKeywordTime([cue], "𠮷")).toBe(2);
    expect(findKeywordTime([cue], "stop", 2)).toBe(4);
  });

  it("falls back to estimates and the cue start for incomplete ASR words", () => {
    const cue = { text: "甲乙", start: 1, end: 3, words: [{ text: "乙", start: 2, end: 3 }] };
    expect(buildCaptionWordTimeline(cue).map((s) => s.start)).toEqual([1, 2]);
    expect(findKeywordTime([cue], "乙")).toBe(1);
  });

  it("uses word timestamps when present", () => {
    const spans = buildCaptionWordTimeline({
      text: "一键 导出",
      start: 1,
      end: 2,
      words: [
        { text: "一键", start: 1, end: 1.4 },
        { text: "导出", start: 1.5, end: 2 },
      ],
    });
    expect(spans.map((s) => s.start)).toEqual([1, 1.5]);
  });

  it("estimates timing proportionally without words and chunks short groups", () => {
    const spans = buildCaptionWordTimeline({ text: "让 AI 自己动手剪视频", start: 0, end: 2 });
    expect(spans[0]!.start).toBe(0);
    expect(spans.at(-1)!.end).toBeCloseTo(2);
    for (let i = 1; i < spans.length; i++) expect(spans[i]!.start).toBeGreaterThanOrEqual(spans[i - 1]!.start);
    for (const chunk of chunkCaptionWords(spans)) expect(chunk.length).toBeLessThanOrEqual(3);
    expect(resolveCaptionStyle(undefined, "karaoke")).toBe("karaoke");
    expect(resolveCaptionStyle("word-pop", "karaoke")).toBe("word-pop");
  });
});
