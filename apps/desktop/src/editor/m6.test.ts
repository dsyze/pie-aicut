import { describe, expect, it } from "vitest";
import { createChinaStarterProject, SpeedRampSchema, VideoClipOverlaySchema, type TextClip } from "@mappie/schema";
import {
  applyProjectPatchOps,
  executeAgentBridgeCommand,
  executeAgentBridgeCommandAsync,
  type AgentBridgeHost,
  type ProjectPatchOp,
} from "./agent-bridge";
import { addReviewNote, createEmptyReviewDoc, updateReviewNoteStatus } from "./review-notes";

describe("Milestone 6 Agent Bridge command executor", () => {
  it("preserves the source range on request and generates repeatable beat ramps", () => {
    const project = createChinaStarterProject();
    const scene = project.scenes[0]!;
    const clip = VideoClipOverlaySchema.parse({
      id: "retime", file: "a.mp4", trimInSec: 1, from: { sec: 0 }, to: { sec: 2 },
    });
    const preset = SpeedRampSchema.parse({
      keys: [{ at: { sec: 0 }, rate: 2 }], preserveDuration: true,
    });
    const changed = applyProjectPatchOps(project, [
      { op: "upsert_video_clip", sceneId: scene.id, clip },
      { op: "upsert_video_clip", sceneId: scene.id, clip: { ...clip, speedRamp: preset } },
      { op: "set_beat_grid", beats: [0, 0.5, 1], bpm: 120 },
    ], () => ({}));
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    const adjusted = changed.project.scenes[0]!.videoClips![0]!;
    expect(adjusted.trimInSec).toBe(1);
    expect("sec" in adjusted.to && adjusted.to.sec).toBeCloseTo(1, 9);

    const beatOp = { op: "speed_ramp_beats" as const, sceneId: scene.id, clipId: clip.id, beats: [1] };
    const one = applyProjectPatchOps(changed.project, [beatOp], () => ({}));
    const two = applyProjectPatchOps(changed.project, [beatOp, beatOp], () => ({}));
    expect(one.ok).toBe(true);
    expect(two.ok).toBe(true);
    if (one.ok && two.ok) {
      expect(two.project).toEqual(one.project);
      expect(one.project.scenes[0]!.videoClips![0]!.speedRamp?.keys)
        .toContainEqual({ at: { sec: 0.5 }, rate: 4, ease: "hold" });
    }
    expect(applyProjectPatchOps(changed.project, [{ ...beatOp, beats: [20] }], () => ({})).ok).toBe(false);
  });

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

  it("upserts text clips with defaults filled in, keeps them in place, and deletes them", () => {
    const project = createChinaStarterProject();
    const sceneId = project.scenes[0]!.id;
    const clip = { id: "t1", text: "追影", letterSpacing: 0.3, from: { sec: 0 }, to: { pct: 1 } } as TextClip;
    const textOf = (ops: ProjectPatchOp[]) => {
      const res = applyProjectPatchOps(project, ops);
      if (!res.ok) throw new Error(res.error);
      return res.project.scenes[0]!.textClips;
    };
    const add: ProjectPatchOp = { op: "upsert_text_clip", sceneId, clip };
    expect(textOf([add])).toMatchObject([{ id: "t1", letterSpacing: 0.3, fontSize: 72, x: 0.5, align: "center" }]);
    expect(textOf([add, { ...add, clip: { ...clip, text: "改" } }])).toMatchObject([{ id: "t1", text: "改" }]);
    expect(textOf([add, { op: "delete_text_clip", sceneId, clipId: "t1" }])).toEqual([]);
    const bad = applyProjectPatchOps(project, [{ ...add, clip: { ...clip, color: "white" } }]);
    expect(bad.ok).toBe(false);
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

  it("assembles a multi-cut talking-head rough cut in one atomic op with alternating zoom, proxyFile, and auto-relativized captions", () => {
    const project = createChinaStarterProject();
    const res = applyProjectPatchOps(project, [
      {
        op: "assemble_talking_head_cut",
        sourceFile: "D:/footage/raw_30min.mp4",
        proxyFile: "C:/tmp/raw_30min_720p_av.mp4",
        title: "3分钟口播精剪",
        aspect: "16:9",
        autoJumpCutZoom: 1.14,
        audioCrossfadeSec: 0.035,
        cuts: [
          {
            id: "hook",
            title: "开场钩子",
            inSec: 12.5,
            outSec: 16.5,
            captions: [
              { start: 12.6, end: 14.5, text: "30分钟废片怎么三分钟剪完？" },
              { start: 14.6, end: 16.4, text: "只需要文字稿驱动粗剪。" },
            ],
            callout: {
              kicker: "核心结论",
              title: "30分钟 → 3分钟",
              subtitle: "先看字，再跳剪",
              sfx: "pop-bright",
            },
          },
          {
            id: "point1",
            title: "第一步：去气口",
            inSec: 84.0,
            outSec: 90.0,
            playbackRate: 1.2,
            captions: [{ start: 84.0, end: 88.8, text: "自动扫描静音与重复NG" }],
          },
          {
            id: "point2",
            inSec: 120.0,
            outSec: 123.0,
            zoomScale: 1.22,
            narration: "最后一步一键生成跳剪工程。",
          },
        ],
      },
    ]);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.project.meta.title).toBe("3分钟口播精剪");
    expect(res.project.map.enabled).toBe(false);
    expect(res.project.scenes).toHaveLength(3);

    const [s0, s1, s2] = res.project.scenes;
    // Cut 0: even index -> 1.0x (no zoom keyframe), source-absolute captions shifted by -12.5
    expect(s0!.id).toBe("hook");
    expect(s0!.leadSec).toBe(0);
    expect(s0!.tailSec).toBe(0);
    expect(s0!.voice.durationSec).toBeCloseTo(4.0, 2);
    expect(s0!.voice.captions[0]!.start).toBeCloseTo(0.1, 2);
    expect(s0!.voice.captions[0]!.end).toBeCloseTo(2.0, 2);
    expect(s0!.videoClips![0]!.file).toBe("D:/footage/raw_30min.mp4");
    expect(s0!.videoClips![0]!.proxyFile).toBe("C:/tmp/raw_30min_720p_av.mp4");
    expect(s0!.videoClips![0]!.trimInSec).toBe(12.5);
    expect(s0!.videoClips![0]!.fadeSec).toBe(0);
    expect(s0!.videoClips![0]!.audioFadeSec).toBe(0.035);
    expect(s0!.videoClips![0]!.keyframes).toBeUndefined();
    expect(s0!.motionCards).toHaveLength(1);
    expect(s0!.motionCards![0]!.template).toBe("kinetic-callout");

    // Cut 1: odd index -> autoJumpCutZoom 1.14x, playbackRate 1.2 -> 6s / 1.2 = 5.0s, caption end 4.8 / 1.2 = 4.0s
    expect(s1!.voice.durationSec).toBeCloseTo(5.0, 2);
    expect(s1!.voice.captions[0]!.start).toBeCloseTo(0, 2);
    expect(s1!.voice.captions[0]!.end).toBeCloseTo(4.0, 2);
    expect(s1!.videoClips![0]!.keyframes?.[0]?.scale).toBeCloseTo(1.14, 2);

    // Cut 2: explicit zoomScale 1.22 overrides even index, narration auto-generates 1 caption cue
    expect(s2!.videoClips![0]!.keyframes?.[0]?.scale).toBeCloseTo(1.22, 2);
    expect(s2!.voice.captions).toHaveLength(1);
    expect(s2!.voice.captions[0]!.text).toContain("一键生成跳剪工程");
  });

  it("dispatches media_detect_silences, media_transcribe, and media_ensure_proxy via async bridge", async () => {
    const project = createChinaStarterProject();
    const doc = createEmptyReviewDoc(project);
    const calls: string[] = [];

    const host: AgentBridgeHost = {
      getProject: () => project,
      getReviewDoc: () => doc,
      getAutoAvoidOffsets: () => ({}),
      getCollisionCount: () => 0,
      commitProject: () => {},
      updateReviewStatus: () => null,
      captureFrameForAgent: () => ({ base64: "", width: 1280, height: 720, collisionCount: 0 }),
      captureStoryboardStrip: () => ({ base64: "", width: 1280, height: 720, timestamps: [] }),
      getCurrentTimeSec: () => 0,
      renderAt: () => 0,
      getAspectMode: () => "16:9",
      getWorkspaceMode: () => "review",
      detectSilences: async (opts) => {
        calls.push(`silences:${opts.path}:${opts.keepPaddingSec ?? "def"}`);
        return {
          durationSec: 120,
          sampleRate: 16000,
          silences: [{ startSec: 10, endSec: 20, durationSec: 10 }],
          speechSegments: [
            { startSec: 0, endSec: 10, durationSec: 10 },
            { startSec: 20, endSec: 120, durationSec: 100 },
          ],
          keptSpeechSec: 110,
          trimRatio: 0.083,
        };
      },
      transcribeMedia: async (opts) => {
        calls.push(`transcribe:${opts.path}:${opts.language ?? "auto"}`);
        return {
          ok: true,
          path: opts.path,
          engine: "sidecar-srt",
          cached: true,
          language: opts.language ?? "zh",
          durationSec: 120,
          segmentCount: 2,
          segments: [{ id: 1, startSec: 0, endSec: 3.5, text: "大家好" }],
          compactScript: "[00:00.0-00:03.5] 大家好",
        };
      },
      ensureVideoProxy: async (p) => {
        calls.push(`proxy:${p}`);
        return { sourcePath: p, proxyPath: `${p}_proxy.mp4`, cached: false };
      },
    };

    const sRes = await executeAgentBridgeCommandAsync(
      "media_detect_silences",
      { path: "raw.mp4", keepPaddingSec: 0.12 },
      host,
    );
    expect(sRes.ok).toBe(true);
    const tRes = await executeAgentBridgeCommandAsync(
      "media_transcribe",
      { path: "raw.mp4", language: "zh" },
      host,
    );
    expect(tRes.ok).toBe(true);
    const pRes = await executeAgentBridgeCommandAsync(
      "media_ensure_proxy",
      { path: "raw.mp4" },
      host,
    );
    expect(pRes.ok).toBe(true);
    expect(calls).toEqual(["silences:raw.mp4:0.12", "transcribe:raw.mp4:zh", "proxy:raw.mp4"]);
  });

  it("dispatches project_export_video and export_status via async bridge", async () => {
    const project = createChinaStarterProject();
    const doc = createEmptyReviewDoc(project);
    const calls: string[] = [];

    const host: AgentBridgeHost = {
      getProject: () => project,
      getReviewDoc: () => doc,
      getAutoAvoidOffsets: () => ({}),
      getCollisionCount: () => 0,
      commitProject: () => {},
      updateReviewStatus: () => null,
      captureFrameForAgent: () => ({ base64: "", width: 1280, height: 720, collisionCount: 0 }),
      captureStoryboardStrip: () => ({ base64: "", width: 1280, height: 720, timestamps: [] }),
      getCurrentTimeSec: () => 0,
      renderAt: () => 0,
      getAspectMode: () => "16:9",
      getWorkspaceMode: () => "review",
      exportVideo: async (opts) => {
        calls.push(`export:${opts.width ?? "def"}:${opts.fps ?? "def"}:${opts.withAudio}`);
        return {
          jobId: "exp-101",
          status: "running",
          width: opts.width ?? 1920,
          height: opts.height ?? 1080,
          fps: opts.fps ?? 30,
          outputPath: opts.outputPath ?? "E:/out.mp4",
        };
      },
      getExportStatus: async (opts) => {
        calls.push(`status:${opts.jobId ?? "latest"}:${Boolean(opts.cancel)}`);
        return {
          jobId: opts.jobId ?? "exp-101",
          status: opts.cancel ? "cancelled" : "done",
          percent: opts.cancel ? 50 : 100,
        };
      },
    };

    const eRes = await executeAgentBridgeCommandAsync(
      "project_export_video",
      { width: 1280, fps: 30, withAudio: true, outputPath: "E:/xinhai.mp4" },
      host,
    );
    expect(eRes.ok).toBe(true);
    const stRes = await executeAgentBridgeCommandAsync(
      "export_status",
      { jobId: "exp-101" },
      host,
    );
    expect(stRes.ok).toBe(true);
    const cancelRes = await executeAgentBridgeCommandAsync(
      "export_status",
      { jobId: "exp-101", cancel: true },
      host,
    );
    expect(cancelRes.ok).toBe(true);
    expect(calls).toEqual(["export:1280:30:true", "status:exp-101:false", "status:exp-101:true"]);
  });

  it("supports dryRun on project_apply_patch without committing in both sync and async bridge", async () => {
    const project = createChinaStarterProject();
    const doc = createEmptyReviewDoc(project);
    let committed = 0;

    const host: AgentBridgeHost = {
      getProject: () => project,
      getReviewDoc: () => doc,
      getAutoAvoidOffsets: () => ({}),
      getCollisionCount: () => 0,
      commitProject: () => {
        committed += 1;
      },
      updateReviewStatus: () => null,
      captureFrameForAgent: () => ({ base64: "", width: 1280, height: 720, collisionCount: 0 }),
      captureStoryboardStrip: () => ({ base64: "", width: 1280, height: 720, timestamps: [] }),
      getCurrentTimeSec: () => 0,
      renderAt: () => 0,
      getAspectMode: () => "16:9",
      getWorkspaceMode: () => "review",
    };

    const sceneId = project.scenes[0]!.id;
    const syncDry = executeAgentBridgeCommand(
      "project_apply_patch",
      {
        dryRun: true,
        ops: [{ op: "update_scene", sceneId, patch: { title: "Dry Run Title" } }],
      },
      host,
    );
    expect(syncDry.ok).toBe(true);
    if (syncDry.ok) {
      expect((syncDry.data as { dryRun?: boolean }).dryRun).toBe(true);
    }
    expect(committed).toBe(0);

    const asyncDry = await executeAgentBridgeCommandAsync(
      "project_apply_patch",
      {
        dryRun: true,
        ops: [{ op: "update_scene", sceneId, patch: { title: "Dry Run Async" } }],
      },
      host,
    );
    expect(asyncDry.ok).toBe(true);
    if (asyncDry.ok) {
      expect((asyncDry.data as { dryRun?: boolean }).dryRun).toBe(true);
    }
    expect(committed).toBe(0);

    const asyncReal = await executeAgentBridgeCommandAsync(
      "project_apply_patch",
      {
        ops: [{ op: "update_scene", sceneId, patch: { title: "Committed Title" } }],
      },
      host,
    );
    expect(asyncReal.ok).toBe(true);
    if (asyncReal.ok) {
      expect((asyncReal.data as { dryRun?: boolean }).dryRun).toBe(false);
    }
    expect(committed).toBe(1);
  });

  it("reports disk persistence metadata on project_apply_patch & studio_health and supports update_rivers / upsert_route / delete_route", async () => {
    let project = createChinaStarterProject();
    const doc = createEmptyReviewDoc(project);
    const boundPath = "D:/work/chishui/project.mappie.json";

    const host: AgentBridgeHost = {
      getProject: () => project,
      getProjectFilePath: () => boundPath,
      getReviewDoc: () => doc,
      getAutoAvoidOffsets: () => ({}),
      getCollisionCount: () => 0,
      commitProject: async (next) => {
        project = next;
        return { savedToDisk: true, filePath: boundPath };
      },
      updateReviewStatus: () => null,
      captureFrameForAgent: () => ({ base64: "", width: 1280, height: 720, collisionCount: 0 }),
      captureStoryboardStrip: () => ({ base64: "", width: 1280, height: 720, timestamps: [] }),
      getCurrentTimeSec: () => 0,
      renderAt: () => 0,
      getAspectMode: () => "16:9",
      getWorkspaceMode: () => "review",
    };

    const healthRes = executeAgentBridgeCommand("studio_health", {}, host);
    expect(healthRes.ok).toBe(true);
    if (healthRes.ok) {
      expect((healthRes.data as { projectFilePath?: string | null }).projectFilePath).toBe(boundPath);
    }

    const patchRes = await executeAgentBridgeCommandAsync(
      "project_apply_patch",
      {
        ops: [
          {
            op: "update_rivers",
            patch: {
              enabled: true,
              minScaleRank: 4,
              custom: [
                {
                  id: "chishui",
                  name: "赤水河",
                  waypoints: [
                    [105.12, 27.62],
                    [105.84, 28.81],
                  ],
                  widthPx: 3.2,
                  smooth: true,
                  label: { text: "赤水河", at: "middle", dx: 0, dy: 0 },
                },
              ],
            },
          },
          {
            op: "upsert_route",
            route: {
              id: "r_chishui_1",
              kind: "trail",
              faction: Object.keys(project.factions)[0] ?? "gm",
              waypoints: [
                [105.6, 27.8],
                [105.9, 28.2],
              ],
              widthPx: 4.5,
            },
          },
        ],
      },
      host,
    );
    expect(patchRes.ok).toBe(true);
    if (patchRes.ok) {
      const data = patchRes.data as { savedToDisk?: boolean; filePath?: string | null };
      expect(data.savedToDisk).toBe(true);
      expect(data.filePath).toBe(boundPath);
    }
    expect(project.map.rivers.minScaleRank).toBe(4);
    expect(project.map.rivers.custom).toHaveLength(1);
    expect(project.routes.some((r) => r.id === "r_chishui_1")).toBe(true);

    const delRes = await executeAgentBridgeCommandAsync(
      "project_apply_patch",
      { ops: [{ op: "delete_route", routeId: "r_chishui_1" }] },
      host,
    );
    expect(delRes.ok).toBe(true);
    expect(project.routes.some((r) => r.id === "r_chishui_1")).toBe(false);
  });
});
