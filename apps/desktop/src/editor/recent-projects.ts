import { computeProjectTimeline, MappieProjectSchema, type MappieProject } from "@mappie/schema";

const RECENT_STORAGE_KEY = "pie-aicut:recent-projects:v1";
const MAX_RECENT = 12;

export interface RecentProjectEntry {
  id: string;
  title: string;
  sceneCount: number;
  durationSec: number;
  mapEnabled: boolean;
  updatedAt: string;
  sourceSample?: "xinhai";
  projectJson: string;
}

export function loadRecentProjects(): RecentProjectEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentProjectEntry =>
        Boolean(
          item &&
            typeof item.id === "string" &&
            typeof item.title === "string" &&
            typeof item.projectJson === "string",
        ),
    );
  } catch {
    return [];
  }
}

export function upsertRecentProject(
  project: MappieProject,
  sourceSample?: "xinhai",
): RecentProjectEntry[] {
  const tl = computeProjectTimeline(project);
  const entry: RecentProjectEntry = {
    id: project.meta.id,
    title: project.meta.title,
    sceneCount: project.scenes.length,
    durationSec: Number(tl.totalDurationSec.toFixed(1)),
    mapEnabled: project.map.enabled !== false,
    updatedAt: new Date().toISOString(),
    sourceSample,
    projectJson: JSON.stringify(project),
  };

  const existing = loadRecentProjects().filter((item) => item.id !== entry.id);
  const next = [entry, ...existing].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // If localStorage quota is tight (e.g., large imported project), keep fewer entries
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify([entry]));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function removeRecentProject(projectId: string): RecentProjectEntry[] {
  const next = loadRecentProjects().filter((item) => item.id !== projectId);
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function parseRecentProject(entry: RecentProjectEntry): MappieProject {
  return MappieProjectSchema.parse(JSON.parse(entry.projectJson));
}
