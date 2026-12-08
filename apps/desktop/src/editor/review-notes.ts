import { computeProjectTimeline, findSceneAtTime, type MappieProject } from "@mappie/schema";

export type ReviewNoteStatus = "open" | "resolved" | "approved";

/** Normalized [x, y, width, height] in 0..1 relative to the stage viewport. */
export type RegionBox = [number, number, number, number];

export interface ReviewNote {
  id: string;
  timeSec: number;
  endSec?: number;
  sceneId: string;
  sceneTitle: string;
  aspect: "16:9" | "9:16";
  regionBox?: RegionBox;
  captionExcerpt?: string;
  comment: string;
  status: ReviewNoteStatus;
  agentReply?: string;
  createdAt: string;
}

export interface ReviewNotesDocument {
  schemaVersion: 1;
  projectId: string;
  projectTitle: string;
  notes: ReviewNote[];
}

export function createEmptyReviewDoc(project: MappieProject): ReviewNotesDocument {
  return {
    schemaVersion: 1,
    projectId: project.meta.id,
    projectTitle: project.meta.title,
    notes: [],
  };
}

export function formatTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

function nextNoteId(notes: ReviewNote[]): string {
  let maxNum = 0;
  for (const n of notes) {
    const m = n.id.match(/^r-(\d+)$/);
    if (m && m[1]) {
      maxNum = Math.max(maxNum, Number(m[1]));
    }
  }
  return `r-${String(maxNum + 1).padStart(3, "0")}`;
}

export function clampRegionBox(box: RegionBox): RegionBox {
  const x = Math.max(0, Math.min(1, Number(box[0].toFixed(4))));
  const y = Math.max(0, Math.min(1, Number(box[1].toFixed(4))));
  const w = Math.max(0.01, Math.min(1 - x, Number(box[2].toFixed(4))));
  const h = Math.max(0.01, Math.min(1 - y, Number(box[3].toFixed(4))));
  return [x, y, w, h];
}

export function findCaptionAtTime(project: MappieProject, timeSec: number): {
  sceneId: string;
  sceneTitle: string;
  captionExcerpt: string;
} {
  const tl = computeProjectTimeline(project);
  const active = findSceneAtTime(tl, timeSec);
  const localVoiceSec = timeSec - active.startSec - active.scene.leadSec;
  const hit = active.scene.voice.captions.find(
    (c) => localVoiceSec >= c.start - 0.15 && localVoiceSec <= c.end + 0.15,
  );
  const captionExcerpt =
    hit?.text ??
    active.scene.voice.captions[0]?.text ??
    active.scene.voice.narration.slice(0, 48);
  return {
    sceneId: active.scene.id,
    sceneTitle: active.scene.title || active.scene.id,
    captionExcerpt: captionExcerpt.trim(),
  };
}

export function addReviewNote(
  doc: ReviewNotesDocument,
  project: MappieProject,
  input: {
    timeSec: number;
    endSec?: number;
    aspect: "16:9" | "9:16";
    regionBox?: RegionBox;
    comment: string;
  },
): { doc: ReviewNotesDocument; note: ReviewNote } {
  const trimmed = input.comment.trim();
  const ctx = findCaptionAtTime(project, input.timeSec);
  const note: ReviewNote = {
    id: nextNoteId(doc.notes),
    timeSec: Number(Math.max(0, input.timeSec).toFixed(2)),
    ...(input.endSec !== undefined && input.endSec > input.timeSec + 0.05
      ? { endSec: Number(input.endSec.toFixed(2)) }
      : {}),
    sceneId: ctx.sceneId,
    sceneTitle: ctx.sceneTitle,
    aspect: input.aspect,
    ...(input.regionBox ? { regionBox: clampRegionBox(input.regionBox) } : {}),
    ...(ctx.captionExcerpt ? { captionExcerpt: ctx.captionExcerpt } : {}),
    comment: trimmed || "待修改",
    status: "open",
    createdAt: new Date().toISOString(),
  };

  const nextNotes = [...doc.notes, note].sort((a, b) => a.timeSec - b.timeSec);
  return {
    doc: {
      ...doc,
      projectId: project.meta.id,
      projectTitle: project.meta.title,
      notes: nextNotes,
    },
    note,
  };
}

export function updateReviewNoteStatus(
  doc: ReviewNotesDocument,
  noteId: string,
  status: ReviewNoteStatus,
  agentReply?: string,
): ReviewNotesDocument {
  return {
    ...doc,
    notes: doc.notes.map((n) =>
      n.id === noteId
        ? {
            ...n,
            status,
            ...(agentReply !== undefined ? { agentReply } : {}),
          }
        : n,
    ),
  };
}

export function updateReviewNote(
  doc: ReviewNotesDocument,
  noteId: string,
  patch: { comment?: string; regionBox?: RegionBox | null },
): ReviewNotesDocument {
  return {
    ...doc,
    notes: doc.notes.map((n) => {
      if (n.id !== noteId) return n;
      const nextComment =
        patch.comment !== undefined && patch.comment.trim() ? patch.comment.trim() : n.comment;
      const next: ReviewNote = { ...n, comment: nextComment };
      if (patch.regionBox === null) {
        delete next.regionBox;
      } else if (patch.regionBox !== undefined) {
        next.regionBox = clampRegionBox(patch.regionBox);
      }
      return next;
    }),
  };
}

export function restoreReviewNote(
  doc: ReviewNotesDocument,
  note: ReviewNote,
): ReviewNotesDocument {
  const deduped = doc.notes.filter((n) => n.id !== note.id);
  const nextNotes = [...deduped, note].sort((a, b) => a.timeSec - b.timeSec);
  return {
    ...doc,
    notes: nextNotes,
  };
}

export function reopenReviewNoteWithReason(
  doc: ReviewNotesDocument,
  noteId: string,
  reason?: string,
  reasonPrefix = "[打回补充]",
): ReviewNotesDocument {
  const trimmedReason = reason?.trim();
  return {
    ...doc,
    notes: doc.notes.map((n) => {
      if (n.id !== noteId) return n;
      const next: ReviewNote = {
        ...n,
        status: "open",
        ...(trimmedReason ? { comment: `${n.comment}\n${reasonPrefix} ${trimmedReason}` } : {}),
      };
      delete next.agentReply;
      return next;
    }),
  };
}

export function formatRegionPixels(box: RegionBox, aspect: "16:9" | "9:16"): string {
  const rw = aspect === "9:16" ? 1080 : 1920;
  const rh = aspect === "9:16" ? 1920 : 1080;
  const x = Math.round(box[0] * rw);
  const y = Math.round(box[1] * rh);
  const w = Math.round(box[2] * rw);
  const h = Math.round(box[3] * rh);
  return `x=${x}, y=${y}, ${w}×${h}px`;
}

export function deleteReviewNote(doc: ReviewNotesDocument, noteId: string): ReviewNotesDocument {
  return {
    ...doc,
    notes: doc.notes.filter((n) => n.id !== noteId),
  };
}

export function serializeReviewNotes(doc: ReviewNotesDocument): string {
  return JSON.stringify(doc, null, 2) + "\n";
}

export function parseReviewNotesJson(
  raw: string,
  fallbackProject: MappieProject,
): ReviewNotesDocument {
  const parsed = JSON.parse(raw) as Partial<ReviewNotesDocument>;
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.notes)) {
    throw new Error("无效的 review.notes.json：缺少 notes 数组");
  }

  const notes: ReviewNote[] = [];
  for (let i = 0; i < parsed.notes.length; i++) {
    const item = parsed.notes[i] as Partial<ReviewNote>;
    if (!item || typeof item !== "object") continue;
    const timeSec =
      typeof item.timeSec === "number" && Number.isFinite(item.timeSec) ? Math.max(0, item.timeSec) : 0;
    const status: ReviewNoteStatus =
      item.status === "resolved" || item.status === "approved" ? item.status : "open";
    const aspect: "16:9" | "9:16" = item.aspect === "9:16" ? "9:16" : "16:9";
    const ctx = findCaptionAtTime(fallbackProject, timeSec);

    let regionBox: RegionBox | undefined;
    if (
      Array.isArray(item.regionBox) &&
      item.regionBox.length === 4 &&
      item.regionBox.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      regionBox = clampRegionBox(item.regionBox as RegionBox);
    }

    notes.push({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `r-${String(i + 1).padStart(3, "0")}`,
      timeSec: Number(timeSec.toFixed(2)),
      ...(typeof item.endSec === "number" && item.endSec > timeSec
        ? { endSec: Number(item.endSec.toFixed(2)) }
        : {}),
      sceneId: typeof item.sceneId === "string" && item.sceneId.trim() ? item.sceneId : ctx.sceneId,
      sceneTitle: typeof item.sceneTitle === "string" && item.sceneTitle.trim() ? item.sceneTitle : ctx.sceneTitle,
      aspect,
      ...(regionBox ? { regionBox } : {}),
      ...(typeof item.captionExcerpt === "string" && item.captionExcerpt.trim()
        ? { captionExcerpt: item.captionExcerpt.trim() }
        : ctx.captionExcerpt
          ? { captionExcerpt: ctx.captionExcerpt }
          : {}),
      comment: typeof item.comment === "string" && item.comment.trim() ? item.comment.trim() : "(空备注)",
      status,
      ...(typeof item.agentReply === "string" && item.agentReply.trim()
        ? { agentReply: item.agentReply.trim() }
        : {}),
      createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString(),
    });
  }

  notes.sort((a, b) => a.timeSec - b.timeSec);
  return {
    schemaVersion: 1,
    projectId:
      typeof parsed.projectId === "string" && parsed.projectId.trim()
        ? parsed.projectId
        : fallbackProject.meta.id,
    projectTitle:
      typeof parsed.projectTitle === "string" && parsed.projectTitle.trim()
        ? parsed.projectTitle
        : fallbackProject.meta.title,
    notes,
  };
}

/**
 * Generates a structured instruction packet for any coding/multimodal AI Agent
 * containing open director review notes with timestamps, captions, and region boxes.
 */
export function buildAiReviewPromptPacket(
  doc: ReviewNotesDocument,
  project: MappieProject,
  includeStatuses: ReviewNoteStatus[] = ["open"],
): string {
  const targetNotes = doc.notes.filter((n) => includeStatuses.includes(n.status));
  const lines: string[] = [
    `# MapPie Studio 导演审片修改指令（${project.meta.title}）`,
    "",
    `工程 ID：\`${project.meta.id}\` | 共 ${targetNotes.length} 条待处理审阅备注`,
    "请根据以下精确时间戳、场次、对应字幕与画布框选区域，修改 `project.mappie.json`，并将已处理的备注在 `review.notes.json` 中更新为 `\"status\": \"resolved\"` 且填写简短 `agentReply`：",
    "",
  ];

  if (targetNotes.length === 0) {
    lines.push("（当前无待处理备注）");
    return lines.join("\n");
  }

  for (const note of targetNotes) {
    const rangeStr = note.endSec
      ? `${formatTimecode(note.timeSec)} ~ ${formatTimecode(note.endSec)}`
      : formatTimecode(note.timeSec);
    lines.push(`## [${note.id}] ${rangeStr} · 场次 ${note.sceneId}（${note.sceneTitle}） · ${note.aspect}`);
    if (note.captionExcerpt) {
      lines.push(`- **对应字幕**：${note.captionExcerpt}`);
    }
    if (note.regionBox) {
      const [x, y, w, h] = note.regionBox;
      const rw = note.aspect === "9:16" ? 1080 : 1920;
      const rh = note.aspect === "9:16" ? 1920 : 1080;
      lines.push(
        `- **画布圈选区域**：归一化 \`[${x}, ${y}, ${w}, ${h}]\`（${rw}×${rh} 像素约 x=${Math.round(x * rw)}, y=${Math.round(y * rh)}, w=${Math.round(w * rw)}, h=${Math.round(h * rh)}）`,
      );
    }
    lines.push(`- **导演审阅意见**：${note.comment}`);
    lines.push("");
  }

  lines.push("```json");
  lines.push(
    JSON.stringify(
      {
        schemaVersion: 1,
        projectId: project.meta.id,
        notes: targetNotes,
      },
      null,
      2,
    ),
  );
  lines.push("```");
  return lines.join("\n");
}
