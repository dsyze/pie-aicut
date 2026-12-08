import { describe, expect, it } from "vitest";
import type { ReviewNote } from "./review-notes";
import {
  clampTimelineViewport,
  clusterTimelineNotes,
  computeTimelineTicks,
} from "./review-timeline";

function makeNote(id: string, timeSec: number, status: ReviewNote["status"] = "open"): ReviewNote {
  return {
    id,
    timeSec,
    sceneId: "S1",
    sceneTitle: "Scene 1",
    aspect: "16:9",
    comment: `Note ${id}`,
    status,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("review-timeline helpers", () => {
  it("clamps zoom to [1, 16] and bounds viewport start/end within total duration", () => {
    expect(clampTimelineViewport(-5, 0.5, 60)).toEqual({
      viewStartSec: 0,
      viewEndSec: 60,
      zoom: 1,
    });

    const zoomed = clampTimelineViewport(50, 4, 60);
    expect(zoomed.zoom).toBe(4);
    // Max start for 15s window in 60s total is 45s
    expect(zoomed.viewStartSec).toBe(45);
    expect(zoomed.viewEndSec).toBe(60);

    const maxZoomed = clampTimelineViewport(10, 32, 80);
    expect(maxZoomed.zoom).toBe(16);
    expect(maxZoomed.viewStartSec).toBe(10);
    expect(maxZoomed.viewEndSec).toBe(15);
  });

  it("computes clean ruler ticks adapted to width and zoom span", () => {
    const ticks = computeTimelineTicks(0, 60, 600);
    expect(ticks.length).toBeGreaterThanOrEqual(4);
    expect(ticks[0]).toEqual({ timeSec: 0, pct: 0, label: "00:00" });
    expect(ticks[ticks.length - 1]!.timeSec).toBe(60);

    const fineTicks = computeTimelineTicks(2, 4, 800);
    expect(fineTicks.some((t) => t.label.includes(".5"))).toBe(true);
  });

  it("clusters nearby review notes, resolves highest priority status, and splits when zoomed in", () => {
    const notes = [
      makeNote("r-001", 10.0, "approved"),
      makeNote("r-002", 10.4, "resolved"),
      makeNote("r-003", 10.8, "open"),
      makeNote("r-004", 45.0, "approved"),
    ];

    // Over 60s on a 600px track (10px/sec), 10.0..10.8 spans only 8px -> merges into 1 cluster with open priority
    const zoomedOut = clusterTimelineNotes(notes, 0, 60, 600, 22);
    expect(zoomedOut).toHaveLength(2);
    expect(zoomedOut[0]!.notes.map((n) => n.id)).toEqual(["r-001", "r-002", "r-003"]);
    expect(zoomedOut[0]!.priorityStatus).toBe("open");
    expect(zoomedOut[1]!.notes.map((n) => n.id)).toEqual(["r-004"]);

    // Priority check without open note -> resolved beats approved
    const noOpen = clusterTimelineNotes(
      [makeNote("r-001", 10.0, "approved"), makeNote("r-002", 10.3, "resolved")],
      0,
      60,
      600,
      22,
    );
    expect(noOpen[0]!.priorityStatus).toBe("resolved");

    // Zoomed into [9s, 12s] on 600px (200px/sec), 0.4s apart = 80px -> splits into 3 separate flags, r-004 excluded
    const zoomedIn = clusterTimelineNotes(notes, 9, 12, 600, 22);
    expect(zoomedIn).toHaveLength(3);
    expect(zoomedIn.every((c) => c.notes.length === 1)).toBe(true);
  });
});
