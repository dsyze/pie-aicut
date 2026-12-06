import { describe, expect, it } from "vitest";
import {
  computeProjectTimeline,
  createChinaStarterProject,
  findSceneAtTime,
  MappieProjectSchema,
  resolveTimeAnchor,
} from "./index.js";

describe("@mappie/schema", () => {
  it("validates the built-in China starter project", () => {
    const project = createChinaStarterProject();
    expect(() => MappieProjectSchema.parse(project)).not.toThrow();
    expect(project.scenes).toHaveLength(2);
    expect(project.places.length).toBeGreaterThanOrEqual(8);
  });

  it("computes deterministic timeline totals and finds scenes", () => {
    const project = createChinaStarterProject();
    const tl = computeProjectTimeline(project);
    expect(tl.totalDurationSec).toBeCloseTo(16.0, 5);
    expect(tl.totalFrames).toBe(480);
    expect(findSceneAtTime(tl, 0.5).scene.id).toBe("S01");
    expect(findSceneAtTime(tl, 8.5).scene.id).toBe("S02");
  });

  it("resolves keyword, percentage, and second time anchors", () => {
    const captions = [
      { text: "十月十日晚上", start: 0.0, end: 2.0 },
      { text: "起义军占领武昌", start: 4.5, end: 7.0 },
    ];
    expect(resolveTimeAnchor({ sec: 3.2 }, 10, captions, 0.3)).toEqual({ sec: 3.2, matched: true });
    expect(resolveTimeAnchor({ pct: 0.5 }, 10, captions, 0.3)).toEqual({ sec: 5.0, matched: true });
    expect(resolveTimeAnchor({ keyword: "占领武昌", offsetSec: 0.5 }, 10, captions, 0.3)).toEqual({
      sec: 5.3,
      matched: true,
    });
    expect(resolveTimeAnchor({ keyword: "不存在的词" }, 10, captions, 0.3)).toEqual({
      sec: 0.3,
      matched: false,
    });
  });

  it("supports optional place labelOffset and independent 9:16 portrait camera916", () => {
    const project = createChinaStarterProject();
    project.places[0]!.labelOffset = "top";
    project.scenes[0]!.camera916 = [
      { at: { sec: 0 }, center: [114.3, 30.55], widthKm: 900, pitchDeg: 0, bearingDeg: 0, ease: "easeInOutCubic" },
    ];
    const parsed = MappieProjectSchema.parse(project);
    expect(parsed.places[0]!.labelOffset).toBe("top");
    expect(parsed.scenes[0]!.camera916).toHaveLength(1);
    expect(parsed.scenes[0]!.camera916![0]!.widthKm).toBe(900);
  });
});
