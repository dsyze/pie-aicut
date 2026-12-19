import { useEffect, useRef } from "react";
import { MapPieEngine, type GeoJsonFeatureCollection, type WaterGeoPack } from "@mappie/engine";
import { computeProjectTimeline, MappieProjectSchema, type MappieProject } from "@mappie/schema";
import { listInstalledAssets } from "../editor/asset-manager";
import {
  buildExportAudioMixConfig,
  createProjectMediaResolver,
  hasProjectMediaClips,
  loadAsiaWaterPack,
  loadSouthChinaSeaInset,
  resolveProjectAudioTracksWithSfx,
  resolveProjectLocalPath,
} from "../editor/export-pipeline";
import { syncInstalledFontFaces } from "../editor/font-loader";
import type { RegionBox } from "../editor/review-notes";
import {
  assetsReadMotionBundle,
  cancelExportSession,
  checkMediaFilesExist,
  finishExportSession,
  getBridgeInfo,
  inspectProbeMedia,
  inspectRenderAudioClip,
  isTauriRuntime,
  mixAudioAndMux,
  postExportFrame,
  postExportRepeat,
  signalExportFinish,
  startExportSession,
  tauriCompleteExport,
  tauriFailExport,
  tauriGetTask,
  tauriListenRenderWorkerCancel,
  tauriListenRenderWorkerExport,
  tauriListenRenderWorkerInspect,
  tauriRenderWorkerInspectRespond,
  tauriRenderWorkerReady,
  tauriReportExportProgress,
  type ExportWorkerDispatchPayloadDto,
  type RenderWorkerInspectRequestDto,
} from "../tauri-bridge";

/**
 * Dedicated off-screen background Render Worker WebView (`?mode=render-worker&workerId=...`).
 *
 * Owns an isolated `MapPieEngine` + WebGPU context so batch exports and external-project
 * AI visual inspections run completely independently from the main Studio editor window.
 */
export function RenderWorkerView() {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const workerId = params.get("workerId") || "render-worker-1";
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    const cancelFlags = new Map<string, boolean>();
    const activeSessionByJob = new Map<string, string>();
    let bridgeUrl = "http://127.0.0.1:17420";
    let loadedProjectSig = "";
    let inspectQueue: Promise<void> = Promise.resolve();

    const engine = new MapPieEngine();
    engine.setVideoProbeFps(async (file, url) => {
      try {
        const mediaUrl = new URL(url, location.href);
        const diskPath =
          mediaUrl.pathname === "/api/media/file" ? mediaUrl.searchParams.get("path") : null;
        const info = await inspectProbeMedia(diskPath ?? file);
        if (info.fps && info.nominalFps && Math.abs(info.fps - info.nominalFps) > 1e-6) {
          return undefined;
        }
        return typeof info.fps === "number" && info.fps > 0 ? info.fps : undefined;
      } catch {
        return undefined;
      }
    });
    engine.setCustomMotionLoader(assetsReadMotionBundle);

    const loadSnapshotIntoWorker = async (
      project: MappieProject,
      territoriesGeojson: GeoJsonFeatureCollection | null,
      projectFilePath?: string,
      mediaBaseUrl?: string,
      forceReload = false,
    ) => {
      const fingerprints = new Map<string, string>();
      const localScene3dPaths: string[] = [];
      const pushScene3dDisk = (raw?: string) => {
        if (!raw) return;
        const t = raw.trim();
        if (!t || /^(builtin:|https?:|blob:|data:|asset:\/\/)/i.test(t) || /^\/(examples|geodata|asset-store)\//i.test(t)) return;
        localScene3dPaths.push(resolveProjectLocalPath(t, projectFilePath));
      };
      for (const sc of project.scenes) {
        for (const s3 of sc.scene3dClips ?? []) {
          pushScene3dDisk(s3.script);
          pushScene3dDisk(s3.modelFile);
          for (const a of Object.values(s3.assets ?? {})) pushScene3dDisk(a);
        }
      }
      if (localScene3dPaths.length > 0) {
        try {
          const checked = await checkMediaFilesExist(Array.from(new Set(localScene3dPaths)));
          for (const item of checked) {
            const normKey = (item.raw || item.resolvedPath || "").replace(/\\/g, "/");
            if (normKey && item.exists && item.mtimeMs != null) {
              fingerprints.set(normKey, `${item.mtimeMs}-${item.sizeBytes ?? 0}`);
            }
          }
        } catch {
          // best effort
        }
      }
      const fpSig = Array.from(fingerprints.entries()).sort().map(([k, v]) => `${k}=${v}`).join(";");
      const sig = `${projectFilePath ?? ""}::${fpSig}::${JSON.stringify(project)}`;
      const resolver = createProjectMediaResolver({
        projectFilePath,
        mediaBaseUrl: mediaBaseUrl ?? "",
        bridgeUrl,
        fingerprints,
      });
      await syncInstalledFontFaces(await listInstalledAssets()).catch(() => []);
      if (!forceReload && sig === loadedProjectSig) {
        if (project.media.length > 0 || hasProjectMediaClips(project)) {
          await engine.preloadProjectMedia(project, resolver);
        }
        return resolver;
      }
      const mapEnabled = project.map.enabled !== false;
      let waterGeo: WaterGeoPack | null = null;
      if (mapEnabled) {
        const [wg, insetData] = await Promise.all([loadAsiaWaterPack(), loadSouthChinaSeaInset()]);
        waterGeo = wg;
        engine.setInsetData(insetData);
      } else {
        engine.setInsetData(null);
      }
      await engine.loadProject(project, territoriesGeojson, {
        isTauri: isTauriRuntime(),
        resolveFileUrl: resolver,
        gridWidth: 384,
        gridHeight: 256,
        zoom: 5,
        waterGeo,
      });
      if (project.media.length > 0 || hasProjectMediaClips(project)) {
        await engine.preloadProjectMedia(project, resolver);
      }
      loadedProjectSig = sig;
      return resolver;
    };

    const handleExportJob = async (dispatch: ExportWorkerDispatchPayloadDto) => {
      if (dispatch.workerId !== workerId) return;
      const { jobId, request, attempt } = dispatch;
      const key = `${jobId}/${attempt}`;
      cancelFlags.set(key, false);
      const startedAtMs = Date.now();
      let sessionId: string | undefined;

      try {
        // A cancellation can predate registration of this window's listeners.
        const current = await tauriGetTask(jobId, true);
        if (current?.attempt !== attempt || current.status !== "running") return;
        if (current.cancelledBy || cancelFlags.get(key)) {
          await tauriFailExport(jobId, "cancelled", true, attempt);
          return;
        }
        const curProj = MappieProjectSchema.parse(request.projectSnapshot);
        const projFilePath = request.projectFilePath ?? undefined;
        const territories = (request.territoriesGeojson ?? null) as GeoJsonFeatureCollection | null;

        await tauriReportExportProgress({
          jobId,
          attempt,
          status: "running",
          stage: "preparing",
          percent: 0,
          message: "正在加载工程与素材…",
        });

        const resolver = await loadSnapshotIntoWorker(
          curProj,
          territories,
          projFilePath,
          request.mediaBaseUrl ?? "",
          true,
        );

        // Retry unopened video files once before failing cleanly (same contract as Studio)
        const findUnopenedVideos = async (): Promise<string[]> => {
          const failed = engine
            .getFailedVideoFiles()
            .map((f) => resolveProjectLocalPath(f, projFilePath));
          if (failed.length === 0) return [];
          return (await checkMediaFilesExist(failed))
            .filter((item) => item.exists)
            .map((item) => item.raw);
        };
        if ((await findUnopenedVideos()).length > 0) {
          await engine.preloadProjectMedia(curProj, resolver);
          const unopened = await findUnopenedVideos();
          if (unopened.length > 0) {
            throw new Error(`以下视频素材打不开，无法导出：${unopened.join("、")}`);
          }
        }

        if (cancelFlags.get(key)) {
          await tauriFailExport(jobId, "cancelled", true, attempt);
          return;
        }

        const tw = request.width;
        const th = request.height;
        const fps = request.fps;
        const targetAspect: "16:9" | "9:16" = request.aspect === "9:16" ? "9:16" : "16:9";
        const s0 = request.startSec;
        const s1 = request.endSec;
        const withAudio = request.withAudio !== false;
        const finalOutPath = request.outputPath;
        const videoStageOutPath = withAudio
          ? finalOutPath.replace(/\.mp4$/i, ".video-tmp.mp4")
          : finalOutPath;

        const session = await startExportSession({
          width: tw,
          height: th,
          fps,
          totalFrames: request.totalFrames,
          outPath: videoStageOutPath,
          encoder: request.encoder ?? undefined,
          quality: request.quality ?? undefined,
          fastPreview: false,
        });
        sessionId = session.sessionId;
        if (sessionId) {
          activeSessionByJob.set(key, sessionId);
        }

        await tauriReportExportProgress({
          jobId,
          attempt,
          sessionId,
          status: "running",
          stage: "rendering",
          percent: 0,
          renderedFrames: 0,
          totalFrames: request.totalFrames,
          encoder: session.encoder,
          message: `正在后台渲染 (${session.encoder})…`,
        });

        let lastReportMs = 0;
        const reportRenderProgress = (doneFrames: number, total: number) => {
          const now = Date.now();
          if (now - lastReportMs < 200 && doneFrames < total) return;
          lastReportMs = now;
          const elapsed = Math.max(0.01, (now - startedAtMs) / 1000);
          const rate = doneFrames / elapsed;
          const remaining = Math.max(0, total - doneFrames);
          const renderWeight = withAudio ? 92 : 100;
          const percent = Math.min(
            renderWeight,
            Math.floor((doneFrames / Math.max(1, total)) * renderWeight),
          );
          const etaSec = rate > 0.1 ? Math.ceil(remaining / rate) : null;
          void tauriReportExportProgress({
            jobId,
            attempt,
            status: "running",
            stage: "rendering",
            renderedFrames: doneFrames,
            totalFrames: total,
            percent,
            etaSec,
            encoder: session.encoder,
          });
        };

        const streamRes = await engine.streamRenderFramesAsync(s0, s1, {
          fps,
          width: tw,
          height: th,
          aspect: targetAspect,
          exactVideoFrames: true,
          shouldCancel: () => Boolean(cancelFlags.get(key)),
          onFrame: async (rgba, frameIdx, total) => {
            await postExportFrame(session, rgba);
            reportRenderProgress(frameIdx + 1, total);
          },
          onRepeatFrames: async (count, lastFrameIdx, total) => {
            await postExportRepeat(session, count);
            reportRenderProgress(lastFrameIdx + 1, total);
          },
        });

        if (streamRes.cancelled || cancelFlags.get(key)) {
          await cancelExportSession(sessionId).catch(() => {});
          await tauriFailExport(jobId, "cancelled", true, attempt);
          return;
        }

        await signalExportFinish(session);
        const finished = await finishExportSession(sessionId);
        activeSessionByJob.delete(key);
        sessionId = undefined;

        if (withAudio) {
          await tauriReportExportProgress({
            jobId,
            attempt,
            status: "muxing",
            stage: "muxing-audio",
            percent: 94,
            etaSec: null,
            message: "正在 EBU R128 混音封装…",
          });
          const mixCfg = await buildExportAudioMixConfig(
            curProj,
            projFilePath,
            finished.outPath,
            finalOutPath,
            s0,
            s1,
            Boolean(request.alsoExportNoBgm),
          );
          if (cancelFlags.get(key)) {
            await tauriFailExport(jobId, "cancelled", true, attempt);
            return;
          }
          const mixRes = await mixAudioAndMux(mixCfg);
          await tauriCompleteExport({
            jobId,
            attempt,
            outputPath: mixRes.outPath,
            outNoBgmPath: mixRes.outNoBgmPath ?? null,
            bytes: mixRes.bytes,
            integratedLufs: Number(mixRes.integratedLufs.toFixed(2)),
            truePeakDb: Number(mixRes.truePeakDb.toFixed(2)),
            renderedFrames: finished.framesWritten,
            encoder: session.encoder,
            perf: streamRes.perf as unknown as Record<string, unknown>,
          });
        } else {
          await tauriCompleteExport({
            jobId,
            attempt,
            outputPath: finished.outPath,
            outNoBgmPath: null,
            bytes: finished.bytes,
            renderedFrames: finished.framesWritten,
            encoder: session.encoder,
            perf: streamRes.perf as unknown as Record<string, unknown>,
          });
        }
      } catch (err) {
        if (sessionId) {
          await cancelExportSession(sessionId).catch(() => {});
        }
        const wasCancelled = Boolean(cancelFlags.get(key));
        await tauriFailExport(jobId, wasCancelled ? "cancelled" : String(err), wasCancelled, attempt);
      } finally {
        activeSessionByJob.delete(key);
        cancelFlags.delete(key);
      }
    };

    const handleInspectJob = async (req: RenderWorkerInspectRequestDto) => {
      if (req.workerId !== workerId) return;
      const run = async () => {
        try {
          const p = req.payload ?? {};
          const curProj = MappieProjectSchema.parse(p.projectSnapshot);
          const territories = (p.territoriesGeojson ?? null) as GeoJsonFeatureCollection | null;
          const projFilePath =
            typeof p.projectFilePath === "string" ? p.projectFilePath : undefined;
          const mediaBaseUrl = typeof p.mediaBaseUrl === "string" ? p.mediaBaseUrl : "";

          await loadSnapshotIntoWorker(curProj, territories, projFilePath, mediaBaseUrl, false);

          if (req.command === "render_frame_at") {
            const timeSec = typeof p.timeSec === "number" ? p.timeSec : 0;
            const aspect: "16:9" | "9:16" =
              p.aspect === "9:16"
                ? "9:16"
                : p.aspect === "16:9"
                  ? "16:9"
                  : curProj.meta.aspect === "9:16"
                    ? "9:16"
                    : "16:9";
            const width = typeof p.width === "number" ? p.width : 1280;
            const highlightBox = p.highlightBox as RegionBox | undefined;
            const highlightLabel =
              typeof p.highlightLabel === "string" ? p.highlightLabel : undefined;
            const showCollisions = Boolean(p.showCollisions);
            const data = await engine.captureFrameForAgentAsync(timeSec, {
              aspect,
              width,
              highlightBox,
              highlightLabel,
              showCollisions,
            });
            await tauriRenderWorkerInspectRespond({ requestId: req.requestId, ok: true, data });
            return;
          }

          if (req.command === "render_strip") {
            const startSec = typeof p.startSec === "number" ? p.startSec : 0;
            const endSec = typeof p.endSec === "number" ? p.endSec : startSec + 10;
            const count = typeof p.count === "number" ? p.count : 4;
            const aspect: "16:9" | "9:16" =
              p.aspect === "9:16"
                ? "9:16"
                : p.aspect === "16:9"
                  ? "16:9"
                  : curProj.meta.aspect === "9:16"
                    ? "9:16"
                    : "16:9";
            const data = await engine.captureStoryboardStripAsync(startSec, endSec, count, aspect);
            await tauriRenderWorkerInspectRespond({ requestId: req.requestId, ok: true, data });
            return;
          }

          if (req.command === "layout_dump") {
            const timeSec = typeof p.timeSec === "number" ? p.timeSec : 0;
            const aspect: "16:9" | "9:16" =
              p.aspect === "9:16"
                ? "9:16"
                : p.aspect === "16:9"
                  ? "16:9"
                  : curProj.meta.aspect === "9:16"
                    ? "9:16"
                    : "16:9";
            const width = typeof p.width === "number" ? p.width : 1920;
            const data = await engine.inspectLayoutAtAsync(timeSec, { aspect, width });
            await tauriRenderWorkerInspectRespond({ requestId: req.requestId, ok: true, data });
            return;
          }

          if (req.command === "render_preview_clip") {
            const tl = computeProjectTimeline(curProj);
            const safeFps = Math.max(5, Math.min(30, Math.round(Number(p.fps ?? 15))));
            const targetAspect: "16:9" | "9:16" =
              p.aspect === "9:16"
                ? "9:16"
                : p.aspect === "16:9"
                  ? "16:9"
                  : curProj.meta.aspect === "9:16"
                    ? "9:16"
                    : "16:9";
            const rawW = Math.max(320, Math.min(1280, Math.round(Number(p.width ?? 960))));
            const makeEven = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
            const tw = makeEven(targetAspect === "9:16" ? Math.round((rawW * 9) / 16) : rawW);
            const th = makeEven(targetAspect === "9:16" ? rawW : Math.round((rawW * 9) / 16));
            const s0 = Math.max(0, Math.min(tl.totalDurationSec, Number(p.startSec ?? 0)));
            const s1 = Math.max(
              s0 + 0.25,
              Math.min(tl.totalDurationSec, Math.min(s0 + 15, Number(p.endSec ?? s0 + 3))),
            );
            const durationSec = Number((s1 - s0).toFixed(3));
            const totalFrames = Math.max(2, Math.round(durationSec * safeFps));

            let audioWavPath: string | undefined;
            let hasSourceAudio = false;
            if (p.withAudio !== false) {
              const tracks = await resolveProjectAudioTracksWithSfx(curProj, projFilePath, {
                startSec: s0,
                endSec: s1,
              });
              const audioSlice = await inspectRenderAudioClip(tracks, s0, s1, 24000);
              audioWavPath = audioSlice.filePath;
              hasSourceAudio = audioSlice.hasSourceAudio;
            }

            const session = await startExportSession({
              width: tw,
              height: th,
              fps: safeFps,
              totalFrames,
              outPath: "",
              audioPath: audioWavPath,
              fastPreview: true,
            });
            try {
              await engine.streamRenderFramesAsync(s0, s1, {
                fps: safeFps,
                width: tw,
                height: th,
                aspect: targetAspect,
                onFrame: (rgba) => postExportFrame(session, rgba),
                onRepeatFrames: (count) => postExportRepeat(session, count),
              });
              await signalExportFinish(session);
              const finished = await finishExportSession(session.sessionId);
              await tauriRenderWorkerInspectRespond({
                requestId: req.requestId,
                ok: true,
                data: {
                  filePath: finished.outPath,
                  mimeType: "video/mp4",
                  width: tw,
                  height: th,
                  fps: safeFps,
                  frameCount: finished.framesWritten,
                  durationSec: finished.durationSec,
                  hasAudio: true,
                  hasSourceAudio,
                  bytes: finished.bytes,
                  startSec: Number(s0.toFixed(3)),
                  endSec: Number(s1.toFixed(3)),
                  encoder: session.encoder,
                },
              });
            } catch (err) {
              await cancelExportSession(session.sessionId).catch(() => {});
              throw err;
            }
            return;
          }

          throw new Error(`Unsupported render worker inspect command: ${req.command}`);
        } catch (err) {
          await tauriRenderWorkerInspectRespond({
            requestId: req.requestId,
            ok: false,
            data: null,
            error: String(err),
          });
        }
      };

      inspectQueue = inspectQueue.then(run, run);
    };

    const unlisteners: Array<() => void> = [];
    void (async () => {
      try {
        const info = await getBridgeInfo();
        if (info?.url) bridgeUrl = info.url;
      } catch {
        // default 127.0.0.1:17420
      }

      await engine.init(container, 640, 360);
      if (disposed) {
        engine.dispose();
        return;
      }

      unlisteners.push(
        await tauriListenRenderWorkerExport((dispatch) => {
          void handleExportJob(dispatch);
        }),
      );
      unlisteners.push(
        await tauriListenRenderWorkerCancel(async ({ jobId, workerId: targetWid }) => {
          if (targetWid !== workerId) return;
          const current = await tauriGetTask(jobId, true).catch(() => null);
          if (!current?.cancelledBy) return;
          const key = `${jobId}/${current.attempt}`;
          if (!cancelFlags.has(key)) return;
          cancelFlags.set(key, true);
          const sessId = activeSessionByJob.get(key);
          if (sessId) {
            void cancelExportSession(sessId).catch(() => {});
          }
        }),
      );
      unlisteners.push(
        await tauriListenRenderWorkerInspect((req) => {
          void handleInspectJob(req);
        }),
      );

      if (!disposed) {
        await tauriRenderWorkerReady(workerId);
      }
    })();

    return () => {
      disposed = true;
      for (const un of unlisteners) un();
      engine.dispose();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        width: 640,
        height: 360,
        opacity: 0.01,
        pointerEvents: "none",
        overflow: "hidden",
      }}
    />
  );
}
