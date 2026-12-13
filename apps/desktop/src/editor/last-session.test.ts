import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginRestoreLastSession,
  endRestoreLastSession,
  markExporting,
  saveLastSession,
  takeInterruptedExport,
} from "./last-session";

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

const session = { projectId: "p1", filePath: "E:/videos/p1.mappie.json", aspect: "9:16" as const };

describe("last session", () => {
  it("restores on every launch while restoring succeeds", () => {
    saveLastSession(session);
    for (let launch = 0; launch < 2; launch++) {
      expect(beginRestoreLastSession()).toEqual(session);
      endRestoreLastSession();
    }
  });

  it("skips a project whose restore never finished, then starts clean", () => {
    saveLastSession(session);
    expect(beginRestoreLastSession()).toEqual(session); // app dies here
    expect(beginRestoreLastSession()).toBeNull();
    expect(beginRestoreLastSession()).toBeNull();
    saveLastSession(session);
    expect(beginRestoreLastSession()).toEqual(session);
  });

  it("stays on the project list when the user left from there", () => {
    saveLastSession(session);
    saveLastSession(null);
    expect(beginRestoreLastSession()).toBeNull();
  });

  it("reports an interrupted export once", () => {
    markExporting("E:/out/a.mp4");
    expect(takeInterruptedExport()).toBe("E:/out/a.mp4");
    expect(takeInterruptedExport()).toBeNull();
    markExporting("E:/out/b.mp4");
    markExporting(null);
    expect(takeInterruptedExport()).toBeNull();
  });
});
