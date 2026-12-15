import { computeProjectTimeline, MappieProjectSchema, upcastV1ToV2 } from "@mappie/schema";
import { describe, expect, it } from "vitest";
import { MapPieEngine } from "./engine.js";
import type { LayoutElementBox } from "./overlay-canvas.js";
import { inspectSafeArea, safeAreaZones } from "./safe-area.js";

const title: LayoutElementBox = {
  id: "heading", kind: "text-clip", label: "标题", opacity: 1,
  x: 440, y: 66, width: 200, height: 60, normBox: [440 / 1080, 66 / 1920, 200 / 1080, 60 / 1920],
};
const caption: LayoutElementBox = {
  ...title, kind: "caption", id: "active-caption", label: "一二三四五六七八九十甲乙丙", y: 1314,
};
const project = {
  schemaVersion: 1, meta: { id: "p", title: "测试", aspect: "9:16" },
  scenes: [{ id: "s", voice: { durationSec: 5 } }],
};

describe("portrait safe areas", () => {
  it("reports the occluded fraction of the element rather than canvas area", () => {
    const card = { ...title, kind: "motion-card" as const, id: "card", x: 880, y: 900 };
    expect(inspectSafeArea([title, card], 1080, 1920, "douyin")).toMatchObject([
      { code: "SAFE_AREA_VIOLATION", zone: "top", elementId: "heading", overlapRatio: 1 },
      { code: "SAFE_AREA_VIOLATION", zone: "right", elementId: "card", overlapRatio: 0.5 },
    ]);
    expect(inspectSafeArea([title], 1920, 1080, "douyin")).toEqual([]);
    expect(inspectSafeArea([{ ...title, opacity: 0 }], 1080, 1920, "douyin")).toEqual([]);
    expect(safeAreaZones("douyin", 540, 960)[1].width).toBe(50);
  });

  it("checks each visible line, width, and regular caption position separately", () => {
    const check = (changes: Partial<LayoutElementBox>, max = 12) =>
      inspectSafeArea([{ ...caption, ...changes }], 1080, 1920, "douyin", max);
    expect(check({})).toMatchObject([{ code: "CAPTION_TOO_LONG" }]);
    expect(check({}, 13)).toEqual([]);
    expect(check({ label: "一二三四五六七\n八九十甲乙丙" })).toMatchObject([{ code: "CAPTION_MULTILINE" }]);
    expect(check({ label: "字", width: 1020, x: 30 }).some((d) => d.code === "CAPTION_MULTILINE")).toBe(true);
    expect(check({ label: "字", y: 800 })).toMatchObject([{ code: "CAPTION_POSITION", severity: "info" }]);
  });

  it("preserves opt-in profiles in v2 and rejects invalid settings", () => {
    for (const safeArea of ["douyin", "xhs", "wechat-channels", "generic"]) {
      const meta = { ...project.meta, safeArea, maxCaptionCharsPerLine: 14 };
      expect(upcastV1ToV2(MappieProjectSchema.parse({ ...project, meta })).meta).toMatchObject(meta);
    }
    for (const invalid of [{ safeArea: "bad" }, { maxCaptionCharsPerLine: 0 }, { maxCaptionCharsPerLine: 201 }]) {
      expect(MappieProjectSchema.safeParse({ ...project, meta: { ...project.meta, ...invalid } }).success).toBe(false);
    }
  });

  it("adds structured frame warnings only when enabled, independently of editor guides", () => {
    const p = MappieProjectSchema.parse(project);
    const engine: MapPieEngine = Object.assign(Object.create(MapPieEngine.prototype), {
      project: p, timeline: computeProjectTimeline(p), activeAspect: "9:16", showSafeZone: false,
      currentTimeSec: 0, lastLayoutElements: [title, caption], lastMapWarnings: [], lastCollisions: [],
      resize() {}, renderAt() {},
    });
    expect(engine.inspectLayoutAt(0).safeAreaDiagnostics).toBeUndefined();
    p.meta.safeArea = "douyin";
    const frame = engine.inspectLayoutAt(0);
    expect(frame.warnings).toContainEqual(expect.stringContaining("SAFE_AREA_VIOLATION [heading]"));
    expect(frame.safeAreaDiagnostics?.map((d) => d.code)).toEqual(["SAFE_AREA_VIOLATION", "CAPTION_TOO_LONG"]);
    expect(engine.inspectLayoutAt(0, { aspect: "16:9" }).safeAreaDiagnostics).toBeUndefined();
  });
});
