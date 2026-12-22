import { describe, expect, it } from "vitest";
import {
  computeProjectTimeline,
  createChinaStarterProject,
  findSceneAtTime,
  MappieProjectSchema,
  PORTRAIT_LAYOUT_DEFAULTS,
  PortraitLayoutSchema,
  resolveTimeAnchor,
  VideoClipOverlaySchema,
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

  it("keeps the portrait layout opt-in and preserves per-scene overrides on disk", () => {
    const project = createChinaStarterProject();
    expect(MappieProjectSchema.parse(project)).not.toHaveProperty("portraitLayout");
    expect(MappieProjectSchema.parse({ ...project, portraitLayout: {} }).portraitLayout).toEqual({});
    const portraitLayout = {
      ...PORTRAIT_LAYOUT_DEFAULTS,
      title: "卧推，肩膀为什么先酸？",
      label: "看肩头的位置",
      sceneLabels: { S01: "", S02: "盯住右侧箭头" },
      background: "#161719",
      captionY: 0.705,
    };
    const parsed = MappieProjectSchema.parse(JSON.parse(JSON.stringify({ ...project, portraitLayout })));
    expect(parsed.portraitLayout).toEqual(portraitLayout);
    expect(parsed.meta).toEqual(project.meta);
    expect(computeProjectTimeline(parsed).totalFrames).toBe(computeProjectTimeline(project).totalFrames);
  });

  it("rejects invalid frame positions, type sizes, and portrait colors", () => {
    for (const layout of [
      { contentY: 0.15 }, { contentY: 0.85 }, { captionY: 1.1 }, { titleY: -0.1 },
      { labelSize: 0 }, { captionSize: 257 }, { background: "#fff" }, { sceneLabels: { S02: 1 } },
    ]) {
      expect(PortraitLayoutSchema.safeParse(layout).success).toBe(false);
    }
  });

  it("validates VideoClipOverlay defaults, real-shot editing fields, and rejects invalid bounds", () => {
    const legacy = VideoClipOverlaySchema.parse({
      id: "vc1",
      file: "broll.mp4",
      from: { sec: 0 },
      to: { sec: 4 },
    });
    expect(legacy.layout).toBe("pip-right");
    expect(legacy.fit).toBe("cover");
    expect(legacy.trimInSec).toBe(0);
    expect(legacy.playbackRate).toBe(1);
    expect(legacy.volume).toBe(1);
    expect(legacy.muted).toBe(false);
    expect(legacy.fadeSec).toBeUndefined();

    const custom = VideoClipOverlaySchema.parse({
      id: "vc2",
      file: "E:/footage/interview.mp4",
      layout: "split-left",
      rect: [0.05, 0.1, 0.45, 0.8],
      fit: "contain",
      trimInSec: 12.5,
      playbackRate: 1.5,
      volume: 1.2,
      muted: true,
      fadeSec: 0,
      opacity: 0.9,
      from: { sec: 1 },
      to: { sec: 5 },
    });
    expect(custom.layout).toBe("split-left");
    expect(custom.rect).toEqual([0.05, 0.1, 0.45, 0.8]);
    expect(custom.fit).toBe("contain");
    expect(custom.playbackRate).toBe(1.5);
    expect(custom.fadeSec).toBe(0);

    expect(() =>
      VideoClipOverlaySchema.parse({
        id: "bad-rate",
        file: "a.mp4",
        playbackRate: 20,
        from: { sec: 0 },
        to: { sec: 2 },
      }),
    ).toThrow();
    expect(() =>
      VideoClipOverlaySchema.parse({
        id: "bad-vol",
        file: "a.mp4",
        volume: -0.5,
        from: { sec: 0 },
        to: { sec: 2 },
      }),
    ).toThrow();
    expect(() =>
      VideoClipOverlaySchema.parse({
        id: "bad-trim",
        file: "a.mp4",
        trimInSec: -1,
        from: { sec: 0 },
        to: { sec: 2 },
      }),
    ).toThrow();
  });

  it("accepts both { x, y } objects and [x, y] tuples in motionCard.points and parses SceneBackground gradients", () => {
    const project = createChinaStarterProject();
    const s0 = project.scenes[0]!;
    const parsed = MappieProjectSchema.parse({
      ...project,
      scenes: [
        {
          ...s0,
          background: {
            colors: ["#0f172a", "#1e293b"],
            kind: "linear",
            angleDeg: 135,
          },
          motionCards: [
            {
              id: "mc_pen",
              template: "pen-annotate",
              penShape: "arrow",
              points: [
                [0.2, 0.3],
                { x: 0.7, y: 0.6, click: true, label: "Here" },
              ],
              from: { sec: 0 },
              to: { sec: 2 },
            },
          ],
        },
        ...project.scenes.slice(1),
      ],
    });
    const pts = parsed.scenes[0]!.motionCards![0]!.points!;
    expect(pts).toEqual([
      { x: 0.2, y: 0.3 },
      { x: 0.7, y: 0.6, click: true, label: "Here" },
    ]);
    expect(parsed.scenes[0]!.background).toEqual({
      colors: ["#0f172a", "#1e293b"],
      kind: "linear",
      angleDeg: 135,
    });
  });
});
