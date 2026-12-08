import type { VisualWindowTagDto } from "../tauri-bridge";

/**
 * Download task key helpers matching `apps/desktop/src-tauri/src/downloads.rs`
 * and `apps/desktop/src-tauri/src/local_ai.rs` verbatim so UI progress rings
 * stay synchronized with background downloads.
 */
export function localAiRuntimeDownloadKey(runtimeId: "llama-cpp" | "whisper-cpp"): string {
  return `runtime:${runtimeId}`;
}

export function localAiModelDownloadKey(
  category: "vlm" | "whisper" | string,
  modelId: string,
): string {
  return `model:${category}:${modelId}`;
}

export function matchesLocalAiCards(
  kindFilter: string,
  query: string,
): { showVision: boolean; showWhisper: boolean; anyVisible: boolean } {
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

  const showVision = (kindFilter === "all" || kindFilter === "vision") && visionMatchesQuery;
  const showWhisper = (kindFilter === "all" || kindFilter === "asr") && whisperMatchesQuery;
  return {
    showVision,
    showWhisper,
    anyVisible: showVision || showWhisper,
  };
}

export function formatKeepHintLabel(keepHint: string, locale: "zh" | "en" = "zh"): string {
  const norm = keepHint.trim().toLowerCase();
  if (norm === "silent-demo-keep") {
    return locale === "en" ? "Keep (Silent Demo)" : "保留（静默实操演示）";
  }
  if (norm === "ng-cut") {
    return locale === "en" ? "Likely NG / Retake" : "疑似 NG / 重录废片";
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
    else if (h === "ng-cut") ngCut += 1;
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

export function recommendLocalAiPresetId(
  category: "vlm" | "whisper",
  env: { os?: string; arch?: string },
): string {
  if (category === "whisper") {
    return "whisper-large-v3-turbo-q5";
  }
  // Apple Silicon (24GB unified memory sweet spot) or desktop GPUs default to Qwen2.5-VL-7B-Q4;
  // fallback x86 macOS laptops without Apple Silicon work faster with 3B-Q4.
  if (env.os === "macos" && env.arch === "x86_64") {
    return "qwen2.5-vl-3b-q4";
  }
  return "qwen2.5-vl-7b-q4";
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
