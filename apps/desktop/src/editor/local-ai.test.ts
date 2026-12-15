import { describe, expect, it, vi } from "vitest";
import { createBlankStudioProject, type MappieProject } from "@mappie/schema";
import { executeAgentBridgeCommandAsync, type AgentBridgeHost } from "./agent-bridge";
import { scanProjectEnglishTerms } from "./polyphone-qc";
import {
  formatKeepHintLabel,
  formatShotTypeLabel,
  localAiModelDownloadKey,
  localAiRuntimeDownloadKey,
  matchesLocalAiCards,
  notifyLocalAiChanged,
  recommendLocalAiPresetId,
  subscribeLocalAiChanged,
  summarizeLocalAiForHealth,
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
    expect(localAiRuntimeDownloadKey("sherpa-onnx")).toBe("runtime:sherpa-onnx");
    expect(localAiModelDownloadKey("vlm", "qwen2.5-vl-7b-q4")).toBe("model:vlm:qwen2.5-vl-7b-q4");
    expect(localAiModelDownloadKey("whisper", "whisper-large-v3-turbo-q5")).toBe(
      "model:whisper:whisper-large-v3-turbo-q5",
    );
    expect(localAiModelDownloadKey("tts", "kokoro-v1.1-zh-int8")).toBe(
      "model:tts:kokoro-v1.1-zh-int8",
    );
    expect(matchesLocalAiCards("vision", "")).toEqual({
      showVision: true,
      showWhisper: false,
      showTts: false,
      anyVisible: true,
    });
    expect(matchesLocalAiCards("asr", "whisper")).toEqual({
      showVision: false,
      showWhisper: true,
      showTts: false,
      anyVisible: true,
    });
    expect(matchesLocalAiCards("asr", "配音")).toEqual({
      showVision: false,
      showWhisper: false,
      showTts: true,
      anyVisible: true,
    });
    expect(matchesLocalAiCards("asr", "kokoro")).toEqual({
      showVision: false,
      showWhisper: false,
      showTts: true,
      anyVisible: true,
    });
    expect(matchesLocalAiCards("recorder", "")).toEqual({
      showVision: false,
      showWhisper: false,
      showTts: false,
      anyVisible: false,
    });
  });

  it("summarizes visual window keep hints and formats localized labels", () => {
    const summary = summarizeVisualWindows([
      { keepHint: "keep" },
      { keepHint: "silent-demo-keep" },
      { keepHint: "ng-cut" },
      { keepHint: "likely-ng" },
      { keepHint: "cut-candidate" },
      { keepHint: "broll-candidate" },
    ]);
    expect(summary).toEqual({
      total: 6,
      keep: 1,
      silentDemoKeep: 1,
      ngCut: 3,
      brollCandidate: 1,
    });
    expect(formatKeepHintLabel("silent-demo-keep", "zh")).toContain("静默");
    expect(formatKeepHintLabel("ng-cut", "en")).toContain("NG");
    expect(formatKeepHintLabel("likely-ng")).toBe(formatKeepHintLabel("ng-cut"));
    expect(formatKeepHintLabel("cut-candidate")).toContain("复核");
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
    expect(recommendLocalAiPresetId("tts", { os: "windows", arch: "x86_64" })).toBe(
      "kokoro-v1.1-zh-int8",
    );

    const listener = vi.fn();
    const unsub = subscribeLocalAiChanged(listener);
    notifyLocalAiChanged();
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
    notifyLocalAiChanged();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it.each(["media_transcribe", "media_analyze_talking_head"])("passes ASR hints through %s", async (command) => {
    const asr = vi.fn(async () => ({}));
    const host = makeTestHost({ transcribeMedia: asr, analyzeTalkingHead: asr });
    const params = { path: "clip.wav", prompt: "行业术语", hotwords: ["敏宝", "自护力"] };
    const result = await executeAgentBridgeCommandAsync(command, params, host);
    expect(result.ok).toBe(true);
    expect(asr).toHaveBeenCalledWith(expect.objectContaining(params));
    const invalid = await executeAgentBridgeCommandAsync(command, { ...params, hotwords: ["a", 1] }, host);
    expect(invalid.ok).toBe(false);
    expect(asr).toHaveBeenCalledTimes(1);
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

  it("dispatches tts_list_voices and media_synthesize_voice via AgentBridgeHost", async () => {
    const noHostVoices = await executeAgentBridgeCommandAsync("tts_list_voices", {}, makeTestHost());
    expect(noHostVoices.ok).toBe(false);
    const noHostSynth = await executeAgentBridgeCommandAsync(
      "media_synthesize_voice",
      { text: "你好" },
      makeTestHost(),
    );
    expect(noHostSynth.ok).toBe(false);

    const listTtsVoices = vi.fn(async () => ({
      ok: true,
      ttsReady: true,
      voices: [{ id: "zf_001", sid: 3, name: "zf_001", language: "zh", gender: "female", style: "清亮女声" }],
    }));
    const synthesizeVoice = vi.fn(async () => ({
      ok: true,
      path: "D:/proj/vo.wav",
      durationSec: 2.35,
      sampleRate: 24000,
      engine: "sherpa-onnx:kokoro",
      voiceId: "zf_001",
    }));
    const host = makeTestHost({ listTtsVoices, synthesizeVoice });

    const voicesRes = await executeAgentBridgeCommandAsync("tts_list_voices", {}, host);
    expect(voicesRes.ok).toBe(true);
    expect(listTtsVoices).toHaveBeenCalledTimes(1);

    const emptyTextRes = await executeAgentBridgeCommandAsync("media_synthesize_voice", { text: "  " }, host);
    expect(emptyTextRes.ok).toBe(false);

    const synthRes = await executeAgentBridgeCommandAsync(
      "media_synthesize_voice",
      {
        text: "测试配音合成",
        outputPath: "D:/proj/vo.wav",
        voiceId: "zf_001",
        speed: 1.1,
        modelId: "kokoro-v1.1-zh-int8",
        returnBase64: false,
      },
      host,
    );
    expect(synthRes.ok).toBe(true);
    expect(synthesizeVoice).toHaveBeenCalledWith({
      text: "测试配音合成",
      outputPath: "D:/proj/vo.wav",
      voiceId: "zf_001",
      speed: 1.1,
      modelId: "kokoro-v1.1-zh-int8",
      returnBase64: false,
    });

    const segsRes = await executeAgentBridgeCommandAsync(
      "media_synthesize_voice",
      {
        segments: ["第一句旁白。", "第二句旁白。"],
        sentencePauseMs: 200,
        captionMaxChars: 24,
        returnCaptions: true,
      },
      host,
    );
    expect(segsRes.ok).toBe(true);
    expect(synthesizeVoice).toHaveBeenLastCalledWith({
      segments: ["第一句旁白。", "第二句旁白。"],
      outputPath: undefined,
      voiceId: undefined,
      speed: undefined,
      modelId: undefined,
      returnBase64: undefined,
      returnCaptions: true,
      captionMaxChars: 24,
      sentencePauseMs: 200,
    });
  });

  it("creates new project files non-destructively via project_create", async () => {
    const createProjectFile = vi.fn(async (opts: { path: string; content: string; overwrite?: boolean }) => opts.path);
    const openProjectFile = vi.fn(async (filePath: string) => ({
      id: "new-demo",
      title: "New Demo",
      scenes: 1,
      totalDurationSec: 5,
      filePath,
    }));
    const host = makeTestHost({ createProjectFile, openProjectFile });

    const missingPath = await executeAgentBridgeCommandAsync("project_create", {}, host);
    expect(missingPath.ok).toBe(false);

    const badTpl = await executeAgentBridgeCommandAsync(
      "project_create",
      { path: "D:/work/demo.mappie.json", template: "template-unknown" },
      host,
    );
    expect(badTpl.ok).toBe(false);

    const created = await executeAgentBridgeCommandAsync(
      "project_create",
      {
        path: "D:/work/ai-short.mappie.json",
        template: "template-blank-studio",
        title: "AI Short",
        aspect: "9:16",
        fps: 60,
        theme: "theme-apple-keynote",
        themeOverrides: { cardScale: 1.2, accent: "#0071e3" },
      },
      host,
    );
    expect(created.ok).toBe(true);
    expect(createProjectFile).toHaveBeenCalledTimes(1);
    expect(openProjectFile).not.toHaveBeenCalled();
    if (created.ok) {
      const data = created.data as {
        filePath: string;
        aspect: string;
        resolution: [number, number];
        fps: number;
        theme: string;
        openedInStudio: boolean;
        project: { meta: { id: string; title: string }; themeOverrides?: Record<string, unknown> };
      };
      expect(data.filePath).toBe("D:/work/ai-short.mappie.json");
      expect(data.aspect).toBe("9:16");
      expect(data.resolution).toEqual([1080, 1920]);
      expect(data.fps).toBe(60);
      expect(data.theme).toBe("asset://official/theme-apple-keynote");
      expect(data.openedInStudio).toBe(false);
      expect(data.project.meta.id).toBe("ai-short");
      expect(data.project.meta.title).toBe("AI Short");
      expect(data.project.themeOverrides?.cardScale).toBe(1.2);
    }

    const createdAndOpened = await executeAgentBridgeCommandAsync(
      "project_create",
      {
        path: "D:/work/opened.mappie.json",
        openInStudio: true,
        overwrite: true,
      },
      host,
    );
    expect(createdAndOpened.ok).toBe(true);
    expect(openProjectFile).toHaveBeenCalledWith("D:/work/opened.mappie.json");
  });

  it("returns previousProject auto-save metadata cleanly on project_open_file", async () => {
    const openProjectFile = vi.fn(async (filePath: string) => ({
      id: "claude-proj",
      title: "Claude Demo",
      scenes: 2,
      totalDurationSec: 12.5,
      filePath,
      previousProject: {
        id: "doubao-proj",
        title: "豆包",
        filePath: "D:/work/doubao.mappie.json",
        autoSaved: true,
      },
    }));
    const host = makeTestHost({ openProjectFile });
    const res = await executeAgentBridgeCommandAsync(
      "project_open_file",
      { path: "D:/work/claude.mappie.json" },
      host,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.summary).toContain("豆包");
      const data = res.data as {
        id: string;
        previousProject?: { id: string; title: string; autoSaved: boolean };
      };
      expect(data.id).toBe("claude-proj");
      expect(data.previousProject?.title).toBe("豆包");
      expect(data.previousProject?.autoSaved).toBe(true);
    }
  });

  it("summarizes localAi status cleanly for studio_health", () => {
    expect(summarizeLocalAiForHealth(null)).toBeNull();
    const summary = summarizeLocalAiForHealth({
      config: {
        backendMode: "builtin",
        activeVlmModelId: "qwen2.5-vl-7b-q4",
        activeWhisperModelId: "whisper-large-v3-turbo-q5",
        mirrorMode: "hf-mirror",
        idleUnloadSecs: 180,
        gpuLayers: -1,
        ttsBackendMode: "builtin",
        activeTtsModelId: "kokoro-v1.1-zh-int8",
        activeTtsVoiceId: "zf_001",
        ttsSpeed: 1,
      },
      llamaServerAvailable: true,
      vlmRunning: true,
      vlmPort: 61016,
      vlmRunningModelId: "qwen2.5-vl-7b-q4",
      vlmReadyForScan: true,
      vlmModels: [
        {
          id: "qwen2.5-vl-7b-q4",
          category: "vlm",
          name: "Qwen2.5-VL-7B Q4",
          description: "",
          repo: "",
          license: "Apache-2.0",
          quantization: "Q4_K_M",
          approxBytes: 0,
          recommended: true,
          installed: true,
          active: true,
          localDir: "",
          actualBytes: 0,
        },
      ],
      whisperRuntimeAvailable: true,
      whisperReady: false,
      whisperModels: [],
      ttsRuntimeAvailable: true,
      ttsReady: true,
      ttsModels: [
        {
          id: "kokoro-v1.1-zh-int8",
          category: "tts",
          name: "Kokoro",
          description: "",
          repo: "",
          license: "Apache-2.0",
          quantization: "int8",
          approxBytes: 0,
          recommended: true,
          installed: true,
          active: true,
          localDir: "",
          actualBytes: 0,
        },
      ],
      ttsVoices: [],
      storageDir: "",
      diskUsageBytes: 0,
    });
    expect(summary).toEqual({
      vlm: {
        ready: true,
        running: true,
        port: 61016,
        backendMode: "builtin",
        activeModelId: "qwen2.5-vl-7b-q4",
        runningModelId: "qwen2.5-vl-7b-q4",
        installedModels: ["qwen2.5-vl-7b-q4"],
        recommendedTools: ["media_index_visual", "media_analyze_talking_head"],
      },
      whisper: {
        ready: false,
        runtimeAvailable: true,
        activeModelId: "whisper-large-v3-turbo-q5",
        installedModels: [],
        recommendedTools: ["media_transcribe", "media_analyze_talking_head"],
      },
      tts: {
        ready: true,
        runtimeAvailable: true,
        backendMode: "builtin",
        activeModelId: "kokoro-v1.1-zh-int8",
        activeVoiceId: "zf_001",
        installedModels: ["kokoro-v1.1-zh-int8"],
        recommendedTools: ["tts_list_voices", "media_synthesize_voice"],
      },
    });
  });

  it("merges project and call pronunciations in media_synthesize_voice and updates dictionaries via tts_pronunciations & patch", async () => {
    let curProject: MappieProject = createBlankStudioProject();
    let globalDict: Record<string, string> = { Claude: "克劳德", OpenAI: "奥本AI" };
    const synthesizeVoice = vi.fn(async () => ({
      ok: true,
      path: "D:/proj/vo.wav",
      durationSec: 1.5,
      sampleRate: 24000,
      engine: "sherpa-onnx:kokoro",
      voiceId: "zf_001",
    }));

    const host = makeTestHost({
      getProject: () => curProject,
      commitProject: (next) => {
        curProject = next;
      },
      synthesizeVoice,
      getTtsPronunciations: async () => ({ ...globalDict }),
      saveTtsPronunciations: async (entries) => {
        globalDict = { ...entries };
        return globalDict;
      },
    });

    // Apply set_audio_pronunciations patch op
    const patchRes = await executeAgentBridgeCommandAsync(
      "project_apply_patch",
      {
        ops: [
          {
            op: "set_audio_pronunciations",
            pronunciations: { Anthropic: "安斯罗皮克", Claude: "克洛德" },
          },
        ],
        summary: "设置工程发音词典",
      },
      host,
    );
    expect(patchRes.ok).toBe(true);
    expect(curProject.audio.pronunciations).toEqual({
      Anthropic: "安斯罗皮克",
      Claude: "克洛德",
    });

    // Call media_synthesize_voice with per-call override: project + call merge
    const synthRes = await executeAgentBridgeCommandAsync(
      "media_synthesize_voice",
      {
        text: "Claude 与 Anthropic 发布更新",
        pronunciations: { Claude: "克劳德二号" },
      },
      host,
    );
    expect(synthRes.ok).toBe(true);
    expect(synthesizeVoice).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Claude 与 Anthropic 发布更新",
        pronunciations: {
          Anthropic: "安斯罗皮克",
          Claude: "克劳德二号",
        },
      }),
    );

    // tts_pronunciations get (merged)
    const getMerged = await executeAgentBridgeCommandAsync(
      "tts_pronunciations",
      { action: "get", scope: "merged" },
      host,
    );
    expect(getMerged.ok).toBe(true);
    if (!getMerged.ok) throw new Error(getMerged.error);
    expect((getMerged.data as { entries: Record<string, string> }).entries).toEqual({
      Claude: "克洛德",
      OpenAI: "奥本AI",
      Anthropic: "安斯罗皮克",
    });

    // tts_pronunciations merge global & delete project key
    const mergeGlobal = await executeAgentBridgeCommandAsync(
      "tts_pronunciations",
      { action: "merge", scope: "global", entries: { Qwen: "千问" } },
      host,
    );
    expect(mergeGlobal.ok).toBe(true);
    expect(globalDict.Qwen).toBe("千问");

    const delProject = await executeAgentBridgeCommandAsync(
      "tts_pronunciations",
      { action: "delete", scope: "project", keys: ["Claude"] },
      host,
    );
    expect(delProject.ok).toBe(true);
    expect(curProject.audio.pronunciations).toEqual({ Anthropic: "安斯罗皮克" });

    // Writing directly to merged must error clearly
    const badWrite = await executeAgentBridgeCommandAsync(
      "tts_pronunciations",
      { action: "set", scope: "merged", entries: { A: "B" } },
      host,
    );
    expect(badWrite.ok).toBe(false);
  });

  it("scans unmapped English terms while ignoring inline {{display|spoken}} spans and mapped terms", () => {
    const proj = createBlankStudioProject();
    proj.audio.pronunciations = { Anthropic: "安斯罗皮克" };
    proj.scenes[0]!.voice.narration =
      "今天用 {{Claude|克劳德}}、WebGPU 和 Anthropic，还有 Claude 的 Agent，WebGPU 很快。";

    const hits = scanProjectEnglishTerms(proj, { Agent: "代理" });
    const terms = hits.map((h) => h.term);
    expect(terms).toContain("WebGPU");
    expect(terms).toContain("Claude"); // second un-annotated occurrence of Claude still detected
    expect(terms).not.toContain("Anthropic"); // mapped in project.audio.pronunciations
    expect(terms).not.toContain("Agent"); // mapped in global dict argument
    const webgpu = hits.find((h) => h.term === "WebGPU");
    expect(webgpu?.count).toBe(2);
  });
});
