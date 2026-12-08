import { useSyncExternalStore } from "react";
import {
  isTauriRuntime,
  openExternalUrl,
  tauriCancelDownload,
  tauriClearFinishedDownloads,
  tauriEnqueueAppUpdateDownload,
  tauriEnqueueAssetDownload,
  tauriEnqueueFfmpegDownload,
  tauriEnqueueFileDownload,
  tauriEnqueuePluginDownload,
  tauriListDownloads,
  tauriListenDownloads,
  tauriRemoveDownload,
  tauriRetryDownload,
  type DownloadKind,
  type DownloadStatus,
  type DownloadTaskDto,
} from "../tauri-bridge";

export type { DownloadKind, DownloadStatus, DownloadTaskDto };
export type DownloadTask = DownloadTaskDto;

export interface DownloadSummary {
  totalCount: number;
  activeCount: number;
  queuedCount: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  totalSpeedBps: number;
  aggregateProgress: number | null;
  unreadCompletedCount: number;
  unreadFailedCount: number;
}

export interface DownloadManagerSnapshot {
  tasks: DownloadTask[];
  summary: DownloadSummary;
  popoverOpen: boolean;
  initialized: boolean;
}

export function isDownloadActive(status: DownloadStatus): boolean {
  return (
    status === "queued" ||
    status === "downloading" ||
    status === "verifying" ||
    status === "extracting"
  );
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatSpeed(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps) || bps <= 0) return "0 B/s";
  return `${formatBytes(bps)}/s`;
}

export function formatEta(
  sec: number | null | undefined,
  locale: "zh" | "en" = "zh",
): string | null {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return null;
  const total = Math.max(1, Math.round(sec));
  if (total < 60) {
    return locale === "en" ? `${total}s` : `${total}秒`;
  }
  const mins = Math.floor(total / 60);
  const remSec = total % 60;
  if (mins < 60) {
    return locale === "en" ? `${mins}m ${remSec}s` : `${mins}分${remSec}秒`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return locale === "en" ? `${hours}h ${remMins}m` : `${hours}小时${remMins}分`;
}

export function computeDownloadSummary(
  tasks: readonly DownloadTask[],
  unreadCompletedIds: ReadonlySet<string>,
  unreadFailedIds: ReadonlySet<string>,
): DownloadSummary {
  let activeCount = 0;
  let queuedCount = 0;
  let completedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  let totalSpeedBps = 0;

  let knownBytesDone = 0;
  let knownBytesTotal = 0;
  let allActiveHaveKnownBytes = true;
  let progressSum = 0;
  let progressCount = 0;

  for (const t of tasks) {
    if (isDownloadActive(t.status)) {
      activeCount += 1;
      if (t.status === "queued") queuedCount += 1;
      totalSpeedBps += Math.max(0, t.speedBps || 0);

      if (t.totalBytes != null && t.totalBytes > 0) {
        knownBytesDone += Math.min(Math.max(0, t.downloadedBytes || 0), t.totalBytes);
        knownBytesTotal += t.totalBytes;
      } else {
        allActiveHaveKnownBytes = false;
      }

      if (t.progress != null && Number.isFinite(t.progress)) {
        progressSum += Math.min(1, Math.max(0, t.progress));
        progressCount += 1;
      }
    } else if (t.status === "completed") {
      completedCount += 1;
    } else if (t.status === "failed") {
      failedCount += 1;
    } else if (t.status === "cancelled") {
      cancelledCount += 1;
    }
  }

  let aggregateProgress: number | null = null;
  if (activeCount > 0) {
    if (allActiveHaveKnownBytes && knownBytesTotal > 0) {
      aggregateProgress = Math.min(1, Math.max(0, knownBytesDone / knownBytesTotal));
    } else if (progressCount > 0) {
      aggregateProgress = Math.min(1, Math.max(0, progressSum / progressCount));
    }
  }

  let unreadCompletedCount = 0;
  let unreadFailedCount = 0;
  for (const t of tasks) {
    if (t.status === "completed" && unreadCompletedIds.has(t.id)) unreadCompletedCount += 1;
    if (t.status === "failed" && unreadFailedIds.has(t.id)) unreadFailedCount += 1;
  }

  return {
    totalCount: tasks.length,
    activeCount,
    queuedCount,
    completedCount,
    failedCount,
    cancelledCount,
    totalSpeedBps,
    aggregateProgress,
    unreadCompletedCount,
    unreadFailedCount,
  };
}

type StoreListener = () => void;
type CompletionListener = (task: DownloadTask) => void;

const storeListeners = new Set<StoreListener>();
const completionListeners = new Set<CompletionListener>();
const unreadCompletedIds = new Set<string>();
const unreadFailedIds = new Set<string>();
const unreadTimers = new Map<string, ReturnType<typeof setTimeout>>();
const previousStatusById = new Map<string, DownloadStatus>();
const webRunners = new Map<
  string,
  {
    run: () => Promise<void>;
    abortController: AbortController | null;
  }
>();

let tasksState: DownloadTask[] = [];
let popoverOpenState = false;
let initializedState = false;
let initPromise: Promise<void> | null = null;
let activeInitRefCount = 0;
let unlistenTauriFn: (() => void) | null = null;
let hasReceivedEvent = false;
let webSeq = 1;

const EMPTY_SUMMARY = computeDownloadSummary([], unreadCompletedIds, unreadFailedIds);

let currentSnapshot: DownloadManagerSnapshot = {
  tasks: tasksState,
  summary: EMPTY_SUMMARY,
  popoverOpen: popoverOpenState,
  initialized: initializedState,
};

function rebuildSnapshot(): void {
  currentSnapshot = {
    tasks: tasksState,
    summary: computeDownloadSummary(tasksState, unreadCompletedIds, unreadFailedIds),
    popoverOpen: popoverOpenState,
    initialized: initializedState,
  };
  for (const listener of storeListeners) {
    listener();
  }
}

function scheduleUnreadAutoClear(taskId: string): void {
  const existing = unreadTimers.get(taskId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    unreadTimers.delete(taskId);
    if (unreadCompletedIds.delete(taskId)) {
      rebuildSnapshot();
    }
  }, 6000);
  unreadTimers.set(taskId, timer);
}

function clearUnreadAll(): boolean {
  let changed = false;
  if (unreadCompletedIds.size > 0) {
    unreadCompletedIds.clear();
    changed = true;
  }
  if (unreadFailedIds.size > 0) {
    unreadFailedIds.clear();
    changed = true;
  }
  for (const timer of unreadTimers.values()) {
    clearTimeout(timer);
  }
  unreadTimers.clear();
  return changed;
}

function isSameTaskSnapshot(a: DownloadTask, b: DownloadTask): boolean {
  return (
    a.id === b.id &&
    a.key === b.key &&
    a.status === b.status &&
    a.downloadedBytes === b.downloadedBytes &&
    a.totalBytes === b.totalBytes &&
    a.progress === b.progress &&
    a.speedBps === b.speedBps &&
    a.updatedAtMs === b.updatedAtMs &&
    a.error === b.error &&
    a.destPath === b.destPath
  );
}

function applyTasks(rawNextTasks: DownloadTask[]): void {
  const prevById = new Map(tasksState.map((t) => [t.id, t]));
  const nextTasks = rawNextTasks.map((t) => {
    const existing = prevById.get(t.id);
    return existing && isSameTaskSnapshot(existing, t) ? existing : t;
  });
  // Throttled backend events re-send the full task list; when nothing actually changed, keep the
  // current snapshot so every useDownloadManagerState() consumer skips its re-render.
  if (
    initializedState &&
    nextTasks.length === tasksState.length &&
    nextTasks.every((t, idx) => t === tasksState[idx])
  ) {
    return;
  }
  const nextIds = new Set(nextTasks.map((t) => t.id));
  for (const id of Array.from(unreadCompletedIds)) {
    if (!nextIds.has(id)) {
      unreadCompletedIds.delete(id);
      const t = unreadTimers.get(id);
      if (t) {
        clearTimeout(t);
        unreadTimers.delete(id);
      }
    }
  }
  for (const id of Array.from(unreadFailedIds)) {
    if (!nextIds.has(id)) unreadFailedIds.delete(id);
  }
  for (const id of Array.from(previousStatusById.keys())) {
    if (!nextIds.has(id)) previousStatusById.delete(id);
  }

  const newlyCompleted: DownloadTask[] = [];
  for (const task of nextTasks) {
    const prev = previousStatusById.get(task.id);
    if (prev !== "completed" && task.status === "completed") {
      if (
        prev !== undefined ||
        (task.completedAtMs && Date.now() - task.completedAtMs < 5000)
      ) {
        newlyCompleted.push(task);
        if (!popoverOpenState) {
          unreadCompletedIds.add(task.id);
          scheduleUnreadAutoClear(task.id);
        }
      }
    } else if (prev !== "failed" && task.status === "failed") {
      if (!popoverOpenState) {
        unreadFailedIds.add(task.id);
      }
    }
    previousStatusById.set(task.id, task.status);
  }

  tasksState = nextTasks;
  rebuildSnapshot();

  for (const completedTask of newlyCompleted) {
    for (const cb of completionListeners) {
      try {
        cb(completedTask);
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}

function upsertTask(task: DownloadTask): void {
  const idx = tasksState.findIndex((t) => t.id === task.id || t.key === task.key);
  let next: DownloadTask[];
  if (idx >= 0) {
    next = [...tasksState];
    next[idx] = task;
  } else {
    next = [task, ...tasksState];
  }
  applyTasks(next);
}

export function getDownloadManagerSnapshot(): DownloadManagerSnapshot {
  return currentSnapshot;
}

export function subscribeDownloads(listener: StoreListener): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export function onDownloadCompleted(listener: CompletionListener): () => void {
  completionListeners.add(listener);
  return () => {
    completionListeners.delete(listener);
  };
}

export function useDownloadManagerState(): DownloadManagerSnapshot {
  return useSyncExternalStore(
    subscribeDownloads,
    getDownloadManagerSnapshot,
    getDownloadManagerSnapshot,
  );
}

export function useDownloadByKey(key: string | null | undefined): DownloadTask | null {
  return useSyncExternalStore(
    subscribeDownloads,
    () => (key ? (tasksState.find((t) => t.key === key) ?? null) : null),
    () => (key ? (tasksState.find((t) => t.key === key) ?? null) : null),
  );
}

export function openDownloadPopover(): void {
  const cleared = clearUnreadAll();
  if (!popoverOpenState || cleared) {
    popoverOpenState = true;
    rebuildSnapshot();
  }
}

export function closeDownloadPopover(): void {
  if (popoverOpenState) {
    popoverOpenState = false;
    rebuildSnapshot();
  }
}

export function toggleDownloadPopover(): void {
  if (popoverOpenState) {
    closeDownloadPopover();
  } else {
    openDownloadPopover();
  }
}

export async function initDownloadManager(): Promise<() => void> {
  activeInitRefCount += 1;

  if (!initPromise) {
    initPromise = (async () => {
      if (isTauriRuntime()) {
        unlistenTauriFn = await tauriListenDownloads((payload) => {
          hasReceivedEvent = true;
          if (Array.isArray(payload?.tasks)) {
            applyTasks(payload.tasks);
          }
        });
        try {
          const initial = await tauriListDownloads();
          if (!hasReceivedEvent && Array.isArray(initial)) {
            applyTasks(initial);
          } else if (Array.isArray(initial) && initial.length > 0 && tasksState.length === 0) {
            applyTasks(initial);
          }
        } catch {
          // Ignore startup error if bridge not ready yet
        }
      }
      initializedState = true;
      rebuildSnapshot();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }

  try {
    await initPromise;
  } catch (err) {
    activeInitRefCount = Math.max(0, activeInitRefCount - 1);
    throw err;
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeInitRefCount = Math.max(0, activeInitRefCount - 1);
    if (activeInitRefCount === 0) {
      if (unlistenTauriFn) {
        unlistenTauriFn();
        unlistenTauriFn = null;
      }
      initPromise = null;
    }
  };
}

export function syncDownloadTask(task: DownloadTask): DownloadTask {
  upsertTask(task);
  return task;
}

export function waitForDownloadTask(taskId: string): Promise<DownloadTask> {
  const findTask = () => getDownloadManagerSnapshot().tasks.find((t) => t.id === taskId);
  const current = findTask();
  if (current && !isDownloadActive(current.status)) {
    if (current.status === "completed") return Promise.resolve(current);
    if (current.status === "cancelled") return Promise.reject(new Error("DOWNLOAD_CANCELLED"));
    return Promise.reject(new Error(current.error || "Download failed"));
  }

  return new Promise<DownloadTask>((resolve, reject) => {
    const unsub = subscribeDownloads(() => {
      const task = findTask();
      if (!task) {
        unsub();
        reject(new Error("DOWNLOAD_REMOVED"));
        return;
      }
      if (!isDownloadActive(task.status)) {
        unsub();
        if (task.status === "completed") resolve(task);
        else if (task.status === "cancelled") reject(new Error("DOWNLOAD_CANCELLED"));
        else reject(new Error(task.error || "Download failed"));
      }
    });
  });
}

export interface EnqueueAssetDownloadInput {
  source: "official" | "community";
  namespace?: string;
  manifest: Record<string, unknown>;
  downloadUrl?: string;
  fallbackUrls?: string[];
  expectedSha256?: string;
  sizeHint?: number;
}

export async function enqueueAssetDownload(
  input: EnqueueAssetDownloadInput,
): Promise<DownloadTask> {
  if (isTauriRuntime()) {
    const dto = await tauriEnqueueAssetDownload(input);
    upsertTask(dto);
    return dto;
  }

  const assetId = String(input.manifest.id ?? "").trim();
  if (!assetId) {
    throw new Error("manifest 缺少 id");
  }
  const uri =
    input.source === "community" && input.namespace
      ? `asset://community/${input.namespace}/${assetId}`
      : `asset://${input.source}/${assetId}`;
  const existing = tasksState.find((t) => t.key === uri && isDownloadActive(t.status));
  if (existing) return existing;

  const title =
    typeof input.manifest.name === "string" && input.manifest.name.trim()
      ? input.manifest.name.trim()
      : assetId;
  const kindLabel = typeof input.manifest.kind === "string" ? input.manifest.kind : "asset";
  const now = Date.now();
  const id = `web-dl-${now}-${webSeq++}`;
  const sizeBytes =
    input.sizeHint ??
    (typeof input.manifest.sizeBytes === "number" ? input.manifest.sizeBytes : null);

  const initialTask: DownloadTask = {
    id,
    key: uri,
    kind: "asset",
    title,
    subtitle: `${kindLabel} · ${uri}`,
    url: input.downloadUrl ?? "",
    activeUrl: input.downloadUrl ?? "",
    fallbackUrls: input.fallbackUrls ?? [],
    status: "downloading",
    downloadedBytes: 0,
    totalBytes: sizeBytes && sizeBytes > 0 ? sizeBytes : null,
    progress: null,
    speedBps: 0,
    etaSec: null,
    resumable: false,
    attempt: 1,
    maxAttempts: 1,
    destPath: null,
    openPath: null,
    sha256: input.expectedSha256 ?? null,
    error: null,
    meta: null,
    createdAtMs: now,
    updatedAtMs: now,
    completedAtMs: null,
  };

  const run = async () => {
    const entry = webRunners.get(id);
    const controller = new AbortController();
    if (entry) entry.abortController = controller;

    try {
      const resp = await fetch("/__bridge/assets/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          source: input.source,
          namespace: input.namespace ?? null,
          manifest: input.manifest,
          downloadUrl: input.downloadUrl ?? null,
          expectedSha256: input.expectedSha256 ?? null,
        }),
      });
      if (!resp.ok) {
        throw new Error(await resp.text());
      }
      const installed = (await resp.json()) as Record<string, unknown>;
      const doneNow = Date.now();
      const latest = tasksState.find((t) => t.id === id) ?? initialTask;
      upsertTask({
        ...latest,
        status: "completed",
        downloadedBytes: latest.totalBytes ?? latest.downloadedBytes,
        progress: 1,
        speedBps: 0,
        etaSec: null,
        destPath: typeof installed.localPath === "string" ? installed.localPath : null,
        meta: {
          assetUri: uri,
          installedAsset: installed,
        },
        updatedAtMs: doneNow,
        completedAtMs: doneNow,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        const latest = tasksState.find((t) => t.id === id);
        if (latest) {
          upsertTask({
            ...latest,
            status: "cancelled",
            speedBps: 0,
            etaSec: null,
            updatedAtMs: Date.now(),
          });
        }
        return;
      }
      const latest = tasksState.find((t) => t.id === id) ?? initialTask;
      upsertTask({
        ...latest,
        status: "failed",
        speedBps: 0,
        etaSec: null,
        error: err instanceof Error ? err.message : String(err),
        updatedAtMs: Date.now(),
      });
    }
  };

  webRunners.set(id, { run, abortController: null });
  upsertTask(initialTask);
  void run();
  return initialTask;
}

export async function enqueueAppUpdateDownload(input: {
  version: string;
  title?: string;
  url: string;
  fallbackUrls?: string[];
  expectedSha256?: string;
  fileSize?: number;
  fileName?: string;
}): Promise<DownloadTask | null> {
  if (!isTauriRuntime()) {
    await openExternalUrl(input.url);
    return null;
  }
  const dto = await tauriEnqueueAppUpdateDownload(input);
  upsertTask(dto);
  return dto;
}

export async function enqueueFfmpegDownload(title?: string): Promise<DownloadTask> {
  if (!isTauriRuntime()) {
    throw new Error("内置下载 FFmpeg 仅支持 Tauri 桌面客户端");
  }
  const dto = await tauriEnqueueFfmpegDownload(title ? { title } : undefined);
  upsertTask(dto);
  return dto;
}

export async function enqueueFileDownload(input: {
  key: string;
  kind?: DownloadKind;
  title: string;
  subtitle?: string;
  url: string;
  fallbackUrls?: string[];
  destDir?: string;
  fileName?: string;
  expectedSha256?: string;
  sizeHint?: number;
  extractZip?: boolean;
}): Promise<DownloadTask> {
  if (!isTauriRuntime()) {
    throw new Error("内置文件下载仅支持 Tauri 桌面客户端");
  }
  const dto = await tauriEnqueueFileDownload(input);
  upsertTask(dto);
  return dto;
}

export async function enqueuePluginDownload(input: {
  pluginId: string;
  version: string;
  title?: string;
  archiveFormat?: string;
  url: string;
  fallbackUrls?: string[];
  expectedSha256: string;
  sizeHint?: number;
  manifest: Record<string, unknown>;
  source?: string;
  trustLevel?: string;
}): Promise<DownloadTask> {
  if (!isTauriRuntime()) {
    throw new Error("安装原生二进制插件仅支持 Tauri 桌面客户端");
  }
  const dto = await tauriEnqueuePluginDownload(input);
  upsertTask(dto);
  return dto;
}

export async function cancelDownload(id: string): Promise<void> {
  if (isTauriRuntime()) {
    const updated = await tauriCancelDownload(id);
    if (updated) upsertTask(updated);
    return;
  }
  const runner = webRunners.get(id);
  if (runner?.abortController) {
    runner.abortController.abort();
  }
  const target = tasksState.find((t) => t.id === id);
  if (target && isDownloadActive(target.status)) {
    upsertTask({
      ...target,
      status: "cancelled",
      speedBps: 0,
      etaSec: null,
      updatedAtMs: Date.now(),
    });
  }
}

export async function retryDownload(id: string): Promise<void> {
  if (isTauriRuntime()) {
    const updated = await tauriRetryDownload(id);
    if (updated) upsertTask(updated);
    return;
  }
  const target = tasksState.find((t) => t.id === id);
  const runner = webRunners.get(id);
  if (!target || !runner || isDownloadActive(target.status)) return;
  upsertTask({
    ...target,
    status: "downloading",
    error: null,
    attempt: target.attempt + 1,
    updatedAtMs: Date.now(),
  });
  void runner.run();
}

export async function removeDownload(id: string): Promise<void> {
  if (isTauriRuntime()) {
    await tauriRemoveDownload(id);
  } else {
    const runner = webRunners.get(id);
    runner?.abortController?.abort();
    webRunners.delete(id);
  }
  applyTasks(tasksState.filter((t) => t.id !== id));
}

export async function clearFinishedDownloads(includeFailed = false): Promise<void> {
  if (isTauriRuntime()) {
    const remaining = await tauriClearFinishedDownloads(includeFailed);
    applyTasks(remaining);
    return;
  }
  const next = tasksState.filter((t) => {
    if (t.status === "completed") return false;
    if (includeFailed && (t.status === "failed" || t.status === "cancelled")) return false;
    return true;
  });
  for (const t of tasksState) {
    if (!next.some((n) => n.id === t.id)) {
      webRunners.delete(t.id);
    }
  }
  applyTasks(next);
}

/** Test-only helper for injecting tasks directly or resetting singleton state. */
export function __setDownloadTasksForTests(tasks: DownloadTask[]): void {
  applyTasks(tasks);
}

export function __resetDownloadManagerForTests(): void {
  clearUnreadAll();
  previousStatusById.clear();
  webRunners.clear();
  storeListeners.clear();
  completionListeners.clear();
  tasksState = [];
  popoverOpenState = false;
  initializedState = false;
  activeInitRefCount = 0;
  initPromise = null;
  hasReceivedEvent = false;
  if (unlistenTauriFn) {
    unlistenTauriFn();
    unlistenTauriFn = null;
  }
  currentSnapshot = {
    tasks: tasksState,
    summary: computeDownloadSummary([], unreadCompletedIds, unreadFailedIds),
    popoverOpen: popoverOpenState,
    initialized: initializedState,
  };
}
