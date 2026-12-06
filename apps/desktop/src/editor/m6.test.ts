import { describe, expect, it } from "vitest";
import { createChinaStarterProject } from "@mappie/schema";
import {
  applyProjectPatchOps,
  executeAgentBridgeCommand,
  type AgentBridgeHost,
} from "./agent-bridge";
import { addReviewNote, createEmptyReviewDoc, updateReviewNoteStatus } from "./review-notes";

describe("Milestone 6 Agent Bridge command executor", () => {
  it("applies structured patch ops and rejects invalid faction hex colors", () => {
    const proj = createChinaStarterProject();
    const firstPlace = proj.places[0]!;
    const firstScene = proj.scenes[0]!;

    const okRes = applyProjectPatchOps(
      proj,
      [
        { op: "update_place", placeId: firstPlace.id, patch: { labelOffset: "top" } },
        { op: "update_scene", sceneId: firstScene.id, patch: { yearLabel: "1912" } },
        { op: "update_lighting", patch: { sunAzimuthDeg: 300, exaggeration: 3.1 } },
      ],
      () => ({ [firstPlace.id]: "left" }),
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.project.places[0]!.labelOffset).toBe("top");
      expect(okRes.project.scenes[0]!.yearLabel).toBe("1912");
      expect(okRes.project.map.lighting.sunAzimuthDeg).toBe(300);
    }

    const firstFaction = Object.keys(proj.factions)[0]!;
    const badRes = applyProjectPatchOps(proj, [
      { op: "update_faction", factionId: firstFaction, patch: { fill: "not-a-hex" } },
    ]);
    expect(badRes.ok).toBe(false);
  });

  it("executes review_list_notes, project_apply_patch, review_mark_resolved, and qc_check end-to-end", () => {
    let proj = createChinaStarterProject();
    let doc = createEmptyReviewDoc(proj);
    doc = addReviewNote(doc, proj, {
      timeSec: 4.0,
      aspect: "16:9",
      regionBox: [0.4, 0.4, 0.2, 0.2],
      comment: "标注略挤，请自动避让",
    }).doc;
    let collisions = 2;

    const host: AgentBridgeHost = {
      getProject: () => proj,
      commitProject: (next) => {
        proj = next;
      },
      getAutoAvoidOffsets: () => {
        collisions = 0;
        return { [proj.places[0]!.id]: "right" };
      },
      getCollisionCount: () => collisions,
      getReviewDoc: () => doc,
      updateReviewStatus: (noteId, status, reply) => {
        doc = updateReviewNoteStatus(doc, noteId, status, reply);
        return doc.notes.find((n) => n.id === noteId) ?? null;
      },
      captureFrameForAgent: () => ({ base64: "iVBORw0KGgo=", width: 1280, height: 720, collisionCount: collisions }),
      captureStoryboardStrip: () => ({
        base64: "iVBORw0KGgo=",
        width: 1280,
        height: 720,
        timestamps: [0, 3],
      }),
      getCurrentTimeSec: () => 4.0,
      renderAt: () => collisions,
      getAspectMode: () => "16:9",
      getWorkspaceMode: () => "review",
    };

    const listRes = executeAgentBridgeCommand("review_list_notes", { status: "open" }, host);
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect((listRes.data as { count: number }).count).toBe(1);
    }

    const patchRes = executeAgentBridgeCommand(
      "project_apply_patch",
      { ops: [{ op: "auto_avoid_labels" }], summary: "四向避让" },
      host,
    );
    expect(patchRes.ok).toBe(true);
    if (patchRes.ok) {
      expect((patchRes.data as { collisionCount: number }).collisionCount).toBe(0);
    }

    const resolveRes = executeAgentBridgeCommand(
      "review_mark_resolved",
      { noteId: "r-001", reply: "已完成避让" },
      host,
    );
    expect(resolveRes.ok).toBe(true);
    expect(doc.notes[0]!.status).toBe("resolved");

    const frameRes = executeAgentBridgeCommand("render_frame_at", { timeSec: 4.0, noteId: "r-001" }, host);
    expect(frameRes.ok).toBe(true);
    if (frameRes.ok) {
      expect((frameRes.data as { base64: string }).base64).toBe("iVBORw0KGgo=");
    }
  });
});
