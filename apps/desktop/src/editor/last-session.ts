import type { SampleKey } from "./types";

const LAST_SESSION_KEY = "pie-aicut:last-session:v1";
const RESTORING_KEY = "pie-aicut:last-session-restoring:v1";
const EXPORTING_KEY = "pie-aicut:exporting:v1";

/** What was open in the studio, so a restart (crash, sleep, update) returns to it. */
export interface LastSession {
  projectId: string;
  /** Bound project file; without one the autosaved copy is used. */
  filePath?: string;
  sourceSample?: SampleKey;
  aspect: "16:9" | "9:16";
}

export function saveLastSession(session: LastSession | null): void {
  try {
    if (session) localStorage.setItem(LAST_SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(LAST_SESSION_KEY);
  } catch {
    // Storage unavailable: the app simply starts on the project list
  }
}

/**
 * Session to reopen on launch. If the previous restore never finished, that project probably
 * crashes the app, so it is skipped once instead of crashing on every start.
 */
export function beginRestoreLastSession(): LastSession | null {
  try {
    const raw = localStorage.getItem(LAST_SESSION_KEY);
    if (!raw) return null;
    if (localStorage.getItem(RESTORING_KEY)) {
      localStorage.removeItem(RESTORING_KEY);
      localStorage.removeItem(LAST_SESSION_KEY);
      return null;
    }
    const parsed = JSON.parse(raw) as LastSession;
    if (typeof parsed?.projectId !== "string") return null;
    localStorage.setItem(RESTORING_KEY, "1");
    return parsed;
  } catch {
    return null;
  }
}

export function endRestoreLastSession(): void {
  try {
    localStorage.removeItem(RESTORING_KEY);
  } catch {
    // ignore
  }
}

export function markExporting(outputPath: string | null): void {
  try {
    if (outputPath) localStorage.setItem(EXPORTING_KEY, outputPath);
    else localStorage.removeItem(EXPORTING_KEY);
  } catch {
    // ignore
  }
}

/** Output path of an export that was still running when the app last closed. */
export function takeInterruptedExport(): string | null {
  try {
    const outputPath = localStorage.getItem(EXPORTING_KEY);
    localStorage.removeItem(EXPORTING_KEY);
    return outputPath;
  } catch {
    return null;
  }
}
