import type { MappieProject } from "@mappie/schema";
import { buildFallbackTimelineAudioQc } from "./agent-bridge";
import { buildExportAudioMixConfig } from "./export-pipeline";
import { inspectAudioMixQc, type AudioBalanceRule, type AudioSliceTrackDto } from "../tauri-bridge";

export type AudioQcOptions = Partial<AudioBalanceRule> & { startSec?: number; endSec?: number };

export async function runProjectAudioQc(
  project: MappieProject, projectPath: string | undefined, options: AudioQcOptions,
) {
  const base = buildFallbackTimelineAudioQc(project, options.startSec, options.endSec);
  const { startSec, endSec } = base.window;
  if (endSec <= startSec) throw new Error("音频质检时间窗与工程没有交集");
  const tracks: AudioSliceTrackDto[] = [];
  const config = await buildExportAudioMixConfig(project, projectPath, "", "", startSec, endSec, false, tracks);
  const report = await inspectAudioMixQc(config, tracks, options);
  const audibleVideos = new Set(report.trackMetrics
    .filter((t) => t.kind === "video" && t.effective && t.effective.peakDb > -90)
    .map((t) => t.id));
  const hasOriginalAudio = new Set(project.scenes.filter((s) =>
    s.videoClips?.some((clip) => audibleVideos.has(`video:${s.id}:${clip.id}`))).map((s) => s.id));
  return {
    ...base, ...report,
    timelineIssues: base.timelineIssues.filter((i) =>
      i.code !== "voice_file_unbound" || !i.sceneId || !hasOriginalAudio.has(i.sceneId)),
  };
}
