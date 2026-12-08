import { describe, expect, it } from "vitest";
import { createChinaStarterProject } from "@mappie/schema";
import {
  addReviewNote,
  buildAiReviewPromptPacket,
  clampRegionBox,
  createEmptyReviewDoc,
  deleteReviewNote,
  formatRegionPixels,
  parseReviewNotesJson,
  reopenReviewNoteWithReason,
  restoreReviewNote,
  serializeReviewNotes,
  updateReviewNote,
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

  it("supports inline note edits, restore after delete, reopen with reason, and pixel formatting", () => {
    const project = createChinaStarterProject();
    let doc = createEmptyReviewDoc(project);
    const added = addReviewNote(doc, project, {
      timeSec: 8.4,
      aspect: "16:9",
      regionBox: [0.1, 0.2, 0.3, 0.4],
      comment: "原始意见",
    });
    doc = added.doc;

    doc = updateReviewNote(doc, "r-001", { comment: "  更新后的意见  ", regionBox: [0.2, 0.2, 0.5, 0.5] });
    expect(doc.notes[0]!.comment).toBe("更新后的意见");
    expect(doc.notes[0]!.regionBox).toEqual([0.2, 0.2, 0.5, 0.5]);
    expect(formatRegionPixels(doc.notes[0]!.regionBox!, "16:9")).toBe("x=384, y=216, 960×540px");

    // Clear box via null
    doc = updateReviewNote(doc, "r-001", { regionBox: null });
    expect(doc.notes[0]!.regionBox).toBeUndefined();

    // Resolve -> reopen with reason strips stale agentReply and appends follow-up
    doc = updateReviewNoteStatus(doc, "r-001", "resolved", "已修改");
    doc = reopenReviewNoteWithReason(doc, "r-001", "节奏还是偏快", "[打回补充]");
    expect(doc.notes[0]!.status).toBe("open");
    expect(doc.notes[0]!.agentReply).toBeUndefined();
    expect(doc.notes[0]!.comment).toContain("更新后的意见");
    expect(doc.notes[0]!.comment).toContain("[打回补充] 节奏还是偏快");

    // Delete & restore keeps sort order and prevents duplicates
    const snapshot = doc.notes[0]!;
    doc = deleteReviewNote(doc, "r-001");
    expect(doc.notes).toHaveLength(0);
    doc = restoreReviewNote(doc, snapshot);
    doc = restoreReviewNote(doc, snapshot);
    expect(doc.notes).toHaveLength(1);
    expect(doc.notes[0]!.id).toBe("r-001");
  });
});
