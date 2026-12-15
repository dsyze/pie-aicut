import { describe, expect, it, vi } from "vitest";
import { createBlankStudioProject, type MappieProject } from "@mappie/schema";
import { applyProjectPatchOps, executeAgentBridgeCommandAsync, type AgentBridgeHost } from "./agent-bridge";

function harness() {
  const p = createBlankStudioProject();
  p.audio.bgm = { file: "soft.wav", duckGain: 0.1, openGain: 0.5, loop: true, fadeSec: 0.2 };
  p.audio.beatGrid = { bpm: 120, beats: [0, 0.5] };
  p.audio.pronunciations = { "行": "航" };
  const commitProject = vi.fn((_next: MappieProject) => {});
  const host = { getProject: () => p, getCollisionCount: () => 0, commitProject } as unknown as AgentBridgeHost;
  return { p, host, commitProject };
}

describe("incremental agent patches", () => {
  it("updates gains, effects and meta in a single commit without replacing unrelated fields", async () => {
    const { p, host, commitProject } = harness();
    const result = await executeAgentBridgeCommandAsync("project_apply_patch", { ops: [
      { op: "set_audio_bgm", patch: { openGain: 0.07 } },
      { op: "update_project_meta", patch: { title: "口播样片" } },
      { op: "set_project_effects", effects: [{ asset: "asset://official/effect-letterbox" }] },
    ] }, host);
    expect(result.ok).toBe(true);
    expect(commitProject).toHaveBeenCalledOnce();
    const next = commitProject.mock.calls[0]![0];
    expect(next.audio).toEqual({ ...p.audio, bgm: { ...p.audio.bgm, openGain: 0.07 } });
    expect(next.effects?.[0]?.asset).toBe("asset://official/effect-letterbox");
    expect(next.meta).toEqual({ ...p.meta, title: "口播样片" });
    expect(p.audio.bgm!.openGain).toBe(0.5);
  });

  it("merges partial voice updates and allows explicitly unbinding narration", () => {
    const { p } = harness();
    const s = p.scenes[0]!;
    s.voice = { durationSec: 3, file: "a.wav", narration: "甲", captions: [{ text: "甲", start: 0, end: 1 }] };
    const r = applyProjectPatchOps(p, [
      { op: "update_scene", sceneId: s.id, patch: { voice: { durationSec: 4 } } },
      { op: "update_scene", sceneId: s.id, patch: { voice: { file: null } } },
      { op: "set_audio_bgm", patch: null },
    ]);
    expect(r.ok && r.project.scenes[0]!.voice).toEqual({ ...s.voice, durationSec: 4, file: undefined });
    expect(r.ok && r.project.audio.bgm).toBeUndefined();
  });

  it.each([true, false])("rejects unknown ops without committing any changes (dryRun=%s)", async (dryRun) => {
    const { host, commitProject } = harness();
    const r = await executeAgentBridgeCommandAsync("project_apply_patch", { dryRun, ops: [
      { op: "set_audio_bgm", patch: { openGain: 1 } }, { op: "set_bgm_typo" },
    ] }, host);
    expect(!r.ok && r.error).toMatch(/ops\[1\].*set_bgm_typo/);
    expect(commitProject).not.toHaveBeenCalled();
  });

  it("rejects typos, missing scenes, invalid levels and id changes", async () => {
    const { host, commitProject } = harness();
    for (const op of [
      { op: "set_audio_bgm", patch: { gain: 0.7 } }, { op: "set_audio_bgm", patch: { openGain: 1.1 } },
      { op: "update_project_meta", patch: { id: "bad" } }, { op: "update_scene", sceneId: "missing", patch: {} },
    ]) {
      const r = await executeAgentBridgeCommandAsync("project_apply_patch", { ops: [op] }, host);
      expect(!r.ok && r.error).toContain("ops[0]");
    }
    expect(commitProject).not.toHaveBeenCalled();
  });
});
