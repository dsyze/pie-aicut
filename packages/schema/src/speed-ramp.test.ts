import { describe, expect, it } from "vitest";
import {
  buildBeatSpeedRampKeys,
  buildSpeedAudioSegments,
  evaluateSpeedRampRate,
  getClipMediaTimeSec,
  splitSpeedRamp,
  SpeedRampSchema,
} from "./speed-ramp.js";

describe("video speed curves", () => {
  it("integrates linear speed with beat and percentage anchors", () => {
    const speedRamp = SpeedRampSchema.parse({ keys: [
      { at: { beat: 1, offsetSec: 0.25 }, rate: 1 },
      { at: { pct: 1 }, rate: 3 },
    ] });
    const ctx = { beats: [1, 2.25], clipGlobalStartSec: 2 };
    expect(getClipMediaTimeSec({ trimInSec: 5, speedRamp }, 0.5, 1.5, ctx)).toBe(5.5);
    expect(getClipMediaTimeSec({ trimInSec: 5, speedRamp }, 1, 1.5, ctx)).toBe(6.25);
    expect(getClipMediaTimeSec({ trimInSec: 5, speedRamp }, 1.5, 1.5, ctx)).toBe(7.5);
  });

  it.each(["linear", "hold", "easeIn", "easeOut", "easeInOut"])(
    "keeps the source time through a split inside a %s interval",
    (ease) => {
      const speedRamp = SpeedRampSchema.parse({ keys: [
        { at: { pct: 0.1 }, rate: 1.5, ease },
        { at: { pct: 0.85 }, rate: 4 },
      ] });
      const cut = 0.713;
      const clip = { trimInSec: 2, speedRamp };
      const [left, right] = splitSpeedRamp(speedRamp, cut, 2);
      const rightTrim = getClipMediaTimeSec(clip, cut, 2);
      for (let f = 0; f < 120; f++) {
        const t = f / 60;
        const splitTime = t < cut
          ? getClipMediaTimeSec({ trimInSec: 2, speedRamp: left }, t, cut)
          : getClipMediaTimeSec({ trimInSec: rightTrim, speedRamp: right }, t - cut, 2 - cut);
        expect(splitTime).toBeCloseTo(getClipMediaTimeSec(clip, t, 2), 10);
      }
    },
  );

  it("hits the selected beat at the peak and keeps audio segment endpoints synchronized", () => {
    const keys = buildBeatSpeedRampKeys({
      beatTimesSec: [0.5, 1, 1.5],
      clipGlobalStartSec: 0,
      clipDurationSec: 2,
      everyNthBeat: 2,
      hitHoldFrames: 3,
      preCutAccel: false,
    });
    const clip = { trimInSec: 3, speedRamp: { keys } };
    expect(evaluateSpeedRampRate(clip, 0.499, 2)).toBe(1);
    expect(evaluateSpeedRampRate(clip, 0.5, 2)).toBe(4);
    expect(evaluateSpeedRampRate(clip, 0.549, 2)).toBe(4);
    expect(evaluateSpeedRampRate(clip, 1, 2)).toBe(1);
    expect(evaluateSpeedRampRate(clip, 1.5, 2)).toBe(4);

    const from = 0.571;
    const to = 1.691;
    const segments = buildSpeedAudioSegments(clip, from, to, 2)!;
    const sourceStart = getClipMediaTimeSec(clip, from, 2);
    for (const segment of segments) {
      const end = from + segment.startSec + segment.durationSec;
      expect(segment.sourceOffsetSec + segment.durationSec * segment.playbackRate)
        .toBeCloseTo(getClipMediaTimeSec(clip, end, 2) - sourceStart, 10);
    }
  });
});
