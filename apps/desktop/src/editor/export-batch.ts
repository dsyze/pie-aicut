import { computeProjectTimeline, type MappieProject } from "@mappie/schema";
import {
  tauriEnqueueExport,
  tauriWaitForTask,
  type BackgroundTaskDto,
  type ExportJobEnqueueRequestDto,
} from "../tauri-bridge";
import type { AgentBridgeHost } from "./agent-bridge";
import { usesEmbeddedPortrait } from "./preview-stage";

export type ExportAspect = ExportJobEnqueueRequestDto["aspect"];
export type ProjectExportOptions = Parameters<NonNullable<AgentBridgeHost["exportVideo"]>>[0];

export interface ExportBatchResult {
  jobs: BackgroundTaskDto[];
  errors: { aspect: ExportAspect; error: string }[];
}

function even(value: number, min: number) {
  return Math.floor(Math.max(min, Math.min(3840, Math.round(value))) / 2) * 2;
}

/** Both workers receive the same frozen edit, timing, media and audio settings. */
export function planProjectExports(
  source: {
    projectSnapshot: MappieProject;
    territoriesGeojson: unknown;
    projectFilePath?: string;
    mediaBaseUrl?: string;
    outputPath: string;
    defaultAspect: ExportAspect;
  },
  opts: ProjectExportOptions,
  selectedAspects?: readonly ExportAspect[],
): ExportJobEnqueueRequestDto[] {
  const aspects = [...new Set(selectedAspects ?? [opts.aspect ?? source.defaultAspect])];
  if (aspects.length === 0) throw new Error("No export aspect selected");
  const dual = aspects.length === 2;
  const project = source.projectSnapshot;
  // An explicit selection in Studio uses the same defaults as its preview. Legacy single
  // output API requests retain their original behavior until the project opts in.
  const projectSnapshot = selectedAspects?.includes("9:16") && !project.portraitLayout && usesEmbeddedPortrait(project)
    ? { ...project, portraitLayout: {} }
    : project;
  const { totalDurationSec } = computeProjectTimeline(project);
  const fps = Math.max(10, Math.min(60, Math.round(opts.fps ?? project.meta.fps)));
  // Calculate the frame count from the exact millisecond boundaries sent to
  // the workers. Rounding the duration first can shift the last frame by one.
  const startSec = Number(Math.max(0, Math.min(totalDurationSec, opts.startSec ?? 0)).toFixed(3));
  const endSec = Number(Math.max(startSec + 1 / fps, Math.min(totalDurationSec, opts.endSec ?? totalDurationSec)).toFixed(3));
  const durationSec = Number((endSec - startSec).toFixed(3));
  const totalFrames = Math.max(1, Math.round(durationSec * fps));
  const path = /\.mp4$/i.test(source.outputPath) ? source.outputPath : `${source.outputPath}.mp4`;

  // Compute the shared size once. The encoder requires at least 320 pixels
  // across, including after swapping the landscape dimensions for portrait.
  const portraitOnly = !dual && aspects[0] === "9:16";
  const defaultWidth = dual && opts.height != null ? opts.height * 16 / 9 : portraitOnly ? 1080 : 1920;
  const w = even(opts.width ?? defaultWidth, dual ? 570 : 320);
  const h = even(opts.height ?? (portraitOnly ? w * 16 / 9 : w * 9 / 16), dual ? 320 : 180);
  if (dual && Math.abs(h - w * 9 / 16) > 2) {
    throw new Error("Dual export requires 16:9 landscape dimensions, e.g. 1920 × 1080");
  }
  return aspects.map((aspect) => {
    const transpose = dual && aspect === "9:16";
    return {
      projectSnapshot,
      territoriesGeojson: source.territoriesGeojson,
      projectFilePath: source.projectFilePath ?? null,
      mediaBaseUrl: source.mediaBaseUrl || null,
      projectId: project.meta.id,
      projectTitle: project.meta.title,
      outputPath: dual ? path.replace(/\.mp4$/i, `-${aspect.replace(":", "x")}.mp4`) : path,
      width: transpose ? h : w,
      height: transpose ? w : h,
      fps,
      aspect,
      startSec,
      endSec,
      durationSec,
      totalFrames,
      withAudio: opts.withAudio !== false,
      alsoExportNoBgm: Boolean(opts.alsoExportNoBgm),
      encoder: opts.encoder ?? null,
      quality: opts.quality ?? null,
      priority: opts.priority ?? null,
    };
  });
}

/** Submit both before waiting. Never discard the successful sibling's job ID. */
export async function enqueueExportBatch(
  requests: ExportJobEnqueueRequestDto[],
  wait = false,
): Promise<ExportBatchResult> {
  const results = await Promise.all(requests.map(async (request) => {
    let job: BackgroundTaskDto | undefined;
    try {
      job = await tauriEnqueueExport(request);
      if (wait) job = await tauriWaitForTask(job.jobId, 900);
      return { job };
    } catch (error) {
      return { job, failure: { aspect: request.aspect, error: String(error) } };
    }
  }));
  return {
    jobs: results.flatMap(({ job }) => job ? [job] : []),
    errors: results.flatMap(({ failure }) => failure ? [failure] : []),
  };
}
