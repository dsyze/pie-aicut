import { describe, expect, it, vi } from "vitest";
import { createBlankStudioProject } from "@mappie/schema";
import { executeAgentBridgeCommandAsync, type AgentBridgeHost } from "./agent-bridge";
import {
  buildBridgeOfflineIssue,
  buildDesktopRuntimeIssue,
  buildFfmpegEnvironmentIssue,
  buildWebGpuFallbackIssue,
  collectEnvironmentIssues,
  formatEnvironmentResolvedSummary,
} from "./environment-issues";
import { createEmptyReviewDoc } from "./review-notes";

describe("environment-issues unified diagnostics & AI agent prompts", () => {
  it("generates an actionable Windows FFmpeg missing issue with restart-free dirs and health refresh URL", () => {
    const issue = buildFfmpegEnvironmentIssue(
      {
        available: false,
        ffprobeAvailable: false,
        preferredEncoder: "unavailable",
        availableEncoders: [],
        binaryPath: null,
        ffprobePath: null,
        platform: "windows",
        candidateDirs: ["C:\\Users\\demo\\AppData\\Local\\pie-aicut\\bin", "C:\\ffmpeg\\bin"],
      },
      {
        isDesktop: true,
        platform: "windows",
        bridgeUrl: "http://127.0.0.1:17420",
        locale: "zh",
      },
    );

    expect(issue).not.toBeNull();
    expect(issue!.id).toBe("ffmpeg-missing");
    expect(issue!.severity).toBe("error");
    expect(issue!.canRecheck).toBe(true);
    expect(issue!.manualCommand).toContain("winget install");
    expect(issue!.aiPrompt).toContain("C:\\Users\\demo\\AppData\\Local\\pie-aicut\\bin");
    expect(issue!.aiPrompt).toContain("http://127.0.0.1:17420/api/health?refresh=1");
    expect(issue!.aiPrompt).toContain("ffprobe");
  });

  it("generates English macOS FFprobe-only warning when FFmpeg exists but FFprobe is absent", () => {
    const issue = buildFfmpegEnvironmentIssue(
      {
        available: true,
        ffprobeAvailable: false,
        preferredEncoder: "h264_videotoolbox",
        availableEncoders: ["h264_videotoolbox", "libx264"],
        binaryPath: "/opt/homebrew/bin/ffmpeg",
        ffprobePath: null,
        platform: "macos",
        candidateDirs: ["/opt/homebrew/bin", "/usr/local/bin"],
      },
      {
        isDesktop: true,
        platform: "macos",
        bridgeUrl: "http://127.0.0.1:17420",
        locale: "en",
      },
    );

    expect(issue).not.toBeNull();
    expect(issue!.id).toBe("ffprobe-missing");
    expect(issue!.severity).toBe("warning");
    expect(issue!.manualCommand).toBe("brew install ffmpeg");
    expect(issue!.aiPrompt).toContain("/opt/homebrew/bin/ffmpeg");
    expect(issue!.aiPrompt).toContain("GET http://127.0.0.1:17420/api/health?refresh=1");
  });

  it("returns null for FFmpeg when fully available or in web preview mode", () => {
    expect(
      buildFfmpegEnvironmentIssue(
        {
          available: true,
          ffprobeAvailable: true,
          preferredEncoder: "h264_nvenc",
          availableEncoders: ["h264_nvenc", "libx264"],
          binaryPath: "C:\\ffmpeg\\bin\\ffmpeg.exe",
          ffprobePath: "C:\\ffmpeg\\bin\\ffprobe.exe",
        },
        { isDesktop: true, locale: "zh" },
      ),
    ).toBeNull();

    expect(
      buildFfmpegEnvironmentIssue(
        {
          available: false,
          ffprobeAvailable: false,
          preferredEncoder: "browser-preview",
          availableEncoders: [],
        },
        { isDesktop: false, locale: "en" },
      ),
    ).toBeNull();
  });

  it("builds WebGPU fallback, desktop-runtime, and bridge-offline notices with AI prompts", () => {
    expect(
      buildWebGpuFallbackIssue({ backend: "webgpu", platform: "windows", locale: "zh" }),
    ).toBeNull();

    const gpu = buildWebGpuFallbackIssue({ backend: "webgl2", platform: "macos", locale: "en" });
    expect(gpu?.id).toBe("webgpu-fallback");
    expect(gpu?.severity).toBe("warning");
    expect(gpu?.aiPrompt).toContain("Metal");

    const desktopReq = buildDesktopRuntimeIssue({
      featureNameZh: "本地音频 STFT 频谱扫描",
      featureNameEn: "Local audio STFT scanning",
      locale: "zh",
    });
    expect(desktopReq.id).toBe("desktop-runtime-required");
    expect(desktopReq.severity).toBe("info");
    expect(desktopReq.manualCommand).toBe("pnpm tauri:dev");
    expect(desktopReq.aiPrompt).toContain("STFT");

    const bridgeDown = buildBridgeOfflineIssue({
      bridgeInfo: {
        running: false,
        port: 17420,
        url: "http://127.0.0.1:17420",
        discoveryPath: "~/.pie-aicut/bridge.json",
      },
      platform: "windows",
      locale: "en",
    });
    expect(bridgeDown?.id).toBe("bridge-offline");
    expect(bridgeDown?.manualCommand).toContain("17420");
  });

  it("collects and sorts multiple environment issues by severity and formats resolved summary", () => {
    const issues = collectEnvironmentIssues(
      {
        isDesktop: true,
        platform: "windows",
        renderBackend: "webgl2",
        ffmpeg: {
          available: false,
          ffprobeAvailable: false,
          preferredEncoder: "unavailable",
          availableEncoders: [],
          platform: "windows",
        },
        bridgeInfo: {
          running: false,
          port: 17420,
          url: "http://127.0.0.1:17420",
          discoveryPath: "~/.pie-aicut/bridge.json",
        },
      },
      "zh",
    );

    expect(issues.map((i) => i.id)).toEqual([
      "ffmpeg-missing",
      "webgpu-fallback",
      "bridge-offline",
    ]);

    const summary = formatEnvironmentResolvedSummary(
      {
        renderBackend: "webgpu",
        ffmpeg: {
          available: true,
          ffprobeAvailable: true,
          preferredEncoder: "h264_nvenc",
          availableEncoders: ["h264_nvenc", "libx264"],
          binaryPath: "C:\\ffmpeg\\bin\\ffmpeg.exe",
        },
      },
      "en",
    );
    expect(summary).toContain("h264_nvenc");
    expect(summary).toContain("WebGPU");
  });

  it("exposes live refreshable environment diagnostics via studio_health bridge command", async () => {
    const project = createBlankStudioProject();
    const reviewDoc = createEmptyReviewDoc(project);
    const getEnvironmentStatus = vi.fn(async (opts?: { refresh?: boolean }) => ({
      runtime: "tauri-desktop",
      platform: "windows",
      renderBackend: "webgpu",
      ffmpeg: {
        available: true,
        ffprobeAvailable: true,
        preferredEncoder: opts?.refresh ? "h264_nvenc" : "libx264",
      },
    }));

    const host: AgentBridgeHost = {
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
      getEnvironmentStatus,
    };

    const res = await executeAgentBridgeCommandAsync("studio_health", { refresh: true }, host);
    expect(res.ok).toBe(true);
    expect(getEnvironmentStatus).toHaveBeenCalledWith({ refresh: true });
    if (res.ok) {
      const payload = res.data as { environment?: { ffmpeg?: { preferredEncoder?: string } } };
      expect(payload.environment?.ffmpeg?.preferredEncoder).toBe("h264_nvenc");
    }
  });

  it("emits info-level asr-missing with faster-whisper AI setup prompt when local ASR is unavailable", () => {
    const issues = collectEnvironmentIssues(
      {
        isDesktop: true,
        platform: "windows",
        renderBackend: "webgpu",
        ffmpeg: {
          available: true,
          ffprobeAvailable: true,
          preferredEncoder: "libx264",
          availableEncoders: ["libx264"],
        },
        asr: {
          available: false,
          preferredEngine: "none",
          fasterWhisperAvailable: false,
          whisperCliAvailable: false,
        },
        bridgeInfo: {
          running: true,
          port: 17420,
          url: "http://127.0.0.1:17420",
          discoveryPath: "~/.pie-aicut/bridge.json",
        },
      },
      "zh",
    );

    expect(issues.map((i) => i.id)).toEqual(["asr-missing"]);
    expect(issues[0]!.severity).toBe("info");
    expect(issues[0]!.aiPrompt).toContain("pip install -U faster-whisper");
    expect(issues[0]!.aiPrompt).toContain("/api/health?refresh=1");

    const okSummary = formatEnvironmentResolvedSummary(
      {
        renderBackend: "webgpu",
        ffmpeg: {
          available: true,
          ffprobeAvailable: true,
          preferredEncoder: "libx264",
          availableEncoders: ["libx264"],
        },
        asr: {
          available: true,
          preferredEngine: "faster-whisper",
          fasterWhisperAvailable: true,
          whisperCliAvailable: false,
        },
      },
      "zh",
    );
    expect(okSummary).toContain("faster-whisper");
  });
});
