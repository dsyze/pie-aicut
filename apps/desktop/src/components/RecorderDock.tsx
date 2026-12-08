import { useCallback, useEffect, useState } from "react";
import {
  Bookmark,
  Camera,
  CheckCircle2,
  FolderOpen,
  Mic,
  Minimize2,
  Maximize2,
  Monitor,
  Pause,
  Play,
  Puzzle,
  RefreshCw,
  Square,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import {
  isTauriRuntime,
  listenRecorderStatus,
  listenRecordingReady,
  pluginsDefaultRecordingDir,
  pluginsIpcCall,
  pluginsListInstalled,
  pluginsStart,
  pluginsStop,
  revealInExplorer,
} from "../tauri-bridge";

interface RecorderDeviceItem {
  id: string;
  name: string;
  isDefault?: boolean;
}

interface RecorderDisplayItem {
  id: string;
  name: string;
  width: number;
  height: number;
  isPrimary?: boolean;
}

interface RecorderDevicesResp {
  displays?: RecorderDisplayItem[];
  cameras?: RecorderDeviceItem[];
  microphones?: RecorderDeviceItem[];
  systemAudioDevices?: RecorderDeviceItem[];
}

interface RecorderDockProps {
  open: boolean;
  onClose: () => void;
  onOpenPluginsTab: () => void;
  onImportRecordingBundle: (bundlePath: string) => Promise<void>;
  pendingBundlePath?: string | null;
  onClearPendingBundle?: () => void;
}

function dbToPercent(db?: number): number {
  if (db == null || !Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
}

function formatRecDuration(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

export function RecorderDock({
  open,
  onClose,
  onOpenPluginsTab,
  onImportRecordingBundle,
  pendingBundlePath,
  onClearPendingBundle,
}: RecorderDockProps) {
  const { t } = useI18n();
  const [minimized, setMinimized] = useState(false);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [starting, setStarting] = useState(false);
  const [runningPort, setRunningPort] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [displays, setDisplays] = useState<RecorderDisplayItem[]>([]);
  const [cameras, setCameras] = useState<RecorderDeviceItem[]>([]);
  const [mics, setMics] = useState<RecorderDeviceItem[]>([]);
  const [sysAudio, setSysAudio] = useState<RecorderDeviceItem[]>([]);

  const [selectedDisplay, setSelectedDisplay] = useState("DISPLAY1");
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [selectedCamera, setSelectedCamera] = useState("");
  const [selectedMic, setSelectedMic] = useState("default");
  const [selectedSysAudio, setSelectedSysAudio] = useState("default");
  const [stripCursor, setStripCursor] = useState(true);
  const [outputRoot, setOutputRoot] = useState("");
  const [markerLabel, setMarkerLabel] = useState("");

  const [recState, setRecState] = useState<"idle" | "recording" | "paused" | "stopping">("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micPeakDb, setMicPeakDb] = useState(-60);
  const [sysPeakDb, setSysPeakDb] = useState(-60);
  const [eventCount, setEventCount] = useState(0);

  const [readyBundlePath, setReadyBundlePath] = useState<string | null>(null);
  const [importingBundle, setImportingBundle] = useState(false);
  const [manualBundlePath, setManualBundlePath] = useState("");

  useEffect(() => {
    if (pendingBundlePath) {
      setReadyBundlePath(pendingBundlePath);
    }
  }, [pendingBundlePath]);

  const loadDevices = useCallback(async () => {
    const res = await pluginsIpcCall<RecorderDevicesResp>("pie-recorder", "GET", "/api/devices");
    const disps = res.displays ?? [];
    const cams = res.cameras ?? [];
    const ms = res.microphones ?? [];
    const sa = res.systemAudioDevices ?? [];
    setDisplays(disps);
    setCameras(cams);
    setMics(ms);
    setSysAudio(sa);
    if (disps.length > 0) {
      setSelectedDisplay(disps.find((d) => d.isPrimary)?.id ?? disps[0]!.id);
    }
    if (cams.length > 0) {
      setSelectedCamera(cams.find((c) => c.isDefault)?.id ?? cams[0]!.id);
      setCameraEnabled(true);
    } else {
      setCameraEnabled(false);
    }
    if (ms.length > 0) {
      setSelectedMic(ms.find((m) => m.isDefault)?.id ?? ms[0]!.id);
    }
    if (sa.length > 0) {
      setSelectedSysAudio(sa.find((s) => s.isDefault)?.id ?? sa[0]!.id);
    }
  }, []);

  const ensureRecorderReady = useCallback(async () => {
    if (!isTauriRuntime()) {
      setInstalled(false);
      return;
    }
    setError(null);
    setStarting(true);
    try {
      const [list, defDir] = await Promise.all([
        pluginsListInstalled(),
        pluginsDefaultRecordingDir(),
      ]);
      setOutputRoot((prev) => prev || defDir);
      const found = list.find((p) => p.pluginId === "pie-recorder");
      if (!found || !found.entrypointExists) {
        setInstalled(false);
        setRunningPort(null);
        return;
      }
      setInstalled(true);
      const st = await pluginsStart("pie-recorder");
      setRunningPort(st.port ?? 17431);
      if (st.state === "recording" || st.state === "paused") {
        setRecState(st.state);
      } else {
        setRecState("idle");
      }
      await loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  }, [loadDevices]);

  useEffect(() => {
    if (!open) return;
    void ensureRecorderReady();
  }, [open, ensureRecorderReady]);

  useEffect(() => {
    if (!open) return;
    let disposed = false;
    let unlistenStatus: (() => void) | null = null;
    let unlistenReady: (() => void) | null = null;
    void listenRecorderStatus((payload) => {
      if (disposed || payload.pluginId !== "pie-recorder") return;
      const s = payload.status;
      if (s.state === "recording" || s.state === "paused" || s.state === "idle") {
        setRecState(s.state);
      }
      if (typeof s.elapsedSec === "number") setElapsedSec(s.elapsedSec);
      if (typeof s.micPeakDb === "number") setMicPeakDb(s.micPeakDb);
      if (typeof s.sysPeakDb === "number") setSysPeakDb(s.sysPeakDb);
      if (typeof s.eventCount === "number") setEventCount(s.eventCount);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenStatus = fn;
    });
    void listenRecordingReady((payload) => {
      if (disposed || payload.pluginId !== "pie-recorder") return;
      const bp = payload.bundle?.bundlePath || payload.bundle?.bundleDir;
      if (bp) setReadyBundlePath(bp);
      setRecState("idle");
    }).then((fn) => {
      if (disposed) fn();
      else unlistenReady = fn;
    });
    return () => {
      disposed = true;
      unlistenStatus?.();
      unlistenReady?.();
    };
  }, [open]);

  if (!open) return null;

  const handleStartRecording = async () => {
    setError(null);
    setReadyBundlePath(null);
    onClearPendingBundle?.();
    try {
      await pluginsIpcCall("pie-recorder", "POST", "/api/recording/start", {
        outputRoot: outputRoot.trim() || undefined,
        screen: {
          mode: "display",
          displayId: selectedDisplay,
          fps: 60,
          captureCursor: !stripCursor,
          codec: "h264",
          encoder: "auto",
          crfOrCqp: 18,
        },
        camera: {
          enabled: cameraEnabled && Boolean(selectedCamera),
          deviceId: selectedCamera,
          width: 1920,
          height: 1080,
          fps: 30,
          mirrored: true,
        },
        audio: {
          micDeviceId: selectedMic,
          systemAudioDeviceId: selectedSysAudio,
          sampleRate: 48000,
          codec: "aac",
          bitrateKbps: 192,
        },
        telemetry: {
          mouseMoveHz: 120,
          cursorShape: true,
          hotkeys: true,
          rawKeystrokes: false,
          activeWindow: true,
        },
        handoff: {
          notifyPieAicut: true,
          autoCreateDraft: true,
          template: "template-course-tutorial",
        },
      });
      setRecState("recording");
      setElapsedSec(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePauseResume = async () => {
    setError(null);
    try {
      if (recState === "recording") {
        await pluginsIpcCall("pie-recorder", "POST", "/api/recording/pause", {});
        setRecState("paused");
      } else if (recState === "paused") {
        await pluginsIpcCall("pie-recorder", "POST", "/api/recording/resume", {});
        setRecState("recording");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleMarker = async () => {
    setError(null);
    try {
      await pluginsIpcCall("pie-recorder", "POST", "/api/recording/marker", {
        label: markerLabel.trim() || "手动标记",
      });
      setMarkerLabel("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStopRecording = async () => {
    setError(null);
    setRecState("stopping");
    try {
      const res = await pluginsIpcCall<{ bundlePath?: string; bundleDir?: string }>(
        "pie-recorder",
        "POST",
        "/api/recording/stop",
        {},
      );
      setRecState("idle");
      const bp = res.bundlePath || res.bundleDir;
      if (bp) setReadyBundlePath(bp);
    } catch (err) {
      setRecState("recording");
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportBundle = async (path: string) => {
    if (!path.trim()) return;
    setError(null);
    setImportingBundle(true);
    try {
      await onImportRecordingBundle(path.trim());
      setReadyBundlePath(null);
      onClearPendingBundle?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingBundle(false);
    }
  };

  return (
    <div
      data-testid="recorder-dock"
      className="fixed right-5 bottom-5 z-40 w-[390px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-3xl border border-white/[0.14] bg-[#18191c]/95 text-[#e3e3e3] shadow-[0_24px_80px_rgba(0,0,0,0.75)] backdrop-blur-md"
    >
      {/* Dock Title Bar */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              recState === "recording"
                ? "animate-pulse bg-[#f28b82]"
                : recState === "paused"
                  ? "bg-[#fdd663]"
                  : runningPort
                    ? "bg-[#81c995]"
                    : "bg-[#8e918f]"
            }`}
          />
          <span className="text-xs font-semibold text-white">
            {t("Pie Recorder · 四轨采集", "Pie Recorder")}
          </span>
          {runningPort && (
            <span className="rounded-full bg-[#13291c] px-2 py-0.5 font-mono text-[10px] text-[#81c995]">
              :{runningPort}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMinimized((v) => !v)}
            className="rounded-full p-1 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
            title={minimized ? t("展开", "Expand") : t("折叠", "Minimize")}
          >
            {minimized ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              if (recState === "idle") {
                void pluginsStop("pie-recorder").catch(() => undefined);
              }
              onClose();
            }}
            className="rounded-full p-1 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
            title={t("关闭面板", "Close")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {!minimized && (
        <div className="p-4 space-y-3 text-xs">
          {error && (
            <div className="rounded-xl border border-[#f28b82]/40 bg-[#311817]/80 px-3 py-2 text-[11px] text-[#f6d6d3]">
              {error}
            </div>
          )}

          {installed === false ? (
            <div className="space-y-3 py-1">
              <p className="text-xs leading-relaxed text-[#b4b7bc]">
                {t(
                  "尚未安装官方录屏扩展 pie-recorder（基于独立 Headless libobs 进程，支持无光标录屏、独立摄像头、双音轨分离与 120Hz 交互事件采集）。",
                  "Official companion plugin pie-recorder is not installed yet.",
                )}
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPluginsTab();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#a8c7fa] py-2 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
              >
                <Puzzle className="h-3.5 w-3.5" />
                {t("前往「插件」安装或导入离线包", "Open Plugins Hub to Install")}
              </button>

              {isTauriRuntime() && (
                <div className="border-t border-white/[0.08] pt-2.5 space-y-1.5">
                  <div className="text-[11px] text-[#8e918f]">
                    {t("或者直接导入已有录制包目录 / bundle.json：", "Or import an existing recording bundle.json:")}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={manualBundlePath}
                      onChange={(e) => setManualBundlePath(e.target.value)}
                      placeholder="D:/videos/rec-01/bundle.json"
                      className="flex-1 rounded-lg border border-white/[0.1] bg-[#131314] px-2.5 py-1 font-mono text-[11px] text-white"
                    />
                    <button
                      type="button"
                      disabled={!manualBundlePath.trim() || importingBundle}
                      onClick={() => void handleImportBundle(manualBundlePath)}
                      className="rounded-lg bg-[#282a2c] px-2.5 py-1 text-[11px] text-[#e3e3e3] hover:bg-[#333639] disabled:opacity-50"
                    >
                      {t("导入", "Import")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : starting ? (
            <div className="flex items-center justify-center gap-2 py-6 text-[#9aa0a6]">
              <RefreshCw className="h-4 w-4 animate-spin text-[#a8c7fa]" />
              <span>{t("正在启动 pie-recorder 采集伴侣...", "Starting pie-recorder...")}</span>
            </div>
          ) : readyBundlePath ? (
            <div className="rounded-2xl border border-[#81c995]/35 bg-[#13291c]/70 p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-[#81c995] font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{t("四轨录制已完成并拆封就绪", "Recording bundle ready")}</span>
              </div>
              <div className="truncate font-mono text-[11px] text-[#a8dab5]">{readyBundlePath}</div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={importingBundle}
                  onClick={() => void handleImportBundle(readyBundlePath)}
                  className="flex-1 rounded-xl bg-[#81c995] py-2 text-xs font-semibold text-[#0b2314] transition hover:brightness-105 disabled:opacity-60"
                >
                  {importingBundle
                    ? t("正在生成多轨工程...", "Generating Project...")
                    : t("一键导入粗剪工程", "Import & Rough Cut")}
                </button>
                <button
                  type="button"
                  onClick={() => void revealInExplorer(readyBundlePath)}
                  className="rounded-xl border border-white/[0.15] bg-black/30 px-2.5 py-2 text-[#e3e3e3] hover:bg-black/45"
                  title={t("打开录制目录", "Reveal Folder")}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : recState === "recording" || recState === "paused" || recState === "stopping" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-2xl bg-[#131314] px-3.5 py-2.5">
                <div>
                  <div className="text-[10px] text-[#9aa0a6]">
                    {recState === "paused"
                      ? t("已暂停", "Paused")
                      : recState === "stopping"
                        ? t("正在零重编码拆封...", "Remuxing MP4/M4A...")
                        : t("正在四轨同步采集", "Recording 4 Tracks")}
                  </div>
                  <div className="font-mono text-lg font-semibold text-white">
                    {formatRecDuration(elapsedSec)}
                  </div>
                </div>
                <div className="text-right font-mono text-[10px] text-[#8e918f]">
                  <div>{eventCount} events</div>
                  <div>{stripCursor ? "Cursorless" : "System Cursor"}</div>
                </div>
              </div>

              {/* Dual Audio Meters */}
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Mic className="h-3.5 w-3.5 shrink-0 text-[#a8c7fa]" />
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#131314]">
                    <div
                      className="h-full rounded-full bg-[#81c995] transition-[width] duration-75"
                      style={{ width: `${dbToPercent(micPeakDb)}%` }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono text-[10px] text-[#9aa0a6]">
                    {Math.round(micPeakDb)}dB
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Volume2 className="h-3.5 w-3.5 shrink-0 text-[#d7aefb]" />
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#131314]">
                    <div
                      className="h-full rounded-full bg-[#a8c7fa] transition-[width] duration-75"
                      style={{ width: `${dbToPercent(sysPeakDb)}%` }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono text-[10px] text-[#9aa0a6]">
                    {Math.round(sysPeakDb)}dB
                  </span>
                </div>
              </div>

              {/* Marker input */}
              <div className="flex gap-1.5">
                <input
                  value={markerLabel}
                  onChange={(e) => setMarkerLabel(e.target.value)}
                  placeholder={t("章节 / NG 标记内容（可选）", "Marker note (optional)")}
                  className="flex-1 rounded-xl border border-white/[0.1] bg-[#131314] px-2.5 py-1.5 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleMarker()}
                  className="inline-flex items-center gap-1 rounded-xl border border-white/[0.12] bg-[#242628] px-3 py-1.5 text-xs text-[#fdd663] hover:bg-[#2f3134]"
                >
                  <Bookmark className="h-3.5 w-3.5" />
                  {t("打点", "Mark")}
                </button>
              </div>

              {/* Recording Controls */}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={recState === "stopping"}
                  onClick={() => void handlePauseResume()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#242628] py-2 text-xs font-medium text-white hover:bg-[#303236]"
                >
                  {recState === "paused" ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                  {recState === "paused" ? t("继续", "Resume") : t("暂停", "Pause")}
                </button>
                <button
                  type="button"
                  disabled={recState === "stopping"}
                  onClick={() => void handleStopRecording()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#f28b82] py-2 text-xs font-semibold text-[#3c0907] hover:brightness-105 disabled:opacity-60"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  {t("停止并拆封", "Stop & Finish")}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-[1fr_auto] gap-2 items-center">
                <label className="flex items-center gap-1.5 text-[11px] text-[#9aa0a6]">
                  <Monitor className="h-3.5 w-3.5 text-[#a8c7fa]" />
                  <select
                    value={selectedDisplay}
                    onChange={(e) => setSelectedDisplay(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.1] bg-[#131314] px-2.5 py-1.5 text-xs text-white"
                  >
                    {displays.length === 0 ? (
                      <option value="DISPLAY1">Primary Display</option>
                    ) : (
                      displays.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.width}×{d.height})
                        </option>
                      ))
                    )}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => void loadDevices()}
                  title={t("刷新设备列表", "Refresh devices")}
                  className="rounded-xl border border-white/[0.1] bg-[#131314] p-1.5 text-[#9aa0a6] hover:text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#c4c7c5]">
                  <input
                    type="checkbox"
                    checked={cameraEnabled}
                    disabled={cameras.length === 0}
                    onChange={(e) => setCameraEnabled(e.target.checked)}
                  />
                  <Camera className="h-3.5 w-3.5 text-[#d7aefb]" />
                </label>
                <select
                  value={selectedCamera}
                  disabled={!cameraEnabled || cameras.length === 0}
                  onChange={(e) => setSelectedCamera(e.target.value)}
                  className="flex-1 rounded-xl border border-white/[0.1] bg-[#131314] px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
                >
                  {cameras.length === 0 ? (
                    <option value="">{t("未检测到摄像头", "No camera detected")}</option>
                  ) : (
                    cameras.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))
                  )}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-1.5">
                  <Mic className="h-3.5 w-3.5 shrink-0 text-[#81c995]" />
                  <select
                    value={selectedMic}
                    onChange={(e) => setSelectedMic(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.1] bg-[#131314] px-2 py-1.5 text-[11px] text-white"
                  >
                    {mics.length === 0 ? (
                      <option value="default">{t("默认麦克风", "Default Mic")}</option>
                    ) : (
                      mics.map((m) => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))
                    )}
                  </select>
                </label>
                <label className="flex items-center gap-1.5">
                  <Volume2 className="h-3.5 w-3.5 shrink-0 text-[#a8c7fa]" />
                  <select
                    value={selectedSysAudio}
                    onChange={(e) => setSelectedSysAudio(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.1] bg-[#131314] px-2 py-1.5 text-[11px] text-white"
                  >
                    {sysAudio.length === 0 ? (
                      <option value="default">{t("默认系统音频", "System Audio")}</option>
                    ) : (
                      sysAudio.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))
                    )}
                  </select>
                </label>
              </div>

              <label className="flex items-center gap-2 text-[11px] text-[#c4c7c5]">
                <input
                  type="checkbox"
                  checked={stripCursor}
                  onChange={(e) => setStripCursor(e.target.checked)}
                />
                <span>{t("录屏剥离系统原生光标（供 Pie AICut 4K 矢量重绘）", "Capture cursorless screen for 4K vector cursor")}</span>
              </label>

              <input
                value={outputRoot}
                onChange={(e) => setOutputRoot(e.target.value)}
                placeholder={t("录制输出目录", "Output directory")}
                className="w-full rounded-xl border border-white/[0.08] bg-[#131314] px-2.5 py-1.5 font-mono text-[11px] text-[#9aa0a6] focus:text-white"
              />

              <button
                type="button"
                data-testid="btn-recorder-start"
                onClick={() => void handleStartRecording()}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#ea4335] to-[#f28b82] py-2 text-xs font-semibold text-white shadow-lg transition hover:brightness-110"
              >
                <Video className="h-3.5 w-3.5" />
                {t("开始四轨同步录制", "Start 4-Track Recording")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
