import { createBlankStudioProject } from "@mappie/schema";
import { describe, expect, it, vi } from "vitest";
import { tauriEnqueueExport, tauriWaitForTask, type BackgroundTaskDto } from "../tauri-bridge";
import { enqueueExportBatch, planProjectExports } from "./export-batch";

vi.mock("../tauri-bridge", () => ({
  tauriEnqueueExport: vi.fn(),
  tauriWaitForTask: vi.fn(),
}));

const both = ["16:9", "9:16"] as const;
const source = () => ({
  projectSnapshot: createBlankStudioProject(),
  territoriesGeojson: null,
  projectFilePath: "/work/bench/project.mappie.json",
  outputPath: "/work/bench/demo.MP4",
  defaultAspect: "16:9" as const,
});

describe("single and paired project exports", () => {
  it("uses the same snapshot and frame range for both output files", () => {
    const input = source();
    input.projectSnapshot.portraitLayout = { title: "卧推", sceneLabels: { S01: "注意肩头" } };
    const requests = planProjectExports(input, {
      startSec: 0.25, endSec: 3.75, fps: 30, alsoExportNoBgm: true, quality: "high",
    }, both);
    expect(requests.map((r) => [r.aspect, r.width, r.height, r.outputPath])).toEqual([
      ["16:9", 1920, 1080, "/work/bench/demo-16x9.mp4"],
      ["9:16", 1080, 1920, "/work/bench/demo-9x16.mp4"],
    ]);
    for (const r of requests) {
      expect(r.projectSnapshot).toBe(input.projectSnapshot);
      expect(r).toMatchObject({
        startSec: 0.25, endSec: 3.75, totalFrames: 105, durationSec: 3.5,
        withAudio: true, alsoExportNoBgm: true, quality: "high",
      });
    }
  });

  it("uses matching portrait framing in Studio and paired exports without changing native projects", () => {
    const input = source();
    const result = planProjectExports(input, { width: 1280 }, both);
    expect(result[1]).toMatchObject({ width: 720, height: 1280, projectSnapshot: { portraitLayout: {} } });
    expect(input.projectSnapshot.portraitLayout).toBeUndefined();
    expect(planProjectExports(input, {}, ["9:16"])[0]?.projectSnapshot).toMatchObject({ portraitLayout: {} });
    const single = planProjectExports(input, { aspect: "9:16" });
    expect(single).toHaveLength(1);
    expect(single[0]).toMatchObject({ width: 1080, height: 1920, outputPath: input.outputPath });
    expect(single[0]?.projectSnapshot).toBe(input.projectSnapshot);
    input.projectSnapshot.map.enabled = true;
    expect(planProjectExports(input, {}, both)[1]?.projectSnapshot).toBe(input.projectSnapshot);
    input.projectSnapshot.map.enabled = false;
    input.projectSnapshot.scenes[0]!.camera916 = input.projectSnapshot.scenes[0]!.camera;
    expect(planProjectExports(input, {}, both)[1]?.projectSnapshot).toBe(input.projectSnapshot);
    delete input.projectSnapshot.scenes[0]!.camera916;
    input.projectSnapshot.meta.aspect = "9:16";
    expect(planProjectExports(input, {}, both)[1]?.projectSnapshot).toBe(input.projectSnapshot);
  });

  it("keeps both sizes within the encoder limits and rejects ambiguous dimensions", () => {
    const result = planProjectExports(source(), { width: 320, height: 180 }, both);
    expect(result[1]?.width).toBeGreaterThanOrEqual(320);
    expect(result[0]?.height).toBe(result[1]?.width);
    expect(() => planProjectExports(source(), { width: 1080, height: 1920 }, both)).toThrow(/16:9/);
    expect(() => planProjectExports(source(), {}, [])).toThrow();
  });

  it("counts the frames the workers will render after timestamp rounding", () => {
    const requests = planProjectExports(source(), { startSec: 0.0004, endSec: 1.0168, fps: 30 }, both);
    for (const r of requests) {
      expect(r).toMatchObject({ startSec: 0, endSec: 1.017, totalFrames: 31 });
    }
  });

  it("keeps the other job visible if only one aspect is accepted", async () => {
    const job = { jobId: "wide", status: "queued", aspect: "16:9" } as BackgroundTaskDto;
    vi.mocked(tauriEnqueueExport).mockResolvedValueOnce(job).mockRejectedValueOnce(new Error("busy"));
    const result = await enqueueExportBatch(planProjectExports(source(), {}, both));
    expect(result.jobs).toEqual([job]);
    expect(result.errors).toEqual([{ aspect: "9:16", error: "Error: busy" }]);
    expect(tauriWaitForTask).not.toHaveBeenCalled();
  });

  it("queues both before waiting and preserves accepted IDs if a wait times out", async () => {
    vi.mocked(tauriEnqueueExport).mockClear().mockImplementation(async ({ aspect }) =>
      ({ jobId: aspect, aspect, status: "queued" }) as BackgroundTaskDto);
    vi.mocked(tauriWaitForTask).mockImplementation(async (jobId) => {
      expect(tauriEnqueueExport).toHaveBeenCalledTimes(2);
      if (jobId === "16:9") throw new Error("timeout");
      return { jobId, status: "done" } as BackgroundTaskDto;
    });
    const result = await enqueueExportBatch(planProjectExports(source(), {}, both), true);
    expect(result.jobs.map((j) => [j.jobId, j.status])).toEqual([["16:9", "queued"], ["9:16", "done"]]);
    expect(result.errors).toEqual([{ aspect: "16:9", error: "Error: timeout" }]);
  });
});
