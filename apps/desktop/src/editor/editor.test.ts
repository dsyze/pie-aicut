import { describe, expect, it } from "vitest";
import { createChinaStarterProject, MappieProjectSchema } from "@mappie/schema";
import { canRedo, canUndo, commitHistory, createHistory, redoHistory, undoHistory } from "./history.js";
import {
  addFaction,
  addPlaceToScene,
  addRouteWithEvent,
  addSceneAfter,
  applyPlaceLabelOffsets,
  clearPortraitCameraOverride,
  createBlankChinaProject,
  deleteCameraKeyframe,
  deletePlace,
  deleteRoute,
  deleteScene,
  moveRouteWaypoint,
  paintTerritoryAtTime,
  upsertCameraKeyframe,
} from "./project-ops.js";

describe("M3 editor history & project ops", () => {
  it("supports commit, undo, redo, branch clearing, and maxDepth", () => {
    let h = createHistory(1, 3);
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);

    h = commitHistory(h, 2);
    h = commitHistory(h, 3);
    h = commitHistory(h, 4);
    h = commitHistory(h, 5); // past trimmed to [2, 3, 4]
    expect(h.past).toEqual([2, 3, 4]);
    expect(canUndo(h)).toBe(true);

    h = undoHistory(h);
    expect(h.present).toBe(4);
    expect(canRedo(h)).toBe(true);

    h = redoHistory(h);
    expect(h.present).toBe(5);

    h = undoHistory(h);
    h = commitHistory(h, 99);
    expect(h.future).toEqual([]);
    expect(h.present).toBe(99);
  });

  it("creates valid blank project and performs immutable place/route/paint/keyframe edits", () => {
    const p0 = createBlankChinaProject();
    expect(() => MappieProjectSchema.parse(p0)).not.toThrow();

    const p1 = addPlaceToScene(p0, "S01", {
      id: "nanjing",
      name: "南京",
      lon: 118.8,
      lat: 32.05,
      tier: "major",
    });
    expect(p0.places).toHaveLength(2);
    expect(p1.places).toHaveLength(3);
    expect(p1.scenes[0]!.visiblePlaces).toContain("nanjing");

    const p2 = addRouteWithEvent(
      p1,
      "S01",
      {
        id: "r_test",
        kind: "attack",
        faction: "gm",
        waypoints: [
          [114.3, 30.55],
          [118.8, 32.05],
        ],
        widthPx: 5,
      },
      { keyword: "落点城市" },
      { sec: 8.5 },
    );
    expect(p2.routes).toHaveLength(1);
    expect(p2.scenes[0]!.routeEvents[0]!.from).toEqual({ keyword: "落点城市" });

    const p3 = moveRouteWaypoint(p2, "r_test", 1, 121.47, 31.23);
    expect(p3.routes[0]!.waypoints[1]).toEqual([121.47, 31.23]);
    expect(p2.routes[0]!.waypoints[1]).toEqual([118.8, 32.05]);

    const p4 = paintTerritoryAtTime(p3, "S01", "hb", "gm", { sec: 2.5 });
    expect(p4.scenes[0]!.territoryChanges).toHaveLength(1);
    // Painting same region within 0.4s updates in place
    const p4b = paintTerritoryAtTime(p4, "S01", "hb", "qj", { sec: 2.7 });
    expect(p4b.scenes[0]!.territoryChanges).toHaveLength(1);
    expect(p4b.scenes[0]!.territoryChanges[0]!.toFaction).toBe("qj");

    // 9:16 keyframe isolation from 16:9 track
    const p5 = upsertCameraKeyframe(
      p4b,
      "S01",
      { center: [114.31, 30.55], widthKm: 700, pitchDeg: 0 },
      { sec: 4.0 },
      "9:16",
    );
    expect(p5.scenes[0]!.camera).toHaveLength(2); // 16:9 untouched
    expect(p5.scenes[0]!.camera916).toHaveLength(3); // cloned & inserted

    const p5cleared = clearPortraitCameraOverride(p5, "S01");
    expect(p5cleared.scenes[0]!.camera916).toBeUndefined();

    const p6 = applyPlaceLabelOffsets(p5cleared, { wuchang: "top" });
    expect(p6.places.find((pl) => pl.id === "wuchang")?.labelOffset).toBe("top");

    const p7 = deleteRoute(deletePlace(p6, "nanjing"), "r_test");
    expect(p7.routes).toHaveLength(0);
    expect(p7.places.find((pl) => pl.id === "nanjing")).toBeUndefined();
  });

  it("manages scenes, factions, and protects minimum keyframe/scene counts", () => {
    let p = createChinaStarterProject();
    p = addFaction(p, "custom", { name: "新势力", fill: "#52c41a", stroke: "#b7eb8f", legend: true });
    expect(p.factions["custom"]?.name).toBe("新势力");

    const added = addSceneAfter(p, "S01");
    p = added.project;
    expect(p.scenes).toHaveLength(3);
    expect(p.scenes[1]!.id).toBe(added.newSceneId);

    const pSingle = deleteScene(deleteScene(p, "S02"), added.newSceneId);
    expect(pSingle.scenes).toHaveLength(1);
    // Cannot delete last remaining scene
    expect(deleteScene(pSingle, "S01").scenes).toHaveLength(1);

    const kSingle = deleteCameraKeyframe(pSingle, "S01", 0, "16:9");
    expect(kSingle.scenes[0]!.camera).toHaveLength(1);
    expect(deleteCameraKeyframe(kSingle, "S01", 0, "16:9").scenes[0]!.camera).toHaveLength(1);
  });
});
