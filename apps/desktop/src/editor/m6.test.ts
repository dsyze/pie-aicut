import { describe, expect, it } from "vitest";
import { createChinaStarterProject } from "@mappie/schema";
import {
  applyProjectPatchOps,
  executeAgentBridgeCommand,
  executeAgentBridgeCommandAsync,
  type AgentBridgeHost,
} from "./agent-bridge";
import { addReviewNote, createEmptyReviewDoc, updateReviewNoteStatus } from "./review-notes";

describe("Milestone 6 Agent Bridge command executor", () => {
  it("applies structured patch ops and rejects invalid faction hex colors", () => {
    const proj = createChinaStarterProject();
    const firstPlace = proj.places[0]!;
    const firstScene = proj.scenes[0]!;

    const okRes = applyProjectPatchOps(
      proj,
      [
        { op: "update_place", placeId: firstPlace.id, patch: { labelOffset: "top" } },
        { op: "update_scene", sceneId: firstScene.id, patch: { yearLabel: "1912" } },
        { op: "update_lighting", patch: { sunAzimuthDeg: 300, exaggeration: 3.1 } },
      ],
      () => ({ [firstPlace.id]: "left" }),
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.project.places[0]!.labelOffset).toBe("top");
      expect(okRes.project.scenes[0]!.yearLabel).toBe("1912");
      expect(okRes.project.map.lighting.sunAzimuthDeg).toBe(300);
    }

    const firstFaction = Object.keys(proj.factions)[0]!;
    const badRes = applyProjectPatchOps(proj, [
      { op: "update_faction", factionId: firstFaction, patch: { fill: "not-a-hex" } },
    ]);
    expect(badRes.ok).toBe(false);
  });

  it("executes review_list_notes, project_apply_patch, review_mark_resolved, and qc_check end-to-end", () => {
    let proj = createChinaStarterProject();
    let doc = createEmptyReviewDoc(proj);
    doc = addReviewNote(doc, proj, {
      timeSec: 4.0,
      aspect: "16:9",
      regionBox: [0.4, 0.4, 0.2, 0.2],
      comment: "标注略挤，请自动避让",
    }).doc;
    let collisions = 2;

    const host: AgentBridgeHost = {
      getProject: () => proj,
      commitProject: (next) => {
        proj = next;
      },
      getAutoAvoidOffsets: () => {
        collisions = 0;
        return { [proj.places[0]!.id]: "right" };
      },
      getCollisionCount: () => collisions,
      getReviewDoc: () => doc,
      updateReviewStatus: (noteId, status, reply) => {
        doc = updateReviewNoteStatus(doc, noteId, status, reply);
        return doc.notes.find((n) => n.id === noteId) ?? null;
      },
      captureFrameForAgent: () => ({ base64: "iVBORw0KGgo=", width: 1280, height: 720, collisionCount: collisions }),
      captureStoryboardStrip: () => ({
        base64: "iVBORw0KGgo=",
        width: 1280,
        height: 720,
        timestamps: [0, 3],
      }),
      getCurrentTimeSec: () => 4.0,
      renderAt: () => collisions,
      getAspectMode: () => "16:9",
      getWorkspaceMode: () => "review",
    };

    const listRes = executeAgentBridgeCommand("review_list_notes", { status: "open" }, host);
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect((listRes.data as { count: number }).count).toBe(1);
    }

    const patchRes = executeAgentBridgeCommand(
      "project_apply_patch",
      { ops: [{ op: "auto_avoid_labels" }], summary: "四向避让" },
      host,
    );
    expect(patchRes.ok).toBe(true);
    if (patchRes.ok) {
      expect((patchRes.data as { collisionCount: number }).collisionCount).toBe(0);
    }

    const resolveRes = executeAgentBridgeCommand(
      "review_mark_resolved",
      { noteId: "r-001", reply: "已完成避让" },
      host,
    );
    expect(resolveRes.ok).toBe(true);
    expect(doc.notes[0]!.status).toBe("resolved");

    const frameRes = executeAgentBridgeCommand("render_frame_at", { timeSec: 4.0, noteId: "r-001" }, host);
    expect(frameRes.ok).toBe(true);
    if (frameRes.ok) {
      expect((frameRes.data as { base64: string }).base64).toBe("iVBORw0KGgo=");
    }
  });

  it("supports upsert_video_clip, split_video_clip with playbackRate trimInSec math, and delete_video_clip", () => {
    const proj = createChinaStarterProject();
    const sceneId = proj.scenes[0]!.id;

    const upRes = applyProjectPatchOps(proj, [
      {
        op: "upsert_video_clip",
        sceneId,
        clip: {
          id: "vc_main",
          file: "E:/footage/interview.mp4",
          layout: "fullscreen",
          fit: "cover",
          trimInSec: 4.0,
          playbackRate: 1.5,
          volume: 1.0,
          muted: false,
          opacity: 1.0,
          from: { sec: 1.0 },
          to: { sec: 5.0 },
        },
      },
    ]);
    expect(upRes.ok).toBe(true);
    if (!upRes.ok) return;
    expect(upRes.project.scenes[0]!.videoClips).toHaveLength(1);

    const badSplit = applyProjectPatchOps(upRes.project, [
      { op: "split_video_clip", sceneId, clipId: "vc_main", atSec: 1.02 },
    ]);
    expect(badSplit.ok).toBe(false);

    const splitRes = applyProjectPatchOps(upRes.project, [
      { op: "split_video_clip", sceneId, clipId: "vc_main", atSec: 3.0 },
    ]);
    expect(splitRes.ok).toBe(true);
    if (!splitRes.ok) return;
    const clips = splitRes.project.scenes[0]!.videoClips!;
    expect(clips).toHaveLength(2);
    expect(clips[0]!.id).toBe("vc_main");
    expect(clips[0]!.from).toEqual({ sec: 1.0 });
    expect(clips[0]!.to).toEqual({ sec: 3.0 });
    expect(clips[0]!.trimInSec).toBe(4.0);
    // Right half trimInSec = 4.0 + (3.0 - 1.0) * 1.5 = 7.0
    expect(clips[1]!.id).toBe("vc_main_b");
    expect(clips[1]!.from).toEqual({ sec: 3.0 });
    expect(clips[1]!.to).toEqual({ sec: 5.0 });
    expect(clips[1]!.trimInSec).toBe(7.0);

    // Splitting again with default ID generates unique suffix
    const splitAgain = applyProjectPatchOps(splitRes.project, [
      { op: "split_video_clip", sceneId, clipId: "vc_main", atSec: 2.0 },
    ]);
    expect(splitAgain.ok).toBe(true);
    if (splitAgain.ok) {
      expect(splitAgain.project.scenes[0]!.videoClips!.map((c) => c.id)).toEqual([
        "vc_main",
        "vc_main_b_2",
        "vc_main_b",
      ]);
    }

    const delRes = applyProjectPatchOps(splitRes.project, [
      { op: "delete_video_clip", sceneId, clipId: "vc_main_b" },
    ]);
    expect(delRes.ok).toBe(true);
    if (delRes.ok) {
      expect(delRes.project.scenes[0]!.videoClips).toHaveLength(1);
    }
  });

  it("executes async media_probe, async commitProject patch, and async video-seeked frame/strip capture", async () => {
    let proj = createChinaStarterProject();
    let committedAsync = false;
    let asyncFrameCalled = false;
    let asyncStripCalled = false;
    const doc = createEmptyReviewDoc(proj);

    const host: AgentBridgeHost = {
      getProject: () => proj,
      commitProject: async (next) => {
        await Promise.resolve();
        proj = next;
        committedAsync = true;
      },
      getAutoAvoidOffsets: () => ({}),
      getCollisionCount: () => 0,
      getReviewDoc: () => doc,
      updateReviewStatus: () => null,
      captureFrameForAgent: () => ({ base64: "sync", width: 1280, height: 720, collisionCount: 0 }),
      captureFrameForAgentAsync: async () => {
        asyncFrameCalled = true;
        return { base64: "async-frame", width: 1280, height: 720, collisionCount: 0 };
      },
      captureStoryboardStrip: () => ({ base64: "sync-strip", width: 640, height: 360, timestamps: [0, 1] }),
      captureStoryboardStripAsync: async () => {
        asyncStripCalled = true;
        return { base64: "async-strip", width: 640, height: 360, timestamps: [0, 1] };
      },
      probeMedia: async (p) => ({ path: p, exists: true, durationSec: 6.0, hasVideo: true, hasAudio: true }),
      getCurrentTimeSec: () => 0,
      renderAt: () => 0,
      getAspectMode: () => "16:9",
      getWorkspaceMode: () => "review",
    };

    const probeRes = await executeAgentBridgeCommandAsync("media_probe", { path: "clip.mp4" }, host);
    expect(probeRes.ok).toBe(true);
    if (probeRes.ok) {
      expect((probeRes.data as { durationSec: number }).durationSec).toBe(6.0);
    }

    const patchRes = await executeAgentBridgeCommandAsync(
      "project_apply_patch",
      {
        ops: [
          {
            op: "upsert_video_clip",
            sceneId: proj.scenes[0]!.id,
            clip: {
              id: "vc1",
              file: "clip.mp4",
              layout: "fullscreen",
              fit: "cover",
              trimInSec: 0,
              playbackRate: 1,
              volume: 1,
              muted: false,
              opacity: 1,
              from: { sec: 0 },
              to: { sec: 2 },
            },
          },
        ],
      },
      host,
    );
    expect(patchRes.ok).toBe(true);
    expect(committedAsync).toBe(true);
    expect(proj.scenes[0]!.videoClips).toHaveLength(1);

    const frameRes = await executeAgentBridgeCommandAsync("render_frame_at", { timeSec: 1.0 }, host);
    expect(frameRes.ok).toBe(true);
    expect(asyncFrameCalled).toBe(true);
    if (frameRes.ok) {
      expect((frameRes.data as { base64: string }).base64).toBe("async-frame");
    }

    const stripRes = await executeAgentBridgeCommandAsync(
      "render_strip",
      { startSec: 0, endSec: 2, count: 2 },
      host,
    );
    expect(stripRes.ok).toBe(true);
    expect(asyncStripCalled).toBe(true);
    if (stripRes.ok) {
      expect((stripRes.data as { base64: string }).base64).toBe("async-strip");
    }
  });

  it("supports upsert_image_clip, delete_image_clip, and preserves motion/keyframes cleanly across split_video_clip", () => {
    const project = createChinaStarterProject();
    const sceneId = project.scenes[0]!.id;

    const addImg = applyProjectPatchOps(project, [
      {
        op: "upsert_image_clip",
        sceneId,
        clip: {
          id: "img_cutout",
          file: "product-cutout.png",
          layout: "center",
          fit: "contain",
          opacity: 1,
          enter: "pop",
          motion: "float",
          shadow: true,
          zIndex: 15,
          from: { sec: 0.5 },
          to: { sec: 4.0 },
        },
      },
      {
        op: "upsert_video_clip",
        sceneId,
        clip: {
          id: "vc_anim",
          file: "talk.mp4",
          layout: "fullscreen",
          fit: "cover",
          trimInSec: 0,
          playbackRate: 1,
          volume: 1,
          muted: false,
          opacity: 1,
          enter: "zoom-in",
          exit: "fade",
          motion: { kind: "handheld", intensity: 0.3 },
          sfx: "whoosh-fast",
          from: { sec: 0 },
          to: { sec: 5 },
        },
      },
    ]);
    expect(addImg.ok).toBe(true);
    if (!addImg.ok) return;
    expect(addImg.project.scenes[0]!.imageClips).toHaveLength(1);
    expect(addImg.project.scenes[0]!.imageClips![0]!.enter).toBe("pop");

    const splitRes = applyProjectPatchOps(addImg.project, [
      { op: "split_video_clip", sceneId, clipId: "vc_anim", atSec: 2.5, newClipId: "vc_anim_2" },
    ]);
    expect(splitRes.ok).toBe(true);
    if (!splitRes.ok) return;
    const [left, right] = splitRes.project.scenes[0]!.videoClips!;
    expect(left!.enter).toBe("zoom-in");
    expect(left!.exit).toBeUndefined();
    expect(right!.enter).toBeUndefined();
    expect(right!.exit).toBe("fade");
    expect(right!.sfx).toBeUndefined();

    const delImg = applyProjectPatchOps(splitRes.project, [
      { op: "delete_image_clip", sceneId, clipId: "img_cutout" },
    ]);
    expect(delImg.ok).toBe(true);
    if (delImg.ok) {
      expect(delImg.project.scenes[0]!.imageClips).toHaveLength(0);
    }
  });
});
