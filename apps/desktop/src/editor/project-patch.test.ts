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
  it("replaces and removes the portrait layout without editing the shared timeline", () => {
    const { p } = harness();
    const layout = { title: "肩部特写", sceneLabels: { [p.scenes[0]!.id]: "对比两组的肩头位置" }, captionY: 0.72 };
    const set = applyProjectPatchOps(p, [{ op: "set_portrait_layout", layout }]);
    if (!set.ok) throw new Error(set.error);
    expect(set.project).toEqual({ ...p, portraitLayout: layout });
    const reset = applyProjectPatchOps(set.project, [{ op: "set_portrait_layout", layout: {} }]);
    expect(reset.ok && reset.project.portraitLayout).toEqual({});
    const removed = applyProjectPatchOps(set.project, [{ op: "set_portrait_layout", layout: null }]);
    expect(removed.ok && removed.project).toEqual(p);
    expect(set.project.portraitLayout).toEqual(layout);
  });

  it("rejects invalid layout overrides atomically, including typos", async () => {
    const { host, commitProject } = harness();
    for (const layout of [{ contentY: 0.95 }, { captionY: -0.1 }, { titleSize: 0 }, { labelYy: 0.5 }]) {
      const result = await executeAgentBridgeCommandAsync("project_apply_patch", { ops: [
        { op: "set_audio_bgm", patch: null }, { op: "set_portrait_layout", layout },
      ] }, host);
      expect(!result.ok && result.error).toMatch(/ops\[1\].*set_portrait_layout/);
    }
    expect(commitProject).not.toHaveBeenCalled();
  });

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

  it("upserts and deletes scene3d clips and reports them in project_get_context", async () => {
    const { p, host, commitProject } = harness();
    const sid = p.scenes[0]!.id;
    const addRes = await executeAgentBridgeCommandAsync(
      "project_apply_patch",
      {
        ops: [
          {
            op: "upsert_scene3d_clip",
            sceneId: sid,
            clip: {
              id: "hero3d",
              title: "Hero",
              script: "builtin://hero-showcase",
              studio: "cyber-dark",
              from: { sec: 0 },
              to: { sec: 3 },
            },
          },
        ],
      },
      host,
    );
    expect(addRes.ok).toBe(true);
    const updated = commitProject.mock.calls[0]![0];
    expect(updated.scenes[0]!.scene3dClips).toHaveLength(1);
    expect(updated.scenes[0]!.scene3dClips![0]!.studio).toBe("cyber-dark");

    const updatedHost = {
      ...host,
      getProject: () => updated,
      getCurrentTimeSec: () => 1,
      getReviewDoc: () => ({
        schemaVersion: 1,
        projectId: updated.meta.id,
        projectTitle: updated.meta.title,
        notes: [],
      }),
    } as AgentBridgeHost;
    const ctxRes = await executeAgentBridgeCommandAsync("project_get_context", { sceneId: sid }, updatedHost);
    expect(ctxRes.ok).toBe(true);
    if (ctxRes.ok) {
      expect((ctxRes.data as { scene3dClips: Array<{ id: string }> }).scene3dClips).toEqual([
        expect.objectContaining({ id: "hero3d", studio: "cyber-dark" }),
      ]);
    }

    const delRes = await executeAgentBridgeCommandAsync(
      "project_apply_patch",
      { ops: [{ op: "delete_scene3d_clip", sceneId: sid, clipId: "hero3d" }] },
      updatedHost,
    );
    expect(delRes.ok).toBe(true);
    expect(commitProject.mock.calls[1]![0].scenes[0]!.scene3dClips).toHaveLength(0);
  });
});
