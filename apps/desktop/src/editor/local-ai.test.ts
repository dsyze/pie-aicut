import { describe, expect, it, vi } from "vitest";
import { createBlankStudioProject } from "@mappie/schema";
import { executeAgentBridgeCommandAsync, type AgentBridgeHost } from "./agent-bridge";
import {
  formatKeepHintLabel,
  formatShotTypeLabel,
  localAiModelDownloadKey,
  localAiRuntimeDownloadKey,
  matchesLocalAiCards,
  notifyLocalAiChanged,
  recommendLocalAiPresetId,
  subscribeLocalAiChanged,
  summarizeVisualWindows,
} from "./local-ai";
import { createEmptyReviewDoc } from "./review-notes";

function makeTestHost(overrides: Partial<AgentBridgeHost> = {}): AgentBridgeHost {
  const project = createBlankStudioProject();
  const reviewDoc = createEmptyReviewDoc(project);
  return {
    getProject: () => project,
    commitProject: () => {},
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
    ...overrides,
  };
}

describe("local-ai helpers, download keys, and agent bridge integration", () => {
  it("builds canonical runtime and model download keys matching Rust DownloadManager", () => {
    expect(localAiRuntimeDownloadKey("llama-cpp")).toBe("runtime:llama-cpp");
    expect(localAiRuntimeDownloadKey("whisper-cpp")).toBe("runtime:whisper-cpp");
    expect(localAiModelDownloadKey("vlm", "qwen2.5-vl-7b-q4")).toBe("model:vlm:qwen2.5-vl-7b-q4");
    expect(localAiModelDownloadKey("whisper", "whisper-large-v3-turbo-q5")).toBe(
      "model:whisper:whisper-large-v3-turbo-q5",
    );
    expect(matchesLocalAiCards("vision", "")).toEqual({
      showVision: true,
      showWhisper: false,
      anyVisible: true,
    });
    expect(matchesLocalAiCards("asr", "whisper")).toEqual({
      showVision: false,
      showWhisper: true,
      anyVisible: true,
    });
    expect(matchesLocalAiCards("recorder", "")).toEqual({
      showVision: false,
      showWhisper: false,
      anyVisible: false,
    });
  });

  it("summarizes visual window keep hints and formats localized labels", () => {
    const summary = summarizeVisualWindows([
      { keepHint: "keep" },
      { keepHint: "silent-demo-keep" },
      { keepHint: "ng-cut" },
      { keepHint: "ng-cut" },
      { keepHint: "broll-candidate" },
    ]);
    expect(summary).toEqual({
      total: 5,
      keep: 1,
      silentDemoKeep: 1,
      ngCut: 2,
      brollCandidate: 1,
    });
    expect(formatKeepHintLabel("silent-demo-keep", "zh")).toContain("静默");
    expect(formatKeepHintLabel("ng-cut", "en")).toContain("NG");
    expect(formatShotTypeLabel("screen-demo", "zh")).toContain("录屏");
  });

  it("recommends hardware-appropriate presets and dispatches pubsub updates", () => {
    const GiB = 1024 ** 3;
    expect(recommendLocalAiPresetId("vlm", { os: "macos", arch: "aarch64" })).toBe(
      "qwen2.5-vl-7b-q4",
    );
    expect(
      recommendLocalAiPresetId("vlm", {
        os: "macos",
        arch: "aarch64",
        unifiedMemory: true,
        totalRamBytes: 36 * GiB,
      }),
    ).toBe("qwen2.5-vl-7b-q8");
    expect(
      recommendLocalAiPresetId("vlm", {
        os: "macos",
        arch: "aarch64",
        unifiedMemory: true,
        totalRamBytes: 8 * GiB,
      }),
    ).toBe("qwen2.5-vl-3b-q4");
    expect(recommendLocalAiPresetId("vlm", { os: "macos", arch: "x86_64" })).toBe(
      "qwen2.5-vl-3b-q4",
    );
    expect(
      recommendLocalAiPresetId("vlm", {
        os: "windows",
        arch: "x86_64",
        gpuVramBytes: 12 * GiB,
        totalRamBytes: 64 * GiB,
      }),
    ).toBe("qwen2.5-vl-7b-q8");
    expect(
      recommendLocalAiPresetId("vlm", {
        os: "windows",
        arch: "x86_64",
        gpuVramBytes: 8 * GiB,
        totalRamBytes: 32 * GiB,
      }),
    ).toBe("qwen2.5-vl-7b-q4");
    expect(
      recommendLocalAiPresetId("vlm", {
        os: "windows",
        arch: "x86_64",
        gpuVramBytes: 4 * GiB,
        totalRamBytes: 16 * GiB,
      }),
    ).toBe("qwen2.5-vl-3b-q4");
    expect(recommendLocalAiPresetId("whisper", { os: "macos", arch: "aarch64" })).toBe(
      "whisper-large-v3-turbo-q5",
    );
    expect(
      recommendLocalAiPresetId("whisper", {
        os: "windows",
        arch: "x86_64",
        totalRamBytes: 8 * GiB,
        gpuVramBytes: 0,
      }),
    ).toBe("whisper-small-q5");

    const listener = vi.fn();
    const unsub = subscribeLocalAiChanged(listener);
    notifyLocalAiChanged();
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
    notifyLocalAiChanged();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("dispatches media_index_visual and media_analyze_talking_head via AgentBridgeHost", async () => {
    const missingHostRes = await executeAgentBridgeCommandAsync(
      "media_index_visual",
      { path: "D:/raw/talk.mp4" },
      makeTestHost(),
    );
    expect(missingHostRes.ok).toBe(false);

    const indexMediaVisual = vi.fn(async () => ({
      engine: "llama-cpp:qwen2.5-vl-7b-q4",
      windowCount: 6,
      cached: false,
    }));
    const analyzeTalkingHead = vi.fn(async () => ({
      asrEngine: "whisper.cpp",
      visualEngine: "llama-cpp:qwen2.5-vl-7b-q4",
      visualAvailable: true,
    }));
    const host = makeTestHost({ indexMediaVisual, analyzeTalkingHead });

    const missingPath = await executeAgentBridgeCommandAsync("media_index_visual", {}, host);
    expect(missingPath.ok).toBe(false);

    const visualRes = await executeAgentBridgeCommandAsync(
      "media_index_visual",
      { path: "D:/raw/talk.mp4", profile: "talking-head", windowSec: 20, maxWindows: 40, force: true },
      host,
    );
    expect(visualRes.ok).toBe(true);
    expect(indexMediaVisual).toHaveBeenCalledWith({
      path: "D:/raw/talk.mp4",
      profile: "talking-head",
      windowSec: 20,
      maxWindows: 40,
      force: true,
    });

    const fusedRes = await executeAgentBridgeCommandAsync(
      "media_analyze_talking_head",
      { path: "D:/raw/talk.mp4", includeVisual: true, language: "zh", thresholdDb: -36 },
      host,
    );
    expect(fusedRes.ok).toBe(true);
    expect(analyzeTalkingHead).toHaveBeenCalledWith({
      path: "D:/raw/talk.mp4",
      subtitlePath: undefined,
      language: "zh",
      asrModel: undefined,
      includeVisual: true,
      windowSec: undefined,
      maxWindows: undefined,
      thresholdDb: -36,
      minSilenceSec: undefined,
      force: false,
    });
  });
});
