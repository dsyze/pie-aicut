import { useSyncExternalStore } from "react";
import {
  isTauriRuntime,
  tauriCancelTask,
  tauriClearFinishedTasks,
  tauriListenTasks,
  tauriListTasks,
  tauriRemoveTask,
  tauriRetryTask,
  tauriSetTasksConfig,
  type BackgroundTaskDto,
  type BackgroundTaskKind,
  type BackgroundTaskStatus,
  type TasksConfigDto,
  type TasksEventPayloadDto,
  type TasksQueueSummaryDto,
} from "../tauri-bridge";

export type {
  BackgroundTaskDto,
  BackgroundTaskKind,
  BackgroundTaskStatus,
  TasksConfigDto,
  TasksQueueSummaryDto,
};

export interface TaskCenterSnapshot {
  tasks: BackgroundTaskDto[];
  summary: TasksQueueSummaryDto;
  aggregateProgress: number | null;
  unreadDoneCount: number;
  unreadFailedCount: number;
  popoverOpen: boolean;
  initialized: boolean;
}

export function isTaskActive(status: BackgroundTaskStatus): boolean {
  return status === "queued" || status === "running" || status === "muxing";
}

export function computeTaskAggregateProgress(
  tasks: readonly BackgroundTaskDto[],
): number | null {
  const active = tasks.filter((t) => isTaskActive(t.status));
  if (active.length === 0) return null;
  const running = active.filter((t) => t.status === "running" || t.status === "muxing");
  if (running.length === 0) return 0;
  const sum = running.reduce((acc, t) => acc + Math.max(0, Math.min(100, t.percent || 0)), 0);
  return Math.max(0, Math.min(1, sum / (active.length * 100)));
}

const DEFAULT_SUMMARY: TasksQueueSummaryDto = {
  activeExportCount: 0,
  queuedExportCount: 0,
  activeAiCount: 0,
  queuedAiCount: 0,
  totalActiveCount: 0,
  completedCount: 0,
  failedCount: 0,
  config: { maxConcurrentExports: 1, maxConcurrentAi: 2 },
};

class TaskCenterStore {
  private tasks: BackgroundTaskDto[] = [];
  private summary: TasksQueueSummaryDto = DEFAULT_SUMMARY;
  private popoverOpen = false;
  private initialized = false;
  private initStarted = false;
  private unlisten: (() => void) | null = null;
  private prevStatusById = new Map<string, BackgroundTaskStatus>();
  private unreadDoneIds = new Set<string>();
  private unreadFailedIds = new Set<string>();
  private listeners = new Set<() => void>();
  private snapshot: TaskCenterSnapshot = this.buildSnapshot();

  private buildSnapshot(): TaskCenterSnapshot {
    let unreadDoneCount = 0;
    let unreadFailedCount = 0;
    for (const t of this.tasks) {
      if (t.status === "done" && this.unreadDoneIds.has(t.jobId)) unreadDoneCount += 1;
      if (t.status === "failed" && this.unreadFailedIds.has(t.jobId)) unreadFailedCount += 1;
    }
    return {
      tasks: this.tasks,
      summary: this.summary,
      aggregateProgress: computeTaskAggregateProgress(this.tasks),
      unreadDoneCount,
      unreadFailedCount,
      popoverOpen: this.popoverOpen,
      initialized: this.initialized,
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore listener failure
      }
    }
  }

  private applyPayload(payload: TasksEventPayloadDto): void {
    const incoming = Array.isArray(payload.tasks) ? payload.tasks : [];
    for (const t of incoming) {
      const prev = this.prevStatusById.get(t.jobId);
      if (prev && prev !== t.status) {
        if (t.status === "done" && !this.popoverOpen) {
          this.unreadDoneIds.add(t.jobId);
        } else if (t.status === "failed" && !this.popoverOpen) {
          this.unreadFailedIds.add(t.jobId);
        }
      }
      this.prevStatusById.set(t.jobId, t.status);
    }
    const existingIds = new Set(incoming.map((t) => t.jobId));
    for (const id of Array.from(this.unreadDoneIds)) {
      if (!existingIds.has(id)) this.unreadDoneIds.delete(id);
    }
    for (const id of Array.from(this.unreadFailedIds)) {
      if (!existingIds.has(id)) this.unreadFailedIds.delete(id);
    }
    this.tasks = incoming;
    this.summary = payload.summary ?? DEFAULT_SUMMARY;
    this.initialized = true;
    this.emit();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): TaskCenterSnapshot => this.snapshot;

  async init(): Promise<void> {
    if (this.initStarted) return;
    this.initStarted = true;
    if (!isTauriRuntime()) {
      this.initialized = true;
      this.emit();
      return;
    }
    try {
      this.unlisten = await tauriListenTasks((payload) => {
        this.applyPayload(payload);
      });
      const initial = await tauriListTasks();
      this.applyPayload(initial);
    } catch {
      this.initialized = true;
      this.emit();
    }
  }

  async refresh(): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      const payload = await tauriListTasks();
      this.applyPayload(payload);
    } catch {
      // ignore
    }
  }

  setPopoverOpen(open: boolean): void {
    if (this.popoverOpen === open) return;
    this.popoverOpen = open;
    if (open) {
      this.unreadDoneIds.clear();
      this.unreadFailedIds.clear();
    }
    this.emit();
  }

  togglePopover(): void {
    this.setPopoverOpen(!this.popoverOpen);
  }

  dispose(): void {
    if (this.unlisten) {
      this.unlisten();
      this.unlisten = null;
    }
    this.initStarted = false;
  }
}

const store = new TaskCenterStore();

export function initTaskManager(): Promise<void> {
  return store.init();
}

export function refreshTaskManager(): Promise<void> {
  return store.refresh();
}

export function useTaskManagerState(): TaskCenterSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function openTaskCenterPopover(): void {
  store.setPopoverOpen(true);
}

export function closeTaskCenterPopover(): void {
  store.setPopoverOpen(false);
}

export function toggleTaskCenterPopover(): void {
  store.togglePopover();
}

export async function cancelBackgroundTask(jobId: string): Promise<void> {
  await tauriCancelTask(jobId);
  await store.refresh();
}

export async function retryBackgroundTask(jobId: string): Promise<void> {
  await tauriRetryTask(jobId);
  await store.refresh();
}

export async function removeBackgroundTask(jobId: string): Promise<void> {
  await tauriRemoveTask(jobId);
  await store.refresh();
}

export async function clearFinishedBackgroundTasks(): Promise<void> {
  await tauriClearFinishedTasks();
  await store.refresh();
}

export async function updateTasksConfig(opts: {
  maxConcurrentExports?: number;
  maxConcurrentAi?: number;
}): Promise<TasksConfigDto> {
  const cfg = await tauriSetTasksConfig(opts);
  await store.refresh();
  return cfg;
}
