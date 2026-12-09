import { describe, expect, it } from "vitest";
import {
  FAST_CUT_TEMPLATE_BEATS,
  MappieProjectSchema,
  computeProjectTimeline,
  createFastCutLaunchProject,
  findKeywordTime,
  resolveSceneAnchorSec,
  resolveTimeAnchor,
  type CaptionCue,
} from "./index.js";

describe("beat & word time anchors", () => {
  it("resolves { beat: n } against the beat grid relative to the scene start", () => {
    const beats = [0.5, 1, 1.5, 2, 2.5, 3];
    expect(resolveTimeAnchor({ beat: 2 }, 10, [], 0, { beats, sceneStartSec: 1 }).sec).toBeCloseTo(0.5);
    expect(resolveTimeAnchor({ beat: 2, offsetSec: 0.1 }, 10, [], 0, { beats, sceneStartSec: 1 }).sec).toBeCloseTo(0.6);
  });

  it("falls back to the lead when the beat grid is missing or too short", () => {
    const r = resolveTimeAnchor({ beat: 99 }, 10, [], 0.4, { beats: [0.5], sceneStartSec: 0 });
    expect(r.sec).toBeCloseTo(0.4);
    expect(r.matched).toBe(false);
    expect(resolveTimeAnchor({ beat: 0 }, 10, [], 0.3).matched).toBe(false);
  });

  it("uses word timestamps for keyword anchors and supports occurrence", () => {
    const cues: CaptionCue[] = [
      {
        text: "一键导出，再一键导出",
        start: 1,
        end: 3,
        words: [
          { text: "一键", start: 1, end: 1.3 },
          { text: "导出，", start: 1.3, end: 1.8 },
          { text: "再", start: 1.8, end: 2 },
          { text: "一键", start: 2, end: 2.3 },
          { text: "导出", start: 2.3, end: 2.8 },
        ],
      },
    ];
    expect(findKeywordTime(cues, "导出")).toBeCloseTo(1.3);
    expect(findKeywordTime(cues, "导出", 2)).toBeCloseTo(2.3);
    // Without words the cue start is used (legacy behaviour).
    expect(findKeywordTime([{ text: "一键导出", start: 4, end: 5 }], "导出")).toBeCloseTo(4);
  });
});

describe("template-fast-cut-launch", () => {
  const project = createFastCutLaunchProject();

  it("is schema-valid and carries the BGM beat grid", () => {
    const reparsed = MappieProjectSchema.parse(JSON.parse(JSON.stringify(project)));
    expect(reparsed.audio.beatGrid?.beats.length).toBe(FAST_CUT_TEMPLATE_BEATS.length);
    expect(reparsed.audio.beatGrid?.bpm).toBeCloseTo(130.4);
    expect(reparsed.captionStyle).toBe("karaoke");
  });

  it("uses every kinetic-type mode", () => {
    const modes = new Set(project.scenes.flatMap((s) => (s.motionCards ?? []).map((c) => c.kineticMode)));
    for (const m of ["word-slam", "mask", "stagger", "swap", "hero-number"]) expect(modes.has(m as never)).toBe(true);
  });

  it("cuts every scene exactly on a downbeat and resolves all beat anchors inside their scene", () => {
    const tl = computeProjectTimeline(project);
    const downbeats = project.audio.beatGrid!.downbeats!;
    for (const ts of tl.scenes.slice(1)) {
      const nearest = Math.min(...downbeats.map((d) => Math.abs(d - ts.startSec)));
      expect(nearest, `${ts.scene.id} starts off-beat`).toBeLessThan(0.002);
    }
    for (const ts of tl.scenes) {
      const anchors = [
        ...(ts.scene.motionCards ?? []).flatMap((c) => [c.from, ...(c.items ?? []).flatMap((it) => (it.at ? [it.at] : []))]),
        ...(ts.scene.sfxEvents ?? []).map((e) => e.at),
        ...(ts.scene.effects ?? []).flatMap((e) => (e.from ? [e.from] : [])),
      ];
      for (const a of anchors) {
        if (!("beat" in a)) continue;
        const sec = resolveSceneAnchorSec(project, ts, a);
        expect(sec, `${ts.scene.id} beat ${a.beat}`).toBeGreaterThanOrEqual(-0.001);
        expect(sec, `${ts.scene.id} beat ${a.beat}`).toBeLessThan(ts.durationSec);
      }
    }
  });
});
