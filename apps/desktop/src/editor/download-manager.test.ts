import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetDownloadManagerForTests,
  __setDownloadTasksForTests,
  cancelDownload,
  clearFinishedDownloads,
  closeDownloadPopover,
  computeDownloadSummary,
  enqueueAssetDownload,
  formatBytes,
  formatEta,
  formatSpeed,
  getDownloadManagerSnapshot,
  onDownloadCompleted,
  openDownloadPopover,
  retryDownload,
  subscribeDownloads,
  toggleDownloadPopover,
  waitForDownloadTask,
  type DownloadTask,
} from "./download-manager";

function makeTask(partial: Partial<DownloadTask> & { id: string; key: string }): DownloadTask {
  return {
    kind: "asset",
    title: "Test Task",
    subtitle: null,
    url: "https://example.com/file.bin",
    activeUrl: "https://example.com/file.bin",
    fallbackUrls: [],
    status: "downloading",
    downloadedBytes: 0,
    totalBytes: 1000,
    progress: 0,
    speedBps: 0,
    etaSec: null,
    resumable: true,
    attempt: 1,
    maxAttempts: 1,
    destPath: null,
    openPath: null,
    sha256: null,
    error: null,
    meta: null,
    createdAtMs: 1000,
    updatedAtMs: 1000,
    completedAtMs: null,
    ...partial,
  };
}

describe("download-manager", () => {
  beforeEach(() => {
    __resetDownloadManagerForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    __resetDownloadManagerForTests();
  });

  it("formats bytes, speed, and bilingual ETA cleanly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5.5 * 1024 * 1024)).toBe("5.5 MB");
    expect(formatBytes(2.25 * 1024 * 1024 * 1024)).toBe("2.25 GB");

    expect(formatSpeed(0)).toBe("0 B/s");
    expect(formatSpeed(2 * 1024 * 1024)).toBe("2.0 MB/s");

    expect(formatEta(null, "zh")).toBeNull();
    expect(formatEta(0, "zh")).toBeNull();
    expect(formatEta(42, "zh")).toBe("42秒");
    expect(formatEta(42, "en")).toBe("42s");
    expect(formatEta(125, "zh")).toBe("2分5秒");
    expect(formatEta(125, "en")).toBe("2m 5s");
    expect(formatEta(3665, "en")).toBe("1h 1m");
  });

  it("computes aggregate progress, speeds, and counts accurately", () => {
    const tasks = [
      makeTask({
        id: "t1",
        key: "k1",
        status: "downloading",
        downloadedBytes: 500,
        totalBytes: 1000,
        progress: 0.5,
        speedBps: 200,
      }),
      makeTask({
        id: "t2",
        key: "k2",
        status: "queued",
        downloadedBytes: 0,
        totalBytes: 3000,
        progress: 0,
        speedBps: 0,
      }),
      makeTask({
        id: "t3",
        key: "k3",
        status: "completed",
        downloadedBytes: 2000,
        totalBytes: 2000,
        progress: 1,
        completedAtMs: 2000,
      }),
      makeTask({
        id: "t4",
        key: "k4",
        status: "failed",
        error: "HTTP 500",
      }),
    ];

    const summary = computeDownloadSummary(tasks, new Set(["t3"]), new Set(["t4"]));
    expect(summary.totalCount).toBe(4);
    expect(summary.activeCount).toBe(2);
    expect(summary.queuedCount).toBe(1);
    expect(summary.completedCount).toBe(1);
    expect(summary.failedCount).toBe(1);
    expect(summary.totalSpeedBps).toBe(200);
    expect(summary.aggregateProgress).toBeCloseTo(500 / 4000, 4);
    expect(summary.unreadCompletedCount).toBe(1);
    expect(summary.unreadFailedCount).toBe(1);

    // Indeterminate when active task has unknown totalBytes & null progress
    const indeterminate = computeDownloadSummary(
      [makeTask({ id: "t5", key: "k5", totalBytes: null, progress: null })],
      new Set(),
      new Set(),
    );
    expect(indeterminate.aggregateProgress).toBeNull();
  });

  it("maintains snapshot referential stability, unread state, and one-shot completion callbacks", () => {
    const snapBefore = getDownloadManagerSnapshot();
    expect(getDownloadManagerSnapshot()).toBe(snapBefore);

    const completedEvents: string[] = [];
    const unsubComplete = onDownloadCompleted((task) => completedEvents.push(task.id));
    const storeCalls: number[] = [];
    const unsubStore = subscribeDownloads(() => storeCalls.push(getDownloadManagerSnapshot().tasks.length));

    const activeTask = makeTask({ id: "a1", key: "asset://official/font-a", status: "downloading" });
    __setDownloadTasksForTests([activeTask]);
    expect(completedEvents).toEqual([]);
    expect(storeCalls).toEqual([1]);

    // Transition to completed fires completion callback once
    __setDownloadTasksForTests([
      { ...activeTask, status: "completed", progress: 1, completedAtMs: Date.now() },
    ]);
    expect(completedEvents).toEqual(["a1"]);
    expect(getDownloadManagerSnapshot().summary.unreadCompletedCount).toBe(1);

    // Duplicate update while already completed does NOT re-fire completion callback
    __setDownloadTasksForTests([
      { ...activeTask, status: "completed", progress: 1, completedAtMs: Date.now(), updatedAtMs: 9999 },
    ]);
    expect(completedEvents).toEqual(["a1"]);

    // Opening popover clears unread counts
    openDownloadPopover();
    expect(getDownloadManagerSnapshot().popoverOpen).toBe(true);
    expect(getDownloadManagerSnapshot().summary.unreadCompletedCount).toBe(0);

    toggleDownloadPopover();
    expect(getDownloadManagerSnapshot().popoverOpen).toBe(false);
    closeDownloadPopover();
    expect(getDownloadManagerSnapshot().popoverOpen).toBe(false);

    unsubComplete();
    unsubStore();
  });

  it("tracks web asset install, cancellation, retry, and clearing finished items", async () => {
    let callCount = 0;
    const fetchMock = vi.fn().mockImplementation((_url: string, init?: { signal?: AbortSignal }) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          source: "official",
          uri: "asset://official/demo-font",
          localPath: "~/.pie-aicut/assets/official/demo-font",
          manifest: {
            id: "demo-font",
            kind: "font",
            name: "Demo Font",
            version: "1.0.0",
          },
        }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const task = await enqueueAssetDownload({
      source: "official",
      manifest: {
        id: "demo-font",
        kind: "font",
        name: "Demo Font",
        version: "1.0.0",
      },
      downloadUrl: "https://example.com/demo.woff2",
      sizeHint: 2048,
    });
    expect(task.status).toBe("downloading");

    const waitPromise = waitForDownloadTask(task.id);
    await cancelDownload(task.id);
    await expect(waitPromise).rejects.toThrow("DOWNLOAD_CANCELLED");
    expect(getDownloadManagerSnapshot().tasks[0]?.status).toBe("cancelled");

    await retryDownload(task.id);
    const done = await waitForDownloadTask(task.id);
    expect(done.status).toBe("completed");
    expect(done.destPath).toBe("~/.pie-aicut/assets/official/demo-font");

    await clearFinishedDownloads(false);
    expect(getDownloadManagerSnapshot().tasks).toHaveLength(0);
  });
});
