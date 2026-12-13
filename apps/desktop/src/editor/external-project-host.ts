import type { MappieProject } from "@mappie/schema";
import { computeProjectTimeline } from "@mappie/schema";
import {
  buildFallbackTimelineAudioQc,
  type AgentBridgeHost,
} from "./agent-bridge";
import {
  loadExternalProjectBundle,
  normalizeProjectPathKey,
  resolveProjectAudioTracksWithSfx,
} from "./export-pipeline";
import {
  createEmptyReviewDoc,
  parseReviewNotesJson,
  updateReviewNoteStatus,
  type ReviewNotesDocument,
} from "./review-notes";
import {
  inspectAudioTracksQc,
  inspectRenderAudioClip,
  inspectWriteScratchBase64,
  isTauriRuntime,
  readTextFile,
  tauriRenderWorkerDispatchInspect,
  writeTextFile,
} from "../tauri-bridge";

const perPathLocks = new Map<string, Promise<void>>();

/**
 * Serialize async operations targeting the same external `.mappie.json` path while
 * allowing operations on *different* project paths to run 100% concurrently.
 */
export async function withProjectPathLock<T>(
  projectPath: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = normalizeProjectPathKey(projectPath);
  const prev = perPathLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  perPathLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (perPathLocks.get(key) === chained) {
      perPathLocks.delete(key);
    }
  }
}

function siblingReviewNotesPath(projectPath: string): string {
  const norm = projectPath.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  if (idx < 0) return "review.notes.json";
  return `${norm.slice(0, idx)}/review.notes.json`;
}

/**
 * Execute an Agent Bridge command against an external `.mappie.json` on disk without
 * opening or switching it in the Studio main window. Visual inspection commands are
 * dispatched to the dedicated `render-worker-inspect` background WebView.
 */
export async function runWithExternalProjectHost<T>(
  projectPath: string,
  baseHost: AgentBridgeHost,
  fn: (externalHost: AgentBridgeHost) => Promise<T>,
): Promise<T> {
  return withProjectPathLock(projectPath, async () => {
    const bundle = await loadExternalProjectBundle(projectPath);
    let currentProject: MappieProject = bundle.project;
    const territoriesGeojson = bundle.territoriesGeojson;
    const reviewPath = siblingReviewNotesPath(projectPath);

    let reviewDoc: ReviewNotesDocument;
    try {
      const rawReview = await readTextFile(reviewPath);
      reviewDoc = parseReviewNotesJson(rawReview, currentProject);
    } catch {
      reviewDoc = createEmptyReviewDoc(currentProject);
    }

    const defaultAspect = (): "16:9" | "9:16" =>
      currentProject.meta.aspect === "9:16" ? "9:16" : "16:9";

    const ensureDesktopRenderWorker = () => {
      if (!isTauriRuntime()) {
        throw new Error(
          "后台外部工程离屏视觉渲染需要运行在 Pie AICut 桌面端（依赖独立 Render Worker WebView）",
        );
      }
    };

    const externalHost: AgentBridgeHost = {
      ...baseHost,
      withExternalProjectHost: undefined,
      getProject: () => currentProject,
      getProjectFilePath: () => projectPath,
      getCurrentTimeSec: () => 0,
      renderAt: () => 0,
      getAspectMode: defaultAspect,
      getWorkspaceMode: () => "review",
      getAutoAvoidOffsets: () => ({}),
      getCollisionCount: () => 0,
      getReviewDoc: () => reviewDoc,
      commitProject: async (next) => {
        currentProject = next;
        try {
          await writeTextFile(projectPath, `${JSON.stringify(next, null, 2)}\n`);
          return { savedToDisk: true, filePath: projectPath };
        } catch (err) {
          return {
            savedToDisk: false,
            filePath: projectPath,
            diskWriteError: String(err),
          };
        }
      },
      updateReviewStatus: (noteId, status, agentReply) => {
        const nextDoc = updateReviewNoteStatus(reviewDoc, noteId, status, agentReply);
        reviewDoc = nextDoc;
        const found = nextDoc.notes.find((n) => n.id === noteId) ?? null;
        if (found) {
          void writeTextFile(reviewPath, `${JSON.stringify(nextDoc, null, 2)}\n`).catch(
            () => {},
          );
        }
        return found;
      },
      captureFrameForAgent: () => {
        throw new Error("请使用异步帧渲染通道");
      },
      captureFrameForAgentAsync: async (timeSec, opts) => {
        ensureDesktopRenderWorker();
        const res = (await tauriRenderWorkerDispatchInspect("render_frame_at", {
          projectSnapshot: currentProject,
          territoriesGeojson,
          projectFilePath: projectPath,
          timeSec,
          aspect: opts?.aspect ?? defaultAspect(),
          width: opts?.width ?? 1280,
          highlightBox: opts?.highlightBox,
          highlightLabel: opts?.highlightLabel,
          showCollisions: opts?.showCollisions ?? false,
        })) as { base64: string; width: number; height: number; collisionCount: number };
        return res;
      },
      captureStoryboardStrip: () => {
        throw new Error("请使用异步分镜条渲染通道");
      },
      captureStoryboardStripAsync: async (startSec, endSec, count, aspect) => {
        ensureDesktopRenderWorker();
        const res = (await tauriRenderWorkerDispatchInspect("render_strip", {
          projectSnapshot: currentProject,
          territoriesGeojson,
          projectFilePath: projectPath,
          startSec,
          endSec,
          count: count ?? 4,
          aspect: aspect ?? defaultAspect(),
        })) as { base64: string; width: number; height: number; timestamps: number[] };
        return res;
      },
      inspectLayout: undefined,
      inspectLayoutAsync: async (timeSec, opts) => {
        ensureDesktopRenderWorker();
        return tauriRenderWorkerDispatchInspect("layout_dump", {
          projectSnapshot: currentProject,
          territoriesGeojson,
          projectFilePath: projectPath,
          timeSec,
          aspect: opts?.aspect ?? defaultAspect(),
          width: opts?.width ?? 1920,
        });
      },
      renderPreviewClip: async (opts) => {
        ensureDesktopRenderWorker();
        return tauriRenderWorkerDispatchInspect("render_preview_clip", {
          projectSnapshot: currentProject,
          territoriesGeojson,
          projectFilePath: projectPath,
          startSec: opts.startSec,
          endSec: opts.endSec,
          fps: opts.fps ?? 15,
          width: opts.width ?? 960,
          aspect: opts.aspect ?? defaultAspect(),
          withAudio: opts.withAudio !== false,
        });
      },
      renderAudioClip: async ({ startSec, endSec, sampleRate }) => {
        const tl = computeProjectTimeline(currentProject);
        const s0 = Math.max(0, Math.min(tl.totalDurationSec, startSec));
        const s1 = Math.max(s0 + 0.25, Math.min(tl.totalDurationSec, Math.min(s0 + 25, endSec)));
        const tracks = await resolveProjectAudioTracksWithSfx(currentProject, projectPath, {
          startSec: s0,
          endSec: s1,
        });
        const res = await inspectRenderAudioClip(tracks, s0, s1, sampleRate ?? 24000);
        return { ...res, startSec: Number(s0.toFixed(3)), endSec: Number(s1.toFixed(3)) };
      },
      runAudioQc: async ({ startSec, endSec }) => {
        const base = buildFallbackTimelineAudioQc(currentProject, startSec, endSec);
        try {
          const allTracks = await resolveProjectAudioTracksWithSfx(currentProject, projectPath);
          const w0 = base.window.startSec;
          const w1 = base.window.endSec;
          const scopedTracks = allTracks.filter(
            (t) => t.startSec + Math.max(0.1, t.durationSec) >= w0 && t.startSec <= w1,
          );
          const trackMetrics =
            scopedTracks.length > 0 ? await inspectAudioTracksQc(scopedTracks) : [];
          return {
            ...base,
            trackMetrics,
          };
        } catch {
          return base;
        }
      },
      writeScratchBase64:
        baseHost.writeScratchBase64 ??
        ((prefix, ext, b64) => inspectWriteScratchBase64(prefix, ext, b64)),
    };

    return fn(externalHost);
  });
}
