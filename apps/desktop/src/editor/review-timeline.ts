import { formatTimecode, type ReviewNote, type ReviewNoteStatus } from "./review-notes";

export interface TimelineViewport {
  viewStartSec: number;
  viewEndSec: number;
  zoom: number;
}

export interface TimelineTick {
  timeSec: number;
  pct: number;
  label: string;
}

export interface TimelineNoteCluster {
  id: string;
  notes: ReviewNote[];
  pct: number;
  priorityStatus: ReviewNoteStatus;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 16;
const TICK_STEPS_SEC = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300] as const;

export function clampTimelineViewport(
  viewStartSec: number,
  zoom: number,
  totalDurationSec: number,
): TimelineViewport {
  const total = Math.max(0.1, Number.isFinite(totalDurationSec) ? totalDurationSec : 0.1);
  const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number.isFinite(zoom) ? zoom : 1));
  const viewDur = total / clampedZoom;
  const maxStart = Math.max(0, total - viewDur);
  const clampedStart = Math.max(0, Math.min(maxStart, Number.isFinite(viewStartSec) ? viewStartSec : 0));
  const viewEndSec = Math.min(total, clampedStart + viewDur);
  return {
    viewStartSec: clampedStart,
    viewEndSec,
    zoom: clampedZoom,
  };
}

function formatWholeSeconds(sec: number): string {
  const rounded = Math.max(0, Math.round(sec));
  const mins = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function computeTimelineTicks(
  viewStartSec: number,
  viewEndSec: number,
  trackWidthPx: number,
): TimelineTick[] {
  const span = Math.max(0.05, viewEndSec - viewStartSec);
  const width = Math.max(100, Number.isFinite(trackWidthPx) ? trackWidthPx : 600);
  const targetTicks = Math.max(2, Math.floor(width / 96));
  const rawStep = span / targetTicks;
  const step =
    TICK_STEPS_SEC.find((s) => s >= rawStep) ??
    TICK_STEPS_SEC[TICK_STEPS_SEC.length - 1] ??
    300;

  const ticks: TimelineTick[] = [];
  const firstTick = Math.ceil((viewStartSec - 1e-6) / step) * step;
  for (let t = firstTick; t <= viewEndSec + 1e-6; t += step) {
    const cleanT = Number(t.toFixed(3));
    const pct = ((cleanT - viewStartSec) / span) * 100;
    if (pct < -0.5 || pct > 100.5) continue;
    ticks.push({
      timeSec: cleanT,
      pct: Math.max(0, Math.min(100, pct)),
      label: step < 1 ? formatTimecode(cleanT) : formatWholeSeconds(cleanT),
    });
  }
  return ticks;
}

function statusPriority(status: ReviewNoteStatus): number {
  if (status === "open") return 3;
  if (status === "resolved") return 2;
  return 1;
}

export function clusterTimelineNotes(
  notes: readonly ReviewNote[],
  viewStartSec: number,
  viewEndSec: number,
  trackWidthPx: number,
  minGapPx = 22,
): TimelineNoteCluster[] {
  const span = Math.max(0.05, viewEndSec - viewStartSec);
  const width = Math.max(120, Number.isFinite(trackWidthPx) ? trackWidthPx : 600);
  const gapPx = Math.max(4, minGapPx);

  const visible: Array<{ note: ReviewNote; pct: number; px: number }> = [];
  for (const note of notes) {
    const rawPct = ((note.timeSec - viewStartSec) / span) * 100;
    if (rawPct < -0.5 || rawPct > 100.5) continue;
    const pct = Math.max(0.6, Math.min(99.4, rawPct));
    visible.push({ note, pct, px: (pct / 100) * width });
  }
  visible.sort((a, b) => a.note.timeSec - b.note.timeSec || a.note.id.localeCompare(b.note.id));

  const clusters: TimelineNoteCluster[] = [];
  let bucket: Array<{ note: ReviewNote; pct: number; px: number }> = [];

  const flush = () => {
    if (bucket.length === 0) return;
    const avgPct = bucket.reduce((sum, item) => sum + item.pct, 0) / bucket.length;
    let priorityStatus: ReviewNoteStatus = "approved";
    let bestPrio = 0;
    for (const item of bucket) {
      const p = statusPriority(item.note.status);
      if (p > bestPrio) {
        bestPrio = p;
        priorityStatus = item.note.status;
      }
    }
    const bucketNotes = bucket.map((item) => item.note);
    clusters.push({
      id: bucketNotes.length === 1 ? bucketNotes[0]!.id : `cluster-${bucketNotes[0]!.id}-${bucketNotes.length}`,
      notes: bucketNotes,
      pct: Math.max(0.8, Math.min(99.2, avgPct)),
      priorityStatus,
    });
    bucket = [];
  };

  for (const item of visible) {
    if (bucket.length === 0) {
      bucket.push(item);
      continue;
    }
    const prevPx = bucket[bucket.length - 1]!.px;
    if (item.px - prevPx < gapPx) {
      bucket.push(item);
    } else {
      flush();
      bucket.push(item);
    }
  }
  flush();

  return clusters;
}
