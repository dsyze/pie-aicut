import { describe, expect, it, vi } from "vitest";
import { createBlankStudioProject } from "@mappie/schema";
import { executeAgentBridgeCommandAsync, type AgentBridgeHost } from "./agent-bridge";
import { withProjectPathLock } from "./external-project-host";
import { createEmptyReviewDoc } from "./review-notes";
import {
  computeTaskAggregateProgress,
  isTaskActive,
  type BackgroundTaskDto,
} from "./task-manager";

function makeDummyTask(overrides: Partial<BackgroundTaskDto>): BackgroundTaskDto {
  return {
    jobId: "exp-1",
    kind: "export",
    title: "Test Project",
    status: "running",
    stage: "rendering",
    percent: 50,
    error: null,
    createdAtMs: 1000,
    startedAtMs: 1000,
    updatedAtMs: 1500,
    elapsedSec: 0.5,
    etaSec: 10,
    priority: "normal",
    ...overrides,
  };
}

function makeMinimalHost(projectPath: string): AgentBridgeHost {
  let proj = createBlankStudioProject();
  const reviewDoc = createEmptyReviewDoc(proj);
  return {
    getProject: () => proj,
    getProjectFilePath: () => projectPath,
    commitProject: (next) => {
      proj = next;
    },
    getAutoAvoidOffsets: () => ({}),
    getCollisionCount: () => 0,
    getReviewDoc: () => reviewDoc,
    updateReviewStatus: () => null,
    captureFrameForAgent: () => ({ base64: "", width: 1280, height: 720, collisionCount: 0 }),
    captureStoryboardStrip: () => ({ base64: "", width: 1280, height: 720, timestamps: [] }),
    getCurrentTimeSec: () => 0,
    renderAt: () => 0,
    getAspectMode: () => "16:9",
    getWorkspaceMode: () => "review",
  };
}

describe("TaskCenter & parallel multi-project helpers", () => {
  it("computes aggregate progress across running and queued background tasks", () => {
    expect(computeTaskAggregateProgress([])).toBeNull();
    expect(
      computeTaskAggregateProgress([
        makeDummyTask({ jobId: "exp-1", status: "done", percent: 100 }),
      ]),
    ).toBeNull();

    // 1 running at 50%, 1 queued -> 50 / (2 * 100) = 0.25
    const agg = computeTaskAggregateProgress([
      makeDummyTask({ jobId: "exp-1", status: "running", percent: 50 }),
      makeDummyTask({ jobId: "exp-2", status: "queued", percent: 0 }),
      makeDummyTask({ jobId: "exp-0", status: "done", percent: 100 }),
    ]);
    expect(agg).toBeCloseTo(0.25, 4);
    expect(isTaskActive("queued")).toBe(true);
    expect(isTaskActive("muxing")).toBe(true);
    expect(isTaskActive("done")).toBe(false);
    expect(isTaskActive("cancelled")).toBe(false);
  });

  it("serializes same-path mutations while allowing different project paths to run concurrently", async () => {
    const timeline: string[] = [];

    const p1 = withProjectPathLock("/work/proj-a/project.mappie.json", async () => {
      timeline.push("a1-start");
      await new Promise((r) => setTimeout(r, 35));
      timeline.push("a1-end");
    });

    const p2 = withProjectPathLock("/work/proj-a/project.mappie.json", async () => {
      timeline.push("a2-start");
      await new Promise((r) => setTimeout(r, 5));
      timeline.push("a2-end");
    });

    const p3 = withProjectPathLock("/work/proj-b/project.mappie.json", async () => {
      timeline.push("b1-start");
      await new Promise((r) => setTimeout(r, 5));
      timeline.push("b1-end");
    });

    await Promise.all([p1, p2, p3]);

    // Same path must be strictly ordered: a1-end before a2-start
    expect(timeline.indexOf("a1-end")).toBeLessThan(timeline.indexOf("a2-start"));
    // Different path B runs concurrently and finishes before A1 even finishes!
    expect(timeline.indexOf("b1-end")).toBeLessThan(timeline.indexOf("a1-end"));
  });

  it("routes external projectPath commands to withExternalProjectHost without touching active project", async () => {
    const activeHost = makeMinimalHost("/work/active/project.mappie.json");
    const externalHost = makeMinimalHost("/work/other/project.mappie.json");
    const extCommitSpy = vi.spyOn(externalHost, "commitProject");
    const activeCommitSpy = vi.spyOn(activeHost, "commitProject");

    activeHost.withExternalProjectHost = async (targetPath, fn) => {
      expect(targetPath).toBe("/work/other/project.mappie.json");
      return fn(externalHost);
    };

    const res = await executeAgentBridgeCommandAsync(
      "project_apply_patch",
      {
        projectPath: "/work/other/project.mappie.json",
        ops: [{ op: "update_scene", sceneId: externalHost.getProject().scenes[0]!.id, patch: { title: "Parallel Scene" } }],
        summary: "Patch external project",
      },
      activeHost,
    );

    expect(res.ok).toBe(true);
    expect(extCommitSpy).toHaveBeenCalledTimes(1);
    expect(activeCommitSpy).not.toHaveBeenCalled();
    expect(externalHost.getProject().scenes[0]!.title).toBe("Parallel Scene");
    expect(activeHost.getProject().scenes[0]!.title).not.toBe("Parallel Scene");
  });

  it("forwards projectPath and priority to exportVideo for batch queue submission", async () => {
    const host = makeMinimalHost("/work/active/project.mappie.json");
    const exportSpy = vi.fn(async (opts) => ({
      jobId: "exp-queued-1",
      status: "queued",
      queuePosition: 2,
      width: opts.width ?? 1920,
      height: opts.height ?? 1080,
      fps: opts.fps ?? 30,
    }));
    host.exportVideo = exportSpy;

    const res = await executeAgentBridgeCommandAsync(
      "project_export_video",
      {
        projectPath: "/work/ep02/project.mappie.json",
        priority: "high",
        quality: "fast",
      },
      host,
    );

    expect(res.ok).toBe(true);
    expect(res.ok && res.data).toMatchObject({ jobId: "exp-queued-1" });
    expect(exportSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        projectPath: "/work/ep02/project.mappie.json",
        priority: "high",
        quality: "fast",
      }),
    );
  });

  it("round-trips a portrait layout on an external project and honors dryRun", async () => {
    const host = makeMinimalHost("/active.mappie.json");
    const projectPath = "/bench.mappie.json";
    const other = makeMinimalHost(projectPath);
    host.withExternalProjectHost = async (_, run) => run(other);
    const layout = { title: "卧推", contentY: 0.46, background: "#141418" };
    const params = { projectPath, ops: [{ op: "set_portrait_layout", layout }] };
    const dry = await executeAgentBridgeCommandAsync("project_apply_patch", { ...params, dryRun: true }, host);
    expect(dry.ok).toBe(true);
    expect(other.getProject().portraitLayout).toBeUndefined();
    const write = await executeAgentBridgeCommandAsync("project_apply_patch", params, host);
    expect(write.ok).toBe(true);
    const read = await executeAgentBridgeCommandAsync("project_get_context", { projectPath }, host);
    expect(read.ok && read.data).toMatchObject({ portraitLayout: layout });
    expect(host.getProject().portraitLayout).toBeUndefined();
  });

  it("does not claim success if neither export was queued", async () => {
    const host = makeMinimalHost("/active.mappie.json");
    host.exportVideo = async () => ({
      jobs: [], errors: [{ aspect: "16:9", error: "disk full" }, { aspect: "9:16", error: "busy" }],
    });
    const res = await executeAgentBridgeCommandAsync("project_export_video", { dualAspect: true }, host);
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toMatch(/disk full.*busy/);
  });

  it("delegates both exports in one call and returns any successful sibling even on partial failure", async () => {
    const host = makeMinimalHost("/active.mappie.json");
    const batch = {
      jobs: [makeDummyTask({ jobId: "landscape", status: "queued" })],
      errors: [{ aspect: "9:16", error: "disk full" }],
    };
    const submit = vi.fn(async (_opts: unknown) => batch);
    host.exportVideo = submit;
    const options = {
      dualAspect: true, projectPath: "/bench.mappie.json", outputPath: "out/bench.mp4",
      width: 1280, height: 720, fps: 30, startSec: 17, endSec: 19, wait: true, withAudio: false,
    };
    const res = await executeAgentBridgeCommandAsync("project_export_video", { ...options, aspect: "9:16" }, host);
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0]![0]).toMatchObject(options);
    expect(submit.mock.calls[0]![0]).not.toHaveProperty("aspect");
    expect(res.ok && res.data).toEqual(batch);
    expect(res.ok && res.summary).toMatch(/landscape.*9:16.*disk full/);
    const invalid = await executeAgentBridgeCommandAsync("project_export_video", { dualAspect: "true" }, host);
    expect(invalid.ok).toBe(false);
    expect(submit).toHaveBeenCalledOnce();
  });
});
