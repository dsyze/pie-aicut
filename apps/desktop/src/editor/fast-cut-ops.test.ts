import { describe, expect, it } from "vitest";
import {
  computeProjectTimeline,
  createBlankStudioProject,
  createFastCutLaunchProject,
  resolveSceneAnchorSec,
  type MappieProject,
} from "@mappie/schema";
import { applyProjectPatchOps } from "./agent-bridge";
import { applyKineticSequence, applySetBeatGrid, buildBeatGrid } from "./fast-cut-ops";

function blank(): MappieProject {
  const p = createBlankStudioProject();
  return { ...p, scenes: p.scenes.map((s) => ({ ...s, voice: { ...s.voice, durationSec: 12 } })) };
}

describe("buildBeatGrid", () => {
  it("offsets and loops a beat report up to the project length", () => {
    const g = buildBeatGrid(
      { bpm: 120, beats: [0.5, 1, 1.5], downbeats: [0.5], durationSec: 2 },
      { offsetSec: 1, loop: true, totalDurationSec: 6, source: "bgm.mp3" },
    );
    expect(g.beats).toEqual([1.5, 2, 2.5, 3.5, 4, 4.5, 5.5, 6]);
    expect(g.downbeats).toEqual([1.5, 3.5, 5.5]);
    expect(g.source).toBe("bgm.mp3");
  });

  it("does not loop when loop is false", () => {
    const g = buildBeatGrid({ bpm: 120, beats: [0.5, 1], durationSec: 2 }, { loop: false, totalDurationSec: 10 });
    expect(g.beats).toEqual([0.5, 1]);
  });
});

describe("set_beat_grid", () => {
  it("generates a metronome grid from bpm with 4/4 downbeats", () => {
    const next = applySetBeatGrid(blank(), { op: "set_beat_grid", bpm: 120, startSec: 0.25 });
    if (typeof next === "string") throw new Error(next);
    const g = next.audio.beatGrid!;
    expect(g.beats.slice(0, 4)).toEqual([0.25, 0.75, 1.25, 1.75]);
    expect(g.downbeats!.slice(0, 2)).toEqual([0.25, 2.25]);
  });

  it("derives bpm from explicit beats and can clear", () => {
    const next = applySetBeatGrid(blank(), { op: "set_beat_grid", beats: [1, 1.5, 2, 2.5] });
    if (typeof next === "string") throw new Error(next);
    expect(next.audio.beatGrid!.bpm).toBeCloseTo(120);
    const cleared = applySetBeatGrid(next, { op: "set_beat_grid", clear: true });
    if (typeof cleared === "string") throw new Error(cleared);
    expect(cleared.audio.beatGrid).toBeUndefined();
  });

  it("rejects a missing bpm without beats", () => {
    expect(typeof applySetBeatGrid(blank(), { op: "set_beat_grid" })).toBe("string");
  });
});

describe("kinetic_sequence", () => {
  const withGrid = () => {
    const p = applySetBeatGrid(blank(), { op: "set_beat_grid", bpm: 120 });
    if (typeof p === "string") throw new Error(p);
    return p;
  };

  it("lays out a beat-synced word-slam card with per-word sfx and hit effects", () => {
    const p = withGrid();
    const sceneId = p.scenes[0]!.id;
    const next = applyKineticSequence(p, {
      op: "kinetic_sequence",
      sceneId,
      id: "hook",
      words: ["一", "二", { text: "三", highlight: true }],
      startBeat: 2,
      beatsPerWord: 2,
      sfx: "click-crisp",
      hitEffects: ["flash", "zoom-punch"],
      hitEvery: 2,
    });
    if (typeof next === "string") throw new Error(next);
    const scene = next.scenes[0]!;
    const card = scene.motionCards!.find((c) => c.id === "hook")!;
    expect(card.template).toBe("kinetic-type");
    expect(card.kineticMode).toBe("word-slam");
    expect(card.items!.map((it) => it.at)).toEqual([{ beat: 2 }, { beat: 4 }, { beat: 6 }]);
    expect(card.to).toEqual({ beat: 8 });
    expect(scene.sfxEvents!.filter((e) => e.id.startsWith("hook_w"))).toHaveLength(3);
    // words 1 and 3 get flash + zoom-punch
    expect(scene.effects!.filter((e) => (e.params as Record<string, unknown>).sequence === "hook")).toHaveLength(4);

    // Re-running with the same id replaces instead of duplicating.
    const again = applyKineticSequence(next, { op: "kinetic_sequence", sceneId, id: "hook", words: ["A", "B"], startBeat: 0, sfx: "pop-soft" });
    if (typeof again === "string") throw new Error(again);
    const s2 = again.scenes[0]!;
    expect(s2.motionCards!.filter((c) => c.id === "hook")).toHaveLength(1);
    expect(s2.sfxEvents!.filter((e) => e.id.startsWith("hook_w"))).toHaveLength(2);
    expect(s2.effects!.filter((e) => (e.params as Record<string, unknown>).sequence === "hook")).toHaveLength(0);
  });

  it("spreads words evenly without a beat grid", () => {
    const p = blank();
    const next = applyKineticSequence(p, { op: "kinetic_sequence", sceneId: p.scenes[0]!.id, words: ["a", "b", "c", "d"], from: { sec: 1 }, to: { sec: 5 } });
    if (typeof next === "string") throw new Error(next);
    const card = next.scenes[0]!.motionCards!.at(-1)!;
    expect(card.items!.map((it) => it.at)).toEqual([{ sec: 1 }, { sec: 2 }, { sec: 3 }, { sec: 4 }]);
  });

  it("errors on startBeat without a grid or beyond the grid", () => {
    const p = blank();
    expect(applyKineticSequence(p, { op: "kinetic_sequence", sceneId: p.scenes[0]!.id, words: ["a"], startBeat: 0 })).toMatch(/beatGrid/);
    const g = withGrid();
    expect(applyKineticSequence(g, { op: "kinetic_sequence", sceneId: g.scenes[0]!.id, words: ["a", "b"], startBeat: 9999 })).toMatch(/节拍不足/);
  });

  it("is reachable through project_apply_patch and stays schema-valid", () => {
    const p = blank();
    const res = applyProjectPatchOps(p, [
      { op: "set_beat_grid", bpm: 128 },
      { op: "kinetic_sequence", sceneId: p.scenes[0]!.id, mode: "swap", title: "让 AI", words: ["审片", "改片", "导出"], startBeat: 1, beatsPerWord: 4 },
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const tl = computeProjectTimeline(res.project);
    const card = res.project.scenes[0]!.motionCards!.at(-1)!;
    expect(resolveSceneAnchorSec(res.project, tl.scenes[0]!, card.items![1]!.at!)).toBeCloseTo((60 / 128) * 5, 2);
  });
});

describe("template-fast-cut-launch through the patch pipeline", () => {
  it("round-trips through applyProjectPatchOps unchanged", () => {
    const res = applyProjectPatchOps(createFastCutLaunchProject(), []);
    expect(res.ok).toBe(true);
  });
});
