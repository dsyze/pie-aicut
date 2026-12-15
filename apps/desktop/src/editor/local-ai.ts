import type { LocalAiStatusDto, VisualWindowTagDto } from "../tauri-bridge";

/**
 * Download task key helpers matching `apps/desktop/src-tauri/src/downloads.rs`
 * and `apps/desktop/src-tauri/src/local_ai.rs` verbatim so UI progress rings
 * stay synchronized with background downloads.
 */
export function localAiRuntimeDownloadKey(
  runtimeId: "llama-cpp" | "whisper-cpp" | "sherpa-onnx",
): string {
  return `runtime:${runtimeId}`;
}

export function localAiModelDownloadKey(
  category: "vlm" | "whisper" | "tts" | string,
  modelId: string,
): string {
  return `model:${category}:${modelId}`;
}

export function matchesLocalAiCards(
  kindFilter: string,
  query: string,
): { showVision: boolean; showWhisper: boolean; showTts: boolean; anyVisible: boolean } {
  const q = query.trim().toLowerCase();
  const visionMatchesQuery =
    !q ||
    [
      "local",
      "vision",
      "vlm",
      "qwen",
      "qwen2.5-vl",
      "llama.cpp",
      "llama-server",
      "metal",
      "视觉",
      "多模态",
      "口播",
      "视频理解",
      "废片",
      "talking-head",
    ].some((kw) => kw.includes(q) || q.includes(kw));

  const whisperMatchesQuery =
    !q ||
    [
      "local",
      "asr",
      "whisper",
      "whisper.cpp",
      "whisper-cli",
      "ggml",
      "metal",
      "语音",
      "转写",
      "字幕",
      "口播",
      "免python",
    ].some((kw) => kw.includes(q) || q.includes(kw));

  const ttsMatchesQuery =
    !q ||
    [
      "local",
      "tts",
      "voice",
      "voiceover",
      "speech",
      "kokoro",
      "sherpa",
      "sherpa-onnx",
      "dub",
      "dubbing",
      "narration",
      "音频",
      "语音",
      "配音",
      "旁白",
      "合成",
      "音色",
      "朗读",
      "播音",
    ].some((kw) => kw.includes(q) || q.includes(kw));

  const showVision = (kindFilter === "all" || kindFilter === "vision") && visionMatchesQuery;
  const showWhisper = (kindFilter === "all" || kindFilter === "asr") && whisperMatchesQuery;
  const showTts = (kindFilter === "all" || kindFilter === "asr") && ttsMatchesQuery;
  return {
    showVision,
    showWhisper,
    showTts,
    anyVisible: showVision || showWhisper || showTts,
  };
}

export function formatKeepHintLabel(keepHint: string, locale: "zh" | "en" = "zh"): string {
  const norm = keepHint.trim().toLowerCase();
  if (norm === "silent-demo-keep") {
    return locale === "en" ? "Keep (Silent Demo)" : "保留（静默实操演示）";
  }
  if (norm === "ng-cut" || norm === "likely-ng") {
    return locale === "en" ? "Likely NG / Retake" : "疑似 NG / 重录废片";
  }
  if (norm === "cut-candidate") {
    return locale === "en" ? "Review for Cutting" : "候选剪除片段，需复核";
  }
  if (norm === "broll-candidate") {
    return locale === "en" ? "B-Roll Candidate" : "候选 B-Roll 画面";
  }
  return locale === "en" ? "Keep" : "保留口播";
}

export function formatShotTypeLabel(shotType: string, locale: "zh" | "en" = "zh"): string {
  const norm = shotType.trim().toLowerCase();
  switch (norm) {
    case "screen-demo":
      return locale === "en" ? "Screen Demo" : "录屏/演示";
    case "product-closeup":
      return locale === "en" ? "Product Close-up" : "产品特写";
    case "whiteboard-notes":
      return locale === "en" ? "Whiteboard / Notes" : "板书/提词器";
    case "b-roll":
      return "B-Roll";
    case "black-or-transition":
      return locale === "en" ? "Blank / Transition" : "黑屏/过渡";
    case "talking-head":
      return locale === "en" ? "Talking Head" : "口播正脸";
    default:
      return shotType || (locale === "en" ? "Unknown" : "未知画面");
  }
}

export interface VisualWindowSummary {
  total: number;
  keep: number;
  silentDemoKeep: number;
  ngCut: number;
  brollCandidate: number;
}

export function summarizeVisualWindows(
  windows: readonly Pick<VisualWindowTagDto, "keepHint">[],
): VisualWindowSummary {
  let keep = 0;
  let silentDemoKeep = 0;
  let ngCut = 0;
  let brollCandidate = 0;

  for (const w of windows) {
    const h = w.keepHint.trim().toLowerCase();
    if (h === "silent-demo-keep") silentDemoKeep += 1;
    else if (h === "ng-cut" || h === "likely-ng" || h === "cut-candidate") ngCut += 1;
    else if (h === "broll-candidate") brollCandidate += 1;
    else keep += 1;
  }

  return {
    total: windows.length,
    keep,
    silentDemoKeep,
    ngCut,
    brollCandidate,
  };
}

export interface HardwareRecommendInput {
  os?: string;
  arch?: string;
  totalRamBytes?: number;
  gpuVramBytes?: number;
  unifiedMemory?: boolean;
  gpuName?: string | null;
}

export function recommendLocalAiPresetId(
  category: "vlm" | "whisper" | "tts",
  env: HardwareRecommendInput,
): string {
  const GiB = 1024 ** 3;
  const ramGb = (env.totalRamBytes ?? 0) / GiB;
  const vramGb = (env.gpuVramBytes ?? 0) / GiB;

  if (category === "tts") {
    return "kokoro-v1.1-zh-int8";
  }

  if (category === "whisper") {
    if (ramGb > 0 && ramGb < 16 && vramGb < 4) {
      return "whisper-small-q5";
    }
    return "whisper-large-v3-turbo-q5";
  }

  // Intel Mac without Apple Silicon unified memory runs much faster with 3B-Q4.
  if (env.os === "macos" && env.arch === "x86_64") {
    return "qwen2.5-vl-3b-q4";
  }

  // Apple Silicon unified memory tiers
  if (env.unifiedMemory) {
    if (ramGb >= 31) return "qwen2.5-vl-7b-q8";
    if (ramGb >= 15) return "qwen2.5-vl-7b-q4";
    if (ramGb > 0) return "qwen2.5-vl-3b-q4";
  }

  // Discrete GPU VRAM tiers (Windows / Linux)
  if (vramGb > 0) {
    if (vramGb >= 11) return "qwen2.5-vl-7b-q8";
    if (vramGb >= 7) return "qwen2.5-vl-7b-q4";
    return "qwen2.5-vl-3b-q4";
  }

  // CPU / integrated-only fallback when RAM is known
  if (ramGb > 0) {
    return ramGb >= 24 ? "qwen2.5-vl-7b-q4" : "qwen2.5-vl-3b-q4";
  }

  return "qwen2.5-vl-7b-q4";
}

export function formatHostHardwareBadge(hw?: HardwareRecommendInput | null): string | null {
  if (!hw) return null;
  const GiB = 1024 ** 3;
  const ramGb = hw.totalRamBytes ? Math.round(hw.totalRamBytes / GiB) : 0;
  const vramGb = hw.gpuVramBytes ? Math.round(hw.gpuVramBytes / GiB) : 0;
  const parts: string[] = [];
  if (hw.gpuName) parts.push(hw.gpuName);
  if (hw.unifiedMemory && ramGb > 0) {
    parts.push(`${ramGb} GB 统一内存`);
  } else {
    if (vramGb > 0) parts.push(`${vramGb} GB VRAM`);
    if (ramGb > 0) parts.push(`${ramGb} GB RAM`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export interface LocalAiHealthSummary {
  vlm: {
    ready: boolean;
    running: boolean;
    port: number | null;
    backendMode: string;
    activeModelId: string;
    runningModelId: string | null;
    installedModels: string[];
    recommendedTools: string[];
  };
  whisper: {
    ready: boolean;
    runtimeAvailable: boolean;
    activeModelId: string;
    installedModels: string[];
    recommendedTools: string[];
  };
  tts: {
    ready: boolean;
    runtimeAvailable: boolean;
    backendMode: string;
    activeModelId: string;
    activeVoiceId: string;
    installedModels: string[];
    recommendedTools: string[];
  };
}

/**
 * Compact, Agent-friendly summary of built-in local AI readiness (Qwen2.5-VL,
 * whisper.cpp, Kokoro TTS) included in `studio_health` / `GET /api/health` so
 * external AI Agents immediately discover installed local models and their
 * corresponding MCP/REST tools.
 */
export function summarizeLocalAiForHealth(
  status: LocalAiStatusDto | null | undefined,
): LocalAiHealthSummary | null {
  if (!status) return null;
  const cfg = status.config;
  return {
    vlm: {
      ready: Boolean(status.vlmReadyForScan),
      running: Boolean(status.vlmRunning),
      port: status.vlmPort ?? null,
      backendMode: cfg.backendMode || "builtin",
      activeModelId: cfg.activeVlmModelId || "",
      runningModelId: status.vlmRunningModelId ?? null,
      installedModels: (status.vlmModels ?? []).filter((m) => m.installed).map((m) => m.id),
      recommendedTools: ["media_index_visual", "media_analyze_talking_head"],
    },
    whisper: {
      ready: Boolean(status.whisperReady),
      runtimeAvailable: Boolean(status.whisperRuntimeAvailable),
      activeModelId: cfg.activeWhisperModelId || "",
      installedModels: (status.whisperModels ?? []).filter((m) => m.installed).map((m) => m.id),
      recommendedTools: ["media_transcribe", "media_analyze_talking_head"],
    },
    tts: {
      ready: Boolean(status.ttsReady),
      runtimeAvailable: Boolean(status.ttsRuntimeAvailable),
      backendMode: cfg.ttsBackendMode || "builtin",
      activeModelId: cfg.activeTtsModelId || "",
      activeVoiceId: cfg.activeTtsVoiceId || "",
      installedModels: (status.ttsModels ?? []).filter((m) => m.installed).map((m) => m.id),
      recommendedTools: ["tts_list_voices", "media_synthesize_voice"],
    },
  };
}

type LocalAiChangeListener = () => void;
const localAiListeners = new Set<LocalAiChangeListener>();

export function subscribeLocalAiChanged(listener: LocalAiChangeListener): () => void {
  localAiListeners.add(listener);
  return () => {
    localAiListeners.delete(listener);
  };
}

export function notifyLocalAiChanged(): void {
  for (const listener of [...localAiListeners]) {
    try {
      listener();
    } catch {
      // Listener errors should never break download completion notifications.
    }
  }
}
