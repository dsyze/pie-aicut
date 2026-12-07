import { describe, expect, it } from "vitest";
import {
  createAiScienceDemoProject,
  createChinaStarterProject,
  evaluateTimelineV2,
  StudioProjectV2Schema,
  upcastV1ToV2,
  type StudioProjectV2,
} from "./index.js";

describe("Milestone 7 Schema v2 & DAG timeline evaluator", () => {
  it("losslessly upcasts v1 projects and AI science demo to Schema v2", () => {
    const starterV2 = upcastV1ToV2(createChinaStarterProject());
    expect(StudioProjectV2Schema.safeParse(starterV2).success).toBe(true);
    const starterEval = evaluateTimelineV2(starterV2);
    expect(starterEval.warnings).toHaveLength(0);
    expect(starterEval.totalDurationSec).toBeCloseTo(16.0, 2);

    const sciV1 = createAiScienceDemoProject();
    expect(sciV1.scenes).toHaveLength(3);
    const sciV2 = upcastV1ToV2(sciV1);
    const gfxTrack = sciV2.tracks.find((t) => t.id === "t_gfx");
    const vidTrack = sciV2.tracks.find((t) => t.id === "t_video");
    expect(gfxTrack?.clips.length).toBeGreaterThanOrEqual(5);
    expect(vidTrack?.clips.length).toBe(1);
    const sciEval = evaluateTimelineV2(sciV2);
    expect(sciEval.warnings).toHaveLength(0);
    expect(sciEval.totalDurationSec).toBeGreaterThan(15);
  });

  it("resolves afterClip, captionKeyword, and safely guards cyclic dependencies", () => {
    const projectV2: StudioProjectV2 = StudioProjectV2Schema.parse({
      schemaVersion: 2,
      meta: { id: "dag-test", title: "DAG Test", fps: 30, aspect: "16:9", resolution: [1920, 1080] },
      tracks: [
        {
          id: "t_vo",
          kind: "audio-voice",
          name: "VO",
          clips: [
            {
              id: "vo_1",
              layerKind: "audio-voice",
              start: { absSec: 0 },
              durationSec: 12,
              props: {
                absStartHint: 0,
                captions: [{ text: "注意力权重核心矩阵乘法", start: 4.5, end: 8.0 }],
              },
            },
          ],
        },
        {
          id: "t_vis",
          kind: "visual",
          name: "Visual",
          clips: [
            { id: "c1", layerKind: "map", start: { absSec: 0 }, durationSec: 4.0, props: {} },
            {
              id: "c2",
              layerKind: "video",
              start: { afterClip: "c1", overlapSec: 0.5 },
              durationSec: 3.0,
              props: {},
            },
            {
              id: "c3",
              layerKind: "motion-card",
              start: { captionKeyword: "核心矩阵", offsetSec: 0.25 },
              durationSec: 3.0,
              props: {},
            },
            {
              id: "cyc_a",
              layerKind: "motion-card",
              start: { afterClip: "cyc_b" },
              durationSec: 1.0,
              props: {},
            },
            {
              id: "cyc_b",
              layerKind: "motion-card",
              start: { afterClip: "cyc_a" },
              durationSec: 1.0,
              props: {},
            },
          ],
        },
      ],
    });

    const res = evaluateTimelineV2(projectV2);
    const c2 = res.clips.find((c) => c.clip.id === "c2");
    const c3 = res.clips.find((c) => c.clip.id === "c3");
    expect(c2?.startSec).toBeCloseTo(3.5, 2);
    expect(c2?.endSec).toBeCloseTo(6.5, 2);
    expect(c3?.startSec).toBeCloseTo(4.75, 2);
    expect(res.warnings.some((w) => w.includes("Cyclic"))).toBe(true);
  });
});
