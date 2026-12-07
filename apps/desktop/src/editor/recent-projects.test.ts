import { beforeEach, describe, expect, it } from "vitest";
import { createBlankStudioProject } from "@mappie/schema";
import {
  getSessionProject,
  loadRecentProjects,
  removeRecentProject,
  togglePinRecentProject,
  upsertRecentProject,
} from "./recent-projects";

function installMemoryLocalStorage() {
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      clear: () => map.clear(),
    },
  });
  return map;
}

describe("pointer-only recent projects bookmarks", () => {
  let backing: Map<string, string>;

  beforeEach(() => {
    backing = installMemoryLocalStorage();
  });

  it("stores only pointer metadata and clears legacy v1 projectJson blobs", () => {
    backing.set("pie-aicut:recent-projects:v1", JSON.stringify([{ id: "old", projectJson: "{\"huge\":true}" }]));
    const proj = createBlankStudioProject();

    const list = upsertRecentProject(proj, { filePath: "D:/agent-videos/ep01/project.mappie.json" });
    expect(list).toHaveLength(1);
    expect(list[0]!.pointerKind).toBe("file");
    expect(list[0]!.filePath).toBe("D:/agent-videos/ep01/project.mappie.json");
    expect(backing.has("pie-aicut:recent-projects:v1")).toBe(false);

    const rawStored = backing.get("pie-aicut:recent-bookmarks:v2") ?? "";
    expect(rawStored).not.toContain("projectJson");
    expect(rawStored.length).toBeLessThan(400);
  });

  it("keeps browser drag-drop sessions in RAM only and removes cleanly", () => {
    const proj = createBlankStudioProject();
    upsertRecentProject(proj);
    const loaded = loadRecentProjects();
    expect(loaded[0]!.pointerKind).toBe("session");
    expect(getSessionProject(proj.meta.id)?.meta.id).toBe(proj.meta.id);

    removeRecentProject(proj.meta.id);
    expect(getSessionProject(proj.meta.id)).toBeNull();
    expect(loadRecentProjects()).toHaveLength(0);
  });

  it("pins and unpins recent projects while keeping pinned items at the top", () => {
    const p1 = createBlankStudioProject();
    p1.meta.id = "proj-1";
    p1.meta.title = "Project 1";
    const p2 = createBlankStudioProject();
    p2.meta.id = "proj-2";
    p2.meta.title = "Project 2";

    upsertRecentProject(p1, { filePath: "D:/v/p1.mappie.json" });
    upsertRecentProject(p2, { filePath: "D:/v/p2.mappie.json" });
    const pinned = togglePinRecentProject("proj-1");
    expect(pinned[0]!.id).toBe("proj-1");
    expect(pinned[0]!.pinned).toBe(true);

    // Re-opening p2 keeps p1 pinned at index 0
    const afterReopen = upsertRecentProject(p2, { filePath: "D:/v/p2.mappie.json" });
    expect(afterReopen[0]!.id).toBe("proj-1");

    const unpinned = togglePinRecentProject("proj-1");
    expect(unpinned.find((x) => x.id === "proj-1")?.pinned).toBe(false);
  });
});
