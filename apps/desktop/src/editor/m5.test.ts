import { describe, expect, it } from "vitest";
import { createChinaStarterProject } from "@mappie/schema";
import {
  addReviewNote,
  buildAiReviewPromptPacket,
  clampRegionBox,
  createEmptyReviewDoc,
  deleteReviewNote,
  parseReviewNotesJson,
  serializeReviewNotes,
  updateReviewNoteStatus,
} from "./review-notes";

describe("Milestone 5 director review notes", () => {
  it("creates sorted review notes with clamped region boxes, round-trips JSON, and transitions status", () => {
    const project = createChinaStarterProject();
    let doc = createEmptyReviewDoc(project);

    expect(clampRegionBox([-0.2, 0.5, 0.9, 0.8])).toEqual([0, 0.5, 0.9, 0.5]);

    const r1 = addReviewNote(doc, project, {
      timeSec: 12.5,
      aspect: "16:9",
      regionBox: [0.4, 0.3, 0.25, 0.2],
      comment: "这里镜头推太快，稍微放缓一点",
    });
    doc = r1.doc;

    const r2 = addReviewNote(doc, project, {
      timeSec: 3.2,
      endSec: 5.8,
      aspect: "16:9",
      comment: "开场标题早出现半秒",
    });
    doc = r2.doc;

    expect(doc.notes).toHaveLength(2);
    expect(doc.notes[0]!.id).toBe("r-002");
    expect(doc.notes[1]!.id).toBe("r-001");
    expect(doc.notes[1]!.regionBox).toEqual([0.4, 0.3, 0.25, 0.2]);

    doc = updateReviewNoteStatus(doc, "r-001", "resolved", "已将 camera ease 调慢并拉开 20% 视野");
    expect(doc.notes[1]!.status).toBe("resolved");
    expect(doc.notes[1]!.agentReply).toContain("camera ease");

    const serialized = serializeReviewNotes(doc);
    const reloaded = parseReviewNotesJson(serialized, project);
    expect(reloaded.notes).toHaveLength(2);
    expect(reloaded.notes[1]!.status).toBe("resolved");
    expect(reloaded.notes[1]!.regionBox).toEqual([0.4, 0.3, 0.25, 0.2]);

    doc = deleteReviewNote(reloaded, "r-002");
    expect(doc.notes).toHaveLength(1);
    expect(doc.notes[0]!.id).toBe("r-001");
  });

  it("builds structured AI review prompt packet containing only open notes and pixel coordinates", () => {
    const project = createChinaStarterProject();
    let doc = createEmptyReviewDoc(project);
    doc = addReviewNote(doc, project, {
      timeSec: 4.5,
      aspect: "16:9",
      regionBox: [0.5, 0.25, 0.2, 0.2],
      comment: "这个区域的文字略挤，往右挪开",
    }).doc;
    doc = addReviewNote(doc, project, {
      timeSec: 9.0,
      aspect: "16:9",
      comment: "已完成项不应出现在默认待改包中",
    }).doc;
    doc = updateReviewNoteStatus(doc, "r-002", "approved", "OK");

    const packet = buildAiReviewPromptPacket(doc, project, ["open"]);
    expect(packet).toContain("[r-001]");
    expect(packet).toContain("x=960, y=270, w=384, h=216");
    expect(packet).toContain("这个区域的文字略挤，往右挪开");
    expect(packet).not.toContain("[r-002]");
  });
});
