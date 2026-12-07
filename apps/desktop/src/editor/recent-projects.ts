import { computeProjectTimeline, type MappieProject } from "@mappie/schema";
import type { SampleKey } from "./types";

const RECENT_STORAGE_KEY = "pie-aicut:recent-bookmarks:v2";
const LEGACY_STORAGE_KEY = "pie-aicut:recent-projects:v1";
const MAX_RECENT = 12;

export type ProjectPointerKind = "file" | "sample" | "session";

/**
 * Pointer-only recent project bookmark.
 * Pie AICut never copies project media or duplicates full project JSON blobs into persistent storage —
 * external project workspaces remain owned by the user / AI Agent on disk.
 */
export interface RecentProjectEntry {
  id: string;
  title: string;
  sceneCount: number;
  durationSec: number;
  mapEnabled: boolean;
  updatedAt: string;
  pointerKind: ProjectPointerKind;
  /** External workspace path on disk (e.g. D:/videos/ep01/project.mappie.json). */
  filePath?: string;
  /** Built-in template sample key, if opened from a template. */
  sourceSample?: SampleKey;
  /** Keep this project pinned at the top of the Recent Projects list. */
  pinned?: boolean;
}

// Ephemeral RAM-only map for browser drag-and-drop sessions that lack a real OS disk path.
const sessionProjects = new Map<string, MappieProject>();

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function clearLegacyProjectBlobs(): void {
  const store = getStorage();
  if (!store) return;
  try {
    if (store.getItem(LEGACY_STORAGE_KEY) !== null) {
      store.removeItem(LEGACY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

function sortRecentEntries(list: RecentProjectEntry[]): RecentProjectEntry[] {
  return [...list].sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

function persistRecentEntries(entries: RecentProjectEntry[]): RecentProjectEntry[] {
  const sorted = sortRecentEntries(entries).slice(0, MAX_RECENT);
  const store = getStorage();
  if (store) {
    try {
      store.setItem(RECENT_STORAGE_KEY, JSON.stringify(sorted));
    } catch {
      // Ignore storage errors
    }
  }
  return sorted;
}

export function loadRecentProjects(): RecentProjectEntry[] {
  clearLegacyProjectBlobs();
  const store = getStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortRecentEntries(
      parsed.filter(
        (item): item is RecentProjectEntry =>
          Boolean(
            item &&
              typeof item.id === "string" &&
              typeof item.title === "string" &&
              (item.pointerKind === "file" ||
                item.pointerKind === "sample" ||
                item.pointerKind === "session"),
          ),
      ),
    );
  } catch {
    return [];
  }
}

export function upsertRecentProject(
  project: MappieProject,
  pointer?: { filePath?: string; sourceSample?: SampleKey },
): RecentProjectEntry[] {
  const tl = computeProjectTimeline(project);
  const pointerKind: ProjectPointerKind = pointer?.filePath
    ? "file"
    : pointer?.sourceSample
      ? "sample"
      : "session";

  if (pointerKind === "session") {
    sessionProjects.set(project.meta.id, project);
  }

  const allExisting = loadRecentProjects();
  const prev = allExisting.find((item) => item.id === project.meta.id);
  const entry: RecentProjectEntry = {
    id: project.meta.id,
    title: project.meta.title,
    sceneCount: project.scenes.length,
    durationSec: Number(tl.totalDurationSec.toFixed(1)),
    mapEnabled: project.map.enabled !== false,
    updatedAt: new Date().toISOString(),
    pointerKind,
    filePath: pointer?.filePath ?? prev?.filePath,
    sourceSample: pointer?.sourceSample ?? prev?.sourceSample,
    pinned: prev?.pinned,
  };

  const rest = allExisting.filter((item) => item.id !== entry.id);
  return persistRecentEntries([entry, ...rest]);
}

export function togglePinRecentProject(projectId: string): RecentProjectEntry[] {
  const next = loadRecentProjects().map((item) =>
    item.id === projectId ? { ...item, pinned: !item.pinned } : item,
  );
  return persistRecentEntries(next);
}

export function removeRecentProject(projectId: string): RecentProjectEntry[] {
  sessionProjects.delete(projectId);
  const next = loadRecentProjects().filter((item) => item.id !== projectId);
  return persistRecentEntries(next);
}

export function getSessionProject(projectId: string): MappieProject | null {
  return sessionProjects.get(projectId) ?? null;
}
