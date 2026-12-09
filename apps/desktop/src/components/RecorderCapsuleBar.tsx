import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Bookmark,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  ChevronUp,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FolderOpen,
  GripVertical,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Settings,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import {
  isTauriRuntime,
  listenRecorderHotkey,
  listenRecorderStatus,
  listenRecordingReady,
  pickDirectory,
  pluginsDefaultRecordingDir,
  pluginsIpcCall,
  pluginsListInstalled,
  pluginsStart,
  recorderBarClose,
  recorderBarMinimizeMain,
  recorderBarOpenPlugins,
  recorderBarRequestImport,
  recorderBarResize,
  recorderBarRestoreMain,
  revealInExplorer,
} from "../tauri-bridge";

export interface RecorderDeviceItem {
  id: string;
  name: string;
  isDefault?: boolean;
}

export interface RecorderDisplayItem {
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

export type ActivePopover = "display" | "camera" | "mic" | "sysAudio" | "settings" | null;
export type CapsulePhase = "booting" | "uninstalled" | "idle" | "countdown" | "recording" | "paused" | "stopping" | "ready";

export interface RecorderPrefs {
  countdownEnabled: boolean;
  autoMinimizeMain: boolean;
  stripCursor: boolean;
  fps: 30 | 60;
  cameraEnabled: boolean;
  micEnabled: boolean;
  sysAudioEnabled: boolean;
  cameraMirrored: boolean;
  outputRoot: string;
}

const PREFS_STORAGE_KEY = "pie-aicut.recorder-prefs.v1";

const DEFAULT_PREFS: RecorderPrefs = {
  countdownEnabled: true,
  autoMinimizeMain: true,
  stripCursor: true,
  fps: 60,
  cameraEnabled: true,
  micEnabled: true,
  sysAudioEnabled: true,
  cameraMirrored: true,
  outputRoot: "",
};

function loadSavedPrefs(): RecorderPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<RecorderPrefs>;
    return {
      countdownEnabled: typeof parsed.countdownEnabled === "boolean" ? parsed.countdownEnabled : DEFAULT_PREFS.countdownEnabled,
      autoMinimizeMain: typeof parsed.autoMinimizeMain === "boolean" ? parsed.autoMinimizeMain : DEFAULT_PREFS.autoMinimizeMain,
      stripCursor: typeof parsed.stripCursor === "boolean" ? parsed.stripCursor : DEFAULT_PREFS.stripCursor,
      fps: parsed.fps === 30 ? 30 : 60,
      cameraEnabled: typeof parsed.cameraEnabled === "boolean" ? parsed.cameraEnabled : DEFAULT_PREFS.cameraEnabled,
      micEnabled: typeof parsed.micEnabled === "boolean" ? parsed.micEnabled : DEFAULT_PREFS.micEnabled,
      sysAudioEnabled: typeof parsed.sysAudioEnabled === "boolean" ? parsed.sysAudioEnabled : DEFAULT_PREFS.sysAudioEnabled,
      cameraMirrored: typeof parsed.cameraMirrored === "boolean" ? parsed.cameraMirrored : DEFAULT_PREFS.cameraMirrored,
      outputRoot: typeof parsed.outputRoot === "string" ? parsed.outputRoot : "",
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: RecorderPrefs): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function dbToPercent(db?: number): number {
  if (db == null || !Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
}

export function formatCapsuleTimer(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function shortenDeviceName(name: string, maxLen = 22): string {
  const clean = name.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function computeCapsuleWindowSize(
  phase: CapsulePhase,
  popover: ActivePopover,
  hasError: boolean,
  showCameraPreview = false,
): { width: number; height: number } {
  const errExtra = hasError ? 44 : 0;
  if (phase === "booting") return { width: 420, height: 80 + errExtra };
  if (phase === "uninstalled") return { width: 460, height: 84 + errExtra };
  if (phase === "countdown") return { width: 356, height: 84 };
  if (phase === "recording" || phase === "paused" || phase === "stopping") {
    return { width: 492, height: 78 + errExtra };
  }
  if (phase === "ready") return { width: 496, height: 158 + errExtra };
  // Idle capsule
  if (popover === "settings") return { width: 668, height: 424 };
  if (popover) return { width: 668, height: 324 };
  if (showCameraPreview) return { width: 668, height: 226 + errExtra };
  return { width: 668, height: 84 + errExtra };
}

export function buildRecordingStartPayload(args: {
  outputRoot: string;
  selectedDisplay: string;
  cameraEnabled: boolean;
  selectedCamera: string;
  micEnabled: boolean;
  selectedMic: string;
  sysAudioEnabled: boolean;
  selectedSysAudio: string;
  stripCursor: boolean;
  cameraMirrored: boolean;
  fps: 30 | 60;
}): Record<string, unknown> {
  return {
    outputRoot: args.outputRoot.trim() || undefined,
    screen: {
      mode: "display",
      displayId: args.selectedDisplay || "DISPLAY1",
      fps: args.fps,
      captureCursor: !args.stripCursor,
      codec: "h264",
      encoder: "auto",
      crfOrCqp: 18,
    },
    camera: {
      enabled: args.cameraEnabled && Boolean(args.selectedCamera),
      deviceId: args.cameraEnabled ? args.selectedCamera : "",
      width: 1920,
      height: 1080,
      fps: 30,
      mirrored: args.cameraMirrored,
    },
    audio: {
      micDeviceId: args.micEnabled ? args.selectedMic || "default" : "none",
      systemAudioDeviceId: args.sysAudioEnabled ? args.selectedSysAudio || "default" : "none",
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
  };
}

function MiniAudioBars({ levelPct, active, colorClass }: { levelPct: number; active: boolean; colorClass: string }) {
  const thresholds = [12, 34, 60, 82];
  return (
    <span className="inline-flex h-3 items-end gap-[2px]" aria-hidden="true">
      {thresholds.map((th, idx) => {
        const lit = active && levelPct >= th;
        const hPx = 4 + idx * 2;
        return (
          <span
            key={th}
            style={{ height: `${hPx}px` }}
            className={`w-[2.5px] rounded-full transition-colors duration-75 ${
              lit ? colorClass : "bg-white/15"
            }`}
          />
        );
      })}
    </span>
  );
}

export function RecorderCapsuleBar() {
  const { t } = useI18n();
  const [prefs, setPrefs] = useState<RecorderPrefs>(() => loadSavedPrefs());
  const [phase, setPhase] = useState<CapsulePhase>("booting");
  const [popover, setPopover] = useState<ActivePopover>(null);
  const [error, setError] = useState<string | null>(null);

  const [displays, setDisplays] = useState<RecorderDisplayItem[]>([]);
  const [cameras, setCameras] = useState<RecorderDeviceItem[]>([]);
  const [mics, setMics] = useState<RecorderDeviceItem[]>([]);
  const [sysAudio, setSysAudio] = useState<RecorderDeviceItem[]>([]);

  const [selectedDisplay, setSelectedDisplay] = useState("DISPLAY1");
  const [selectedCamera, setSelectedCamera] = useState("");
  const [selectedMic, setSelectedMic] = useState("default");
  const [selectedSysAudio, setSelectedSysAudio] = useState("default");
  const [refreshingDevices, setRefreshingDevices] = useState(false);

  const cameraEnabled = prefs.cameraEnabled && cameras.length > 0;
  const setCameraEnabled = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setPrefs((prev) => {
        const val = typeof next === "function" ? next(prev.cameraEnabled) : next;
        const updated = { ...prev, cameraEnabled: val };
        savePrefs(updated);
        return updated;
      });
    },
    [],
  );

  const handleDragMouseDown = useCallback((e: ReactMouseEvent) => {
    if (e.button !== 0 || !isTauriRuntime()) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, select, textarea, a, label")) return;
    e.preventDefault();
    void getCurrentWindow().startDragging().catch(() => undefined);
  }, []);

  const [countdownNum, setCountdownNum] = useState(3);
  const countdownTimerRef = useRef<number | null>(null);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [micPeakDb, setMicPeakDb] = useState(-60);
  const [sysPeakDb, setSysPeakDb] = useState(-60);
  const [markerCount, setMarkerCount] = useState(0);
  const [markerFlash, setMarkerFlash] = useState(false);
  const markerFlashTimerRef = useRef<number | null>(null);

  const [previewMicLevelPct, setPreviewMicLevelPct] = useState(0);
  const previewCleanupRef = useRef<(() => void) | null>(null);

  const [cameraPreviewCollapsed, setCameraPreviewCollapsed] = useState(false);
  const [cameraPreviewReady, setCameraPreviewReady] = useState(false);
  const [cameraPreviewError, setCameraPreviewError] = useState<string | null>(null);
  const camVideoRef = useRef<HTMLVideoElement | null>(null);
  const camPreviewCleanupRef = useRef<(() => void) | null>(null);

  const [readyBundlePath, setReadyBundlePath] = useState<string | null>(null);
  const [finalDurationSec, setFinalDurationSec] = useState(0);

  const cameraPreviewStreamActive = phase === "idle" && cameraEnabled && !cameraPreviewCollapsed;
  const showCameraPreview = cameraPreviewStreamActive && !popover;

  const updatePrefs = useCallback((patch: Partial<RecorderPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  const stopMicPreview = useCallback(() => {
    if (previewCleanupRef.current) {
      previewCleanupRef.current();
      previewCleanupRef.current = null;
    }
    setPreviewMicLevelPct(0);
  }, []);

  const stopCameraPreview = useCallback(() => {
    if (camPreviewCleanupRef.current) {
      camPreviewCleanupRef.current();
      camPreviewCleanupRef.current = null;
    }
    if (camVideoRef.current) {
      camVideoRef.current.srcObject = null;
    }
    setCameraPreviewReady(false);
  }, []);

  // Pre-recording live webcam preview via WebView MediaDevices.
  // Released cleanly before OBS DirectShow capture starts so Windows UVC cameras never contend.
  const selectedCameraLabel = cameras.find((c) => c.id === selectedCamera)?.name ?? "";
  useEffect(() => {
    if (
      !cameraPreviewStreamActive ||
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      stopCameraPreview();
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;

    const cleanup = () => {
      cancelled = true;
      stream?.getTracks().forEach((tr) => tr.stop());
      stream = null;
      if (camVideoRef.current) {
        camVideoRef.current.srcObject = null;
      }
      setCameraPreviewReady(false);
    };
    camPreviewCleanupRef.current = cleanup;
    setCameraPreviewError(null);

    void (async () => {
      try {
        let videoConstraint: MediaTrackConstraints | boolean = {
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 30 },
        };
        if (selectedCameraLabel && navigator.mediaDevices.enumerateDevices) {
          const mediaDevs = await navigator.mediaDevices.enumerateDevices().catch(() => []);
          const targetLc = selectedCameraLabel.toLowerCase();
          const matched = mediaDevs.find(
            (d) =>
              d.kind === "videoinput" &&
              d.label &&
              (d.label.toLowerCase() === targetLc ||
                d.label.toLowerCase().includes(targetLc) ||
                targetLc.includes(d.label.toLowerCase())),
          );
          if (matched?.deviceId) {
            videoConstraint = {
              deviceId: { exact: matched.deviceId },
              width: { ideal: 640 },
              height: { ideal: 360 },
              frameRate: { ideal: 30 },
            };
          }
        }
        const s = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: false,
        });
        if (cancelled) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        stream = s;
        if (camVideoRef.current) {
          camVideoRef.current.srcObject = s;
          await camVideoRef.current.play().catch(() => undefined);
        }
        if (!cancelled) {
          setCameraPreviewReady(true);
        }
      } catch {
        if (!cancelled) {
          setCameraPreviewReady(false);
          setCameraPreviewError(t("预览未开启（录制时仍正常采集）", "Preview unavailable"));
        }
      }
    })();

    return cleanup;
  }, [cameraPreviewStreamActive, selectedCameraLabel, stopCameraPreview, t]);

  // Pre-recording live microphone meter via Web Audio API (released cleanly before OBS capture starts).
  useEffect(() => {
    if (phase !== "idle" || !prefs.micEnabled || typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      stopMicPreview();
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;

    const cleanup = () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((tr) => tr.stop());
      stream = null;
      if (ctx) {
        void ctx.close().catch(() => undefined);
        ctx = null;
      }
    };
    previewCleanupRef.current = cleanup;

    void navigator.mediaDevices
      .getUserMedia({ audio: true, video: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        stream = s;
        ctx = new AudioContext();
        const src = ctx.createMediaStreamSource(s);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        let lastUiTs = 0;
        let lastBucket = -1;
        const tick = (now: number) => {
          if (cancelled) return;
          if (!document.hidden && now - lastUiTs >= 65) {
            lastUiTs = now;
            analyser.getByteTimeDomainData(buf);
            let sumSq = 0;
            for (let i = 0; i < buf.length; i += 1) {
              const norm = (buf[i]! - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / buf.length);
            const db = rms > 1e-5 ? 20 * Math.log10(rms) : -60;
            const quantized = Math.round(dbToPercent(db) / 5) * 5;
            if (quantized !== lastBucket) {
              lastBucket = quantized;
              setPreviewMicLevelPct(quantized);
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      })
      .catch(() => {
        // Microphone preview permission not granted or unavailable; keep meter quiet gracefully.
      });

    return cleanup;
  }, [phase, prefs.micEnabled, stopMicPreview]);

  const loadDevices = useCallback(async () => {
    setRefreshingDevices(true);
    try {
      await pluginsStart("pie-recorder");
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
        setSelectedDisplay((prev) =>
          disps.some((d) => d.id === prev) ? prev : (disps.find((d) => d.isPrimary)?.id ?? disps[0]!.id),
        );
      }
      if (cams.length > 0) {
        setSelectedCamera((prev) =>
          cams.some((c) => c.id === prev) ? prev : (cams.find((c) => c.isDefault)?.id ?? cams[0]!.id),
        );
      } else {
        setSelectedCamera("");
      }
      if (ms.length > 0) {
        setSelectedMic((prev) =>
          ms.some((m) => m.id === prev) ? prev : (ms.find((m) => m.isDefault)?.id ?? ms[0]!.id),
        );
      }
      if (sa.length > 0) {
        setSelectedSysAudio((prev) =>
          sa.some((s) => s.id === prev) ? prev : (sa.find((s) => s.isDefault)?.id ?? sa[0]!.id),
        );
      }
    } finally {
      setRefreshingDevices(false);
    }
  }, []);

  const bootstrap = useCallback(async () => {
    if (!isTauriRuntime()) {
      setPhase("uninstalled");
      return;
    }
    setError(null);
    setPhase("booting");
    try {
      const [list, defDir] = await Promise.all([
        pluginsListInstalled(),
        pluginsDefaultRecordingDir(),
      ]);
      setPrefs((prev) => {
        if (prev.outputRoot) return prev;
        const next = { ...prev, outputRoot: defDir };
        savePrefs(next);
        return next;
      });
      const found = list.find((p) => p.pluginId === "pie-recorder");
      if (!found || !found.entrypointExists) {
        setPhase("uninstalled");
        return;
      }
      const st = await pluginsStart("pie-recorder");
      await loadDevices();
      if (st.state === "recording") {
        setPhase("recording");
      } else if (st.state === "paused") {
        setPhase("paused");
      } else {
        setPhase("idle");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase("idle");
    }
  }, [loadDevices]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Dynamically resize floating window to fit current capsule/popover/camera preview without blocking desktop clicks.
  useEffect(() => {
    const { width, height } = computeCapsuleWindowSize(phase, popover, Boolean(error), showCameraPreview);
    const rafId = window.requestAnimationFrame(() => {
      void recorderBarResize(width, height).catch(() => undefined);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [phase, popover, error, showCameraPreview]);

  // Listen to live recorder SSE status & recording-ready events.
  useEffect(() => {
    let disposed = false;
    let unlistenStatus: (() => void) | null = null;
    let unlistenReady: (() => void) | null = null;
    void listenRecorderStatus((payload) => {
      if (disposed || payload.pluginId !== "pie-recorder") return;
      const s = payload.status;
      if (s.state === "recording") setPhase("recording");
      else if (s.state === "paused") setPhase("paused");
      if (typeof s.elapsedSec === "number") setElapsedSec(s.elapsedSec);
      if (typeof s.micPeakDb === "number") setMicPeakDb(s.micPeakDb);
      if (typeof s.sysPeakDb === "number") setSysPeakDb(s.sysPeakDb);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenStatus = fn;
    });
    void listenRecordingReady((payload) => {
      if (disposed || payload.pluginId !== "pie-recorder") return;
      const bp = payload.bundle?.bundlePath || payload.bundle?.bundleDir;
      if (bp) {
        setReadyBundlePath(bp);
        setPhase("ready");
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlistenReady = fn;
    });
    return () => {
      disposed = true;
      unlistenStatus?.();
      unlistenReady?.();
    };
  }, []);

  const clearCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current != null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const startRecordingNow = useCallback(async () => {
    clearCountdownTimer();
    stopMicPreview();
    stopCameraPreview();
    setPopover(null);
    setError(null);
    setReadyBundlePath(null);
    setMarkerCount(0);
    // Give Windows DirectShow / UVC driver a brief moment to release the preview handle before OBS opens it.
    await new Promise((resolve) => window.setTimeout(resolve, 140));
    try {
      await pluginsStart("pie-recorder");
      const payload = buildRecordingStartPayload({
        outputRoot: prefs.outputRoot,
        selectedDisplay,
        cameraEnabled,
        selectedCamera,
        micEnabled: prefs.micEnabled,
        selectedMic,
        sysAudioEnabled: prefs.sysAudioEnabled,
        selectedSysAudio,
        stripCursor: prefs.stripCursor,
        cameraMirrored: prefs.cameraMirrored,
        fps: prefs.fps,
      });
      await pluginsIpcCall("pie-recorder", "POST", "/api/recording/start", payload);
      setElapsedSec(0);
      setPhase("recording");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase("idle");
      if (prefs.autoMinimizeMain) {
        void recorderBarRestoreMain().catch(() => undefined);
      }
    }
  }, [
    cameraEnabled,
    clearCountdownTimer,
    prefs.autoMinimizeMain,
    prefs.cameraMirrored,
    prefs.fps,
    prefs.micEnabled,
    prefs.outputRoot,
    prefs.stripCursor,
    prefs.sysAudioEnabled,
    selectedCamera,
    selectedDisplay,
    selectedMic,
    selectedSysAudio,
    stopCameraPreview,
    stopMicPreview,
  ]);

  const triggerRecordFlow = useCallback(() => {
    setError(null);
    setPopover(null);
    stopCameraPreview();
    if (prefs.autoMinimizeMain) {
      void recorderBarMinimizeMain().catch(() => undefined);
    }
    if (!prefs.countdownEnabled) {
      void startRecordingNow();
      return;
    }
    stopMicPreview();
    setCountdownNum(3);
    setPhase("countdown");
    clearCountdownTimer();
    let remaining = 3;
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearCountdownTimer();
        void startRecordingNow();
      } else {
        setCountdownNum(remaining);
      }
    }, 1000);
  }, [clearCountdownTimer, prefs.autoMinimizeMain, prefs.countdownEnabled, startRecordingNow, stopCameraPreview, stopMicPreview]);

  const cancelCountdown = useCallback(() => {
    clearCountdownTimer();
    setPhase("idle");
    if (prefs.autoMinimizeMain) {
      void recorderBarRestoreMain().catch(() => undefined);
    }
  }, [clearCountdownTimer, prefs.autoMinimizeMain]);

  const handlePauseResume = useCallback(async () => {
    setError(null);
    try {
      if (phase === "recording") {
        await pluginsIpcCall("pie-recorder", "POST", "/api/recording/pause", {});
        setPhase("paused");
      } else if (phase === "paused") {
        await pluginsIpcCall("pie-recorder", "POST", "/api/recording/resume", {});
        setPhase("recording");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [phase]);

  const handleQuickMarker = useCallback(async () => {
    if (phase !== "recording" && phase !== "paused") return;
    try {
      const nextIdx = markerCount + 1;
      await pluginsIpcCall("pie-recorder", "POST", "/api/recording/marker", {
        label: `重点标记 #${nextIdx}`,
      });
      setMarkerCount(nextIdx);
      setMarkerFlash(true);
      if (markerFlashTimerRef.current != null) {
        window.clearTimeout(markerFlashTimerRef.current);
      }
      markerFlashTimerRef.current = window.setTimeout(() => setMarkerFlash(false), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [markerCount, phase]);

  const handleStopRecording = useCallback(async () => {
    if (phase !== "recording" && phase !== "paused") return;
    setError(null);
    setFinalDurationSec(elapsedSec);
    setPhase("stopping");
    try {
      const res = await pluginsIpcCall<{ bundlePath?: string; bundleDir?: string }>(
        "pie-recorder",
        "POST",
        "/api/recording/stop",
        {},
      );
      const bp = res.bundlePath || res.bundleDir;
      if (bp) {
        setReadyBundlePath(bp);
        setPhase("ready");
      } else {
        setPhase("idle");
      }
    } catch (err) {
      setPhase("recording");
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [elapsedSec, phase]);

  // Global hotkeys (Ctrl+Shift+R / P / M) always invoke latest handlers.
  const hotkeyHandlersRef = useRef({
    phase,
    triggerRecordFlow,
    cancelCountdown,
    handleStopRecording,
    handlePauseResume,
    handleQuickMarker,
  });
  hotkeyHandlersRef.current = {
    phase,
    triggerRecordFlow,
    cancelCountdown,
    handleStopRecording,
    handlePauseResume,
    handleQuickMarker,
  };

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listenRecorderHotkey((action) => {
      if (disposed) return;
      const cur = hotkeyHandlersRef.current;
      if (action === "toggle-record") {
        if (cur.phase === "idle") cur.triggerRecordFlow();
        else if (cur.phase === "countdown") cur.cancelCountdown();
        else if (cur.phase === "recording" || cur.phase === "paused") void cur.handleStopRecording();
      } else if (action === "toggle-pause") {
        if (cur.phase === "recording" || cur.phase === "paused") void cur.handlePauseResume();
      } else if (action === "add-marker") {
        if (cur.phase === "recording" || cur.phase === "paused") void cur.handleQuickMarker();
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    return () => {
      clearCountdownTimer();
      stopCameraPreview();
      stopMicPreview();
      if (markerFlashTimerRef.current != null) window.clearTimeout(markerFlashTimerRef.current);
    };
  }, [clearCountdownTimer, stopCameraPreview, stopMicPreview]);

  const handlePickOutputDir = async () => {
    try {
      const chosen = await pickDirectory(prefs.outputRoot || undefined);
      if (chosen) updatePrefs({ outputRoot: chosen });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const activeDisplay = displays.find((d) => d.id === selectedDisplay) ?? displays[0];
  const displayLabel = activeDisplay
    ? `${activeDisplay.width}×${activeDisplay.height}`
    : t("主屏幕", "Primary");
  const hasCamera = cameras.length > 0;
  const activeCameraName = cameras.find((c) => c.id === selectedCamera)?.name ?? t("摄像头", "Camera");
  const activeMicName = mics.find((m) => m.id === selectedMic)?.name ?? t("默认麦克风", "Default Mic");
  const activeSysName = sysAudio.find((s) => s.id === selectedSysAudio)?.name ?? t("系统音频", "System Audio");

  const togglePopover = (target: ActivePopover) => {
    const next = popover === target ? null : target;
    if (next) {
      // Expand window atomically BEFORE mounting the upward popover so the capsule never clips or flashes.
      const { width, height } = computeCapsuleWindowSize(phase, next, Boolean(error), false);
      void recorderBarResize(width, height)
        .catch(() => undefined)
        .finally(() => setPopover(next));
    } else {
      setPopover(null);
    }
  };

  return (
    <div className="flex h-full w-full flex-col items-center justify-end bg-transparent p-3 select-none">
      {/* Live Camera Preview Bubble (kept mounted while idle so opening/closing popovers never re-opens the webcam) */}
      {cameraPreviewStreamActive && (
        <div
          onMouseDown={handleDragMouseDown}
          className={`group relative mb-2.5 h-[128px] w-[228px] cursor-grab overflow-hidden rounded-2xl border border-white/[0.16] bg-[#121316] shadow-[0_4px_12px_rgba(0,0,0,0.45)] active:cursor-grabbing ${
            showCameraPreview ? "" : "hidden"
          }`}
        >
          <video
            ref={camVideoRef}
            autoPlay
            muted
            playsInline
            className={`h-full w-full object-cover ${prefs.cameraMirrored ? "-scale-x-100" : ""}`}
          />
          {!cameraPreviewReady && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#121316] text-[11px] text-[#9aa0a6]">
              {cameraPreviewError ? (
                <>
                  <Camera className="h-4 w-4 text-[#8e918f]" />
                  <span>{cameraPreviewError}</span>
                </>
              ) : (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-[#a8c7fa]" />
                  <span>{t("正在开启镜头预览...", "Starting preview...")}</span>
                </>
              )}
            </div>
          )}
          {/* Top-left live tag */}
          <div className="pointer-events-none absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
            <span className="h-1.5 w-1.5 rounded-full bg-[#81c995]" />
            <span>{shortenDeviceName(activeCameraName, 16)}</span>
          </div>
          {/* Hover quick actions: Mirror & Hide Preview */}
          <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
            <button
              type="button"
              onClick={() => updatePrefs({ cameraMirrored: !prefs.cameraMirrored })}
              title={t("镜像翻转", "Toggle mirror")}
              className={`rounded-full p-1 transition ${
                prefs.cameraMirrored ? "bg-[#a8c7fa] text-[#062e6f]" : "bg-black/65 text-white hover:bg-black/85"
              }`}
            >
              <FlipHorizontal2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => setCameraPreviewCollapsed(true)}
              title={t("收起预览（仍会录制摄像头）", "Hide preview (still records)")}
              className="rounded-full bg-black/65 p-1 text-white transition hover:bg-black/85"
            >
              <EyeOff className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Upward Popover Panel (Idle state only) */}
      {phase === "idle" && popover && (
        <div className="mb-2 w-full rounded-2xl border border-white/[0.14] bg-[#16171b] p-3 text-xs text-[#e3e3e3] shadow-[0_6px_16px_rgba(0,0,0,0.45)]">
          <div className="mb-2 flex items-center justify-between border-b border-white/[0.07] pb-2">
            <span className="font-medium text-white">
              {popover === "display" && t("选择录制屏幕", "Select Display")}
              {popover === "camera" && t("摄像头设置", "Camera")}
              {popover === "mic" && t("麦克风输入", "Microphone")}
              {popover === "sysAudio" && t("系统音频采集", "System Audio")}
              {popover === "settings" && t("录制偏好与快捷键", "Recording Preferences")}
            </span>
            <div className="flex items-center gap-1">
              {popover !== "settings" && (
                <button
                  type="button"
                  onClick={() => void loadDevices()}
                  disabled={refreshingDevices}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshingDevices ? "animate-spin" : ""}`} />
                  {t("刷新", "Refresh")}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPopover(null)}
                className="rounded-full p-1 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {popover === "display" && (
            <div className="max-h-44 space-y-1 overflow-y-auto">
              {displays.length === 0 ? (
                <div className="py-3 text-center text-[#8e918f]">{t("未检测到显示器", "No displays found")}</div>
              ) : (
                displays.map((d) => {
                  const sel = d.id === selectedDisplay;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        setSelectedDisplay(d.id);
                        setPopover(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                        sel ? "bg-[#a8c7fa]/15 text-white" : "text-[#c4c7c5] hover:bg-white/[0.06]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">{d.name}</div>
                        <div className="font-mono text-[10px] text-[#8e918f]">
                          {d.width}×{d.height} {d.isPrimary ? `· ${t("主显示器", "Primary")}` : ""}
                        </div>
                      </div>
                      {sel && <Check className="h-3.5 w-3.5 shrink-0 text-[#a8c7fa]" />}
                    </button>
                  );
                })
              )}
            </div>
          )}

          {popover === "camera" && (
            <div className="space-y-2">
              <div className="max-h-36 space-y-1 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => {
                    setCameraEnabled(false);
                    setPopover(null);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                    !cameraEnabled ? "bg-white/[0.1] text-white" : "text-[#9aa0a6] hover:bg-white/[0.06]"
                  }`}
                >
                  <span>{t("关闭摄像头", "Camera Off")}</span>
                  {!cameraEnabled && <Check className="h-3.5 w-3.5 text-[#a8c7fa]" />}
                </button>
                {cameras.map((c) => {
                  const sel = cameraEnabled && c.id === selectedCamera;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedCamera(c.id);
                        setCameraEnabled(true);
                        setPopover(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                        sel ? "bg-[#a8c7fa]/15 text-white" : "text-[#c4c7c5] hover:bg-white/[0.06]"
                      }`}
                    >
                      <span className="truncate">{c.name}</span>
                      {sel && <Check className="h-3.5 w-3.5 shrink-0 text-[#a8c7fa]" />}
                    </button>
                  );
                })}
              </div>
              {cameras.length > 0 && (
                <div className="space-y-1.5 border-t border-white/[0.07] pt-2 text-[11px] text-[#b4b7bc]">
                  <label className="flex items-center justify-between">
                    <span>{t("摄像头画面水平镜像", "Mirror webcam horizontally")}</span>
                    <input
                      type="checkbox"
                      checked={prefs.cameraMirrored}
                      onChange={(e) => updatePrefs({ cameraMirrored: e.target.checked })}
                    />
                  </label>
                  <label className="flex items-center justify-between">
                    <span>{t("录前显示实时镜头预览", "Show live camera preview")}</span>
                    <input
                      type="checkbox"
                      checked={!cameraPreviewCollapsed}
                      onChange={(e) => setCameraPreviewCollapsed(!e.target.checked)}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {popover === "mic" && (
            <div className="max-h-44 space-y-1 overflow-y-auto">
              <button
                type="button"
                onClick={() => {
                  updatePrefs({ micEnabled: false });
                  setPopover(null);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                  !prefs.micEnabled ? "bg-white/[0.1] text-white" : "text-[#9aa0a6] hover:bg-white/[0.06]"
                }`}
              >
                <span>{t("不录制麦克风", "Microphone Off")}</span>
                {!prefs.micEnabled && <Check className="h-3.5 w-3.5 text-[#a8c7fa]" />}
              </button>
              {mics.map((m) => {
                const sel = prefs.micEnabled && m.id === selectedMic;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedMic(m.id);
                      updatePrefs({ micEnabled: true });
                      setPopover(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                      sel ? "bg-[#a8c7fa]/15 text-white" : "text-[#c4c7c5] hover:bg-white/[0.06]"
                    }`}
                  >
                    <span className="truncate">{m.name === "Default" ? t("系统默认麦克风", "System Default Mic") : m.name}</span>
                    {sel && <Check className="h-3.5 w-3.5 shrink-0 text-[#a8c7fa]" />}
                  </button>
                );
              })}
            </div>
          )}

          {popover === "sysAudio" && (
            <div className="max-h-44 space-y-1 overflow-y-auto">
              <button
                type="button"
                onClick={() => {
                  updatePrefs({ sysAudioEnabled: false });
                  setPopover(null);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                  !prefs.sysAudioEnabled ? "bg-white/[0.1] text-white" : "text-[#9aa0a6] hover:bg-white/[0.06]"
                }`}
              >
                <span>{t("不录制系统声音", "System Audio Off")}</span>
                {!prefs.sysAudioEnabled && <Check className="h-3.5 w-3.5 text-[#a8c7fa]" />}
              </button>
              {sysAudio.map((s) => {
                const sel = prefs.sysAudioEnabled && s.id === selectedSysAudio;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSelectedSysAudio(s.id);
                      updatePrefs({ sysAudioEnabled: true });
                      setPopover(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                      sel ? "bg-[#a8c7fa]/15 text-white" : "text-[#c4c7c5] hover:bg-white/[0.06]"
                    }`}
                  >
                    <span className="truncate">{s.name === "Default" ? t("系统默认扬声器", "System Default Output") : s.name}</span>
                    {sel && <Check className="h-3.5 w-3.5 shrink-0 text-[#a8c7fa]" />}
                  </button>
                );
              })}
            </div>
          )}

          {popover === "settings" && (
            <div className="space-y-2.5">
              {/* Output Directory Picker */}
              <div className="space-y-1">
                <div className="text-[11px] text-[#9aa0a6]">{t("保存目录", "Output Folder")}</div>
                <div className="flex items-center gap-1.5">
                  <div
                    className="flex-1 truncate rounded-xl border border-white/[0.08] bg-[#0f1012] px-2.5 py-1.5 font-mono text-[11px] text-[#c4c7c5]"
                    title={prefs.outputRoot}
                  >
                    {prefs.outputRoot || t("默认录制目录", "Default recordings folder")}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handlePickOutputDir()}
                    className="rounded-xl border border-white/[0.12] bg-[#222428] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#2c2f36]"
                  >
                    {t("选择目录", "Browse")}
                  </button>
                  {prefs.outputRoot && (
                    <button
                      type="button"
                      onClick={() => void revealInExplorer(prefs.outputRoot)}
                      className="rounded-xl border border-white/[0.1] bg-[#1e2024] p-1.5 text-[#9aa0a6] hover:text-white"
                      title={t("打开文件夹", "Open Folder")}
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Toggles */}
              <div className="grid grid-cols-2 gap-2">
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/[0.07] bg-[#101114] px-2.5 py-2 text-[11px]">
                  <span>{t("3 秒开录倒计时", "3s countdown")}</span>
                  <input
                    type="checkbox"
                    checked={prefs.countdownEnabled}
                    onChange={(e) => updatePrefs({ countdownEnabled: e.target.checked })}
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/[0.07] bg-[#101114] px-2.5 py-2 text-[11px]">
                  <span>{t("开录最小化主窗口", "Hide main window")}</span>
                  <input
                    type="checkbox"
                    checked={prefs.autoMinimizeMain}
                    onChange={(e) => updatePrefs({ autoMinimizeMain: e.target.checked })}
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/[0.07] bg-[#101114] px-2.5 py-2 text-[11px]">
                  <span>{t("平滑矢量光标", "Smooth vector cursor")}</span>
                  <input
                    type="checkbox"
                    checked={prefs.stripCursor}
                    onChange={(e) => updatePrefs({ stripCursor: e.target.checked })}
                  />
                </label>
                <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#101114] px-2.5 py-1.5 text-[11px]">
                  <span>{t("帧率", "Frame rate")}</span>
                  <div className="inline-flex rounded-lg bg-[#1d1f23] p-0.5 text-[10px]">
                    {([30, 60] as const).map((fpsVal) => (
                      <button
                        key={fpsVal}
                        type="button"
                        onClick={() => updatePrefs({ fps: fpsVal })}
                        className={`rounded-md px-2 py-0.5 font-medium transition ${
                          prefs.fps === fpsVal ? "bg-[#a8c7fa] text-[#062e6f]" : "text-[#9aa0a6] hover:text-white"
                        }`}
                      >
                        {fpsVal}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Shortcuts hint */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#101114] px-3 py-2 text-[10px] text-[#9aa0a6]">
                <span>{t("全局快捷键（切到任意软件均生效）", "Global shortcuts")}</span>
                <div className="flex items-center gap-2 font-mono text-[#c4c7c5]">
                  <span>Ctrl+Shift+R {t("启停", "Rec")}</span>
                  <span>·</span>
                  <span>Ctrl+Shift+P {t("暂停", "Pause")}</span>
                  <span>·</span>
                  <span>Ctrl+Shift+M {t("打点", "Mark")}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Compact inline error banner */}
      {error && (
        <div className="mb-1.5 flex w-full items-center justify-between gap-2 rounded-full border border-[#f28b82]/45 bg-[#2d1615] px-3.5 py-1.5 text-[11px] text-[#f6d6d3] shadow-[0_3px_10px_rgba(0,0,0,0.4)]">
          <span className="truncate">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="shrink-0 rounded-full p-0.5 hover:bg-white/10"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Main Floating Capsule */}
      {phase === "booting" && (
        <div
          onMouseDown={handleDragMouseDown}
          className="flex h-14 w-full cursor-grab items-center justify-between rounded-full border border-white/[0.15] bg-[#16171b] px-4 text-xs text-[#e3e3e3] shadow-[0_4px_12px_rgba(0,0,0,0.45)] active:cursor-grabbing"
        >
          <div className="flex items-center gap-2.5">
            <Loader2 className="h-4 w-4 animate-spin text-[#a8c7fa]" />
            <span>{t("正在唤醒录屏引擎...", "Waking up Pie Recorder...")}</span>
          </div>
          <button
            type="button"
            onClick={() => void recorderBarClose()}
            className="rounded-full p-1.5 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
            title={t("关闭悬浮条", "Close")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {phase === "uninstalled" && (
        <div
          onMouseDown={handleDragMouseDown}
          className="flex h-14 w-full cursor-grab items-center justify-between gap-3 rounded-full border border-white/[0.15] bg-[#16171b] px-4 text-xs text-[#e3e3e3] shadow-[0_4px_12px_rgba(0,0,0,0.45)] active:cursor-grabbing"
        >
          <span className="truncate text-[#c4c7c5]">
            {t("尚未安装 Pie Recorder 录屏扩展", "Pie Recorder plugin is not installed")}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void recorderBarOpenPlugins()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#a8c7fa] px-3 py-1.5 text-[11px] font-semibold text-[#062e6f] hover:bg-[#c2d9fc]"
            >
              <Puzzle className="h-3.5 w-3.5" />
              {t("前往插件安装", "Install Plugin")}
            </button>
            <button
              type="button"
              onClick={() => void recorderBarClose()}
              className="rounded-full p-1.5 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {phase === "countdown" && (
        <div
          onMouseDown={handleDragMouseDown}
          className="flex h-14 w-full cursor-grab items-center justify-between rounded-full border border-[#ea4335]/45 bg-[#1c1517] px-4 text-xs text-white shadow-[0_4px_12px_rgba(0,0,0,0.45)] active:cursor-grabbing"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#ea4335] font-mono text-base font-bold text-white shadow-inner">
              {countdownNum}
            </span>
            <div>
              <div className="font-semibold">{t("即将开始录制", "Starting soon")}</div>
              <div className="text-[10px] text-[#c4c7c5]">{t("本悬浮条不会出现在录屏画面中", "Hidden from capture")}</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void startRecordingNow()}
              className="rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/20"
            >
              {t("立即开始", "Now")}
            </button>
            <button
              type="button"
              onClick={cancelCountdown}
              className="rounded-full px-2.5 py-1 text-[11px] text-[#f28b82] hover:bg-[#ea4335]/20"
            >
              {t("取消", "Cancel")}
            </button>
          </div>
        </div>
      )}

      {(phase === "recording" || phase === "paused" || phase === "stopping") && (
        <div
          onMouseDown={handleDragMouseDown}
          className="flex h-13 w-full cursor-grab items-center justify-between gap-2 rounded-full border border-white/[0.15] bg-[#16171b] px-3 text-xs text-white shadow-[0_4px_12px_rgba(0,0,0,0.45)] active:cursor-grabbing"
        >
          <div className="flex items-center gap-2">
            <GripVertical className="pointer-events-none h-3.5 w-3.5 text-[#6e7278]" />
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                phase === "paused"
                  ? "bg-[#fdd663]"
                  : phase === "stopping"
                    ? "bg-[#a8c7fa]"
                    : "animate-pulse bg-[#ea4335]"
              }`}
            />
            <span className="font-mono text-sm font-semibold tabular-nums tracking-tight">
              {phase === "stopping" ? t("保存中…", "Saving…") : formatCapsuleTimer(elapsedSec)}
            </span>
            {cameraEnabled && (
              <span
                title={t("独立摄像头轨正在录制", "Camera track recording")}
                className="inline-flex items-center rounded-full bg-[#a8c7fa]/15 px-1.5 py-0.5 text-[#a8c7fa]"
              >
                <Camera className="h-3 w-3" />
              </span>
            )}
            <div className="ml-1 flex items-center gap-1.5 rounded-full bg-white/[0.05] px-2 py-1">
              <Mic className={`h-3 w-3 ${prefs.micEnabled ? "text-[#81c995]" : "text-[#5f6368]"}`} />
              <MiniAudioBars levelPct={dbToPercent(micPeakDb)} active={prefs.micEnabled && phase === "recording"} colorClass="bg-[#81c995]" />
              <span className="mx-0.5 h-2.5 w-px bg-white/10" />
              <Volume2 className={`h-3 w-3 ${prefs.sysAudioEnabled ? "text-[#a8c7fa]" : "text-[#5f6368]"}`} />
              <MiniAudioBars levelPct={dbToPercent(sysPeakDb)} active={prefs.sysAudioEnabled && phase === "recording"} colorClass="bg-[#a8c7fa]" />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={phase === "stopping"}
              onClick={() => void handleQuickMarker()}
              title={t("打点标记 (Ctrl+Shift+M)", "Add marker (Ctrl+Shift+M)")}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-medium transition ${
                markerFlash
                  ? "bg-[#fdd663]/25 text-[#fdd663]"
                  : "bg-white/[0.07] text-[#e3e3e3] hover:bg-white/[0.14]"
              }`}
            >
              <Bookmark className="h-3 w-3" />
              <span>{markerFlash ? `#${markerCount}` : t("打点", "Mark")}</span>
            </button>
            <button
              type="button"
              disabled={phase === "stopping"}
              onClick={() => void handlePauseResume()}
              title={phase === "paused" ? t("继续 (Ctrl+Shift+P)", "Resume") : t("暂停 (Ctrl+Shift+P)", "Pause")}
              className="rounded-full bg-white/[0.07] p-1.5 text-[#e3e3e3] transition hover:bg-white/[0.14] disabled:opacity-50"
            >
              {phase === "paused" ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              disabled={phase === "stopping"}
              onClick={() => void handleStopRecording()}
              title={t("停止录制 (Ctrl+Shift+R)", "Stop (Ctrl+Shift+R)")}
              className="inline-flex items-center gap-1 rounded-full bg-[#ea4335] px-3 py-1.5 text-[11px] font-semibold text-white shadow transition hover:bg-[#f25548] disabled:opacity-60"
            >
              <Square className="h-3 w-3 fill-current" />
              {t("停止", "Stop")}
            </button>
          </div>
        </div>
      )}

      {phase === "ready" && readyBundlePath && (
        <div className="w-full rounded-3xl border border-white/[0.15] bg-[#16171b] p-3.5 text-xs text-white shadow-[0_6px_16px_rgba(0,0,0,0.45)]">
          <div
            onMouseDown={handleDragMouseDown}
            className="flex cursor-grab items-center justify-between gap-2 active:cursor-grabbing"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#81c995]" />
              <span className="font-semibold">
                {t("录制完成", "Recording Saved")} · {formatCapsuleTimer(finalDurationSec || elapsedSec)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void recorderBarClose()}
              className="rounded-full p-1 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-1 truncate font-mono text-[10px] text-[#9aa0a6]" title={readyBundlePath}>
            {readyBundlePath}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void recorderBarRequestImport(readyBundlePath)}
              className="flex-1 rounded-full bg-[#a8c7fa] py-2 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
            >
              {t("一键导入粗剪工程", "Import into Studio")}
            </button>
            <button
              type="button"
              onClick={() => void revealInExplorer(readyBundlePath)}
              className="inline-flex items-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.06] px-3 py-2 text-[11px] text-[#e3e3e3] hover:bg-white/[0.12]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              {t("目录", "Folder")}
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setReadyBundlePath(null);
                setPhase("idle");
                void pluginsStart("pie-recorder").catch((err) => {
                  setError(err instanceof Error ? err.message : String(err));
                });
              }}
              className="inline-flex items-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.06] px-3 py-2 text-[11px] text-[#e3e3e3] hover:bg-white/[0.12]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t("再录", "Again")}
            </button>
          </div>
        </div>
      )}

      {phase === "idle" && (
        <div
          onMouseDown={handleDragMouseDown}
          className="flex h-14 w-full cursor-grab items-center justify-between gap-1.5 rounded-full border border-white/[0.15] bg-[#16171b] px-2.5 text-xs text-[#e3e3e3] shadow-[0_4px_12px_rgba(0,0,0,0.45)] active:cursor-grabbing"
        >
          {/* Left drag handle */}
          <div className="flex h-full items-center pl-1.5 pr-1">
            <GripVertical className="pointer-events-none h-4 w-4 text-[#8e918f]" />
          </div>

          {/* Display Selector */}
          <button
            type="button"
            onClick={() => togglePopover("display")}
            title={activeDisplay?.name ?? displayLabel}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium transition ${
              popover === "display"
                ? "bg-white/[0.14] text-white"
                : "bg-white/[0.06] text-[#e3e3e3] hover:bg-white/[0.11]"
            }`}
          >
            <Monitor className="h-3.5 w-3.5 text-[#a8c7fa]" />
            <span className="font-mono">{displayLabel}</span>
            <ChevronUp className={`h-3 w-3 text-[#8e918f] transition-transform ${popover === "display" ? "" : "rotate-180"}`} />
          </button>

          {/* Camera Split Pill */}
          <div
            className={`inline-flex h-9 items-center rounded-full border transition ${
              cameraEnabled && hasCamera
                ? "border-[#a8c7fa]/30 bg-[#1a2230]"
                : "border-transparent bg-white/[0.05]"
            }`}
          >
            <button
              type="button"
              disabled={!hasCamera}
              onClick={() => setCameraEnabled((v) => !v)}
              title={
                !hasCamera
                  ? t("未检测到摄像头", "No camera detected")
                  : cameraEnabled
                    ? `${t("关闭摄像头", "Turn off camera")} (${activeCameraName})`
                    : `${t("开启摄像头", "Turn on camera")} (${activeCameraName})`
              }
              className="inline-flex h-full items-center gap-1.5 rounded-l-full pl-2.5 pr-1.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {cameraEnabled && hasCamera ? (
                <Camera className="h-3.5 w-3.5 text-[#a8c7fa]" />
              ) : (
                <CameraOff className="h-3.5 w-3.5 text-[#8e918f]" />
              )}
              <span className={cameraEnabled && hasCamera ? "text-white" : "text-[#9aa0a6]"}>
                {!hasCamera ? t("无镜头", "No Cam") : cameraEnabled ? t("镜头", "Cam") : t("关", "Off")}
              </span>
            </button>
            {hasCamera && cameraEnabled && cameraPreviewCollapsed && (
              <button
                type="button"
                onClick={() => setCameraPreviewCollapsed(false)}
                className="h-full px-1 text-[#8e918f] hover:text-[#a8c7fa]"
                title={t("显示实时镜头预览", "Show camera preview")}
              >
                <Eye className="h-3 w-3" />
              </button>
            )}
            {hasCamera && (
              <button
                type="button"
                onClick={() => togglePopover("camera")}
                className="h-full rounded-r-full pr-2 pl-0.5 text-[#8e918f] hover:text-white"
                title={t("选择摄像头", "Select camera")}
              >
                <ChevronUp className={`h-3 w-3 transition-transform ${popover === "camera" ? "" : "rotate-180"}`} />
              </button>
            )}
          </div>

          {/* Microphone Split Pill + Live Pre-Recording Meter */}
          <div
            className={`inline-flex h-9 items-center rounded-full border transition ${
              prefs.micEnabled
                ? "border-white/[0.12] bg-white/[0.08]"
                : "border-transparent bg-white/[0.04]"
            }`}
          >
            <button
              type="button"
              onClick={() => updatePrefs({ micEnabled: !prefs.micEnabled })}
              title={
                prefs.micEnabled
                  ? `${t("静音麦克风", "Mute mic")} (${shortenDeviceName(activeMicName, 32)})`
                  : t("开启麦克风", "Enable mic")
              }
              className="inline-flex h-full items-center gap-1.5 rounded-l-full pl-2.5 pr-1.5 text-[11px]"
            >
              {prefs.micEnabled ? (
                <Mic className="h-3.5 w-3.5 text-[#81c995]" />
              ) : (
                <MicOff className="h-3.5 w-3.5 text-[#8e918f]" />
              )}
              <MiniAudioBars levelPct={previewMicLevelPct} active={prefs.micEnabled} colorClass="bg-[#81c995]" />
            </button>
            <button
              type="button"
              onClick={() => togglePopover("mic")}
              className="h-full rounded-r-full pr-2 pl-0.5 text-[#8e918f] hover:text-white"
              title={t("选择麦克风", "Select microphone")}
            >
              <ChevronUp className={`h-3 w-3 transition-transform ${popover === "mic" ? "" : "rotate-180"}`} />
            </button>
          </div>

          {/* System Audio Split Pill */}
          <div
            className={`inline-flex h-9 items-center rounded-full border transition ${
              prefs.sysAudioEnabled
                ? "border-white/[0.12] bg-white/[0.08]"
                : "border-transparent bg-white/[0.04]"
            }`}
          >
            <button
              type="button"
              onClick={() => updatePrefs({ sysAudioEnabled: !prefs.sysAudioEnabled })}
              title={
                prefs.sysAudioEnabled
                  ? `${t("关闭系统音", "Mute system audio")} (${shortenDeviceName(activeSysName, 32)})`
                  : t("开启系统音", "Enable system audio")
              }
              className="inline-flex h-full items-center gap-1 rounded-l-full pl-2.5 pr-1.5 text-[11px]"
            >
              {prefs.sysAudioEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-[#a8c7fa]" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-[#8e918f]" />
              )}
              <span className={prefs.sysAudioEnabled ? "text-[#e3e3e3]" : "text-[#8e918f]"}>
                {t("系统音", "Sys")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => togglePopover("sysAudio")}
              className="h-full rounded-r-full pr-2 pl-0.5 text-[#8e918f] hover:text-white"
              title={t("选择系统音频设备", "Select system audio")}
            >
              <ChevronUp className={`h-3 w-3 transition-transform ${popover === "sysAudio" ? "" : "rotate-180"}`} />
            </button>
          </div>

          {/* Settings Gear */}
          <button
            type="button"
            onClick={() => togglePopover("settings")}
            title={t("录制偏好设置", "Recording settings")}
            className={`rounded-full p-2 transition ${
              popover === "settings"
                ? "bg-white/[0.16] text-white"
                : "text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
            }`}
          >
            <Settings className="h-4 w-4" />
          </button>

          {/* Primary Start Recording CTA */}
          <button
            type="button"
            data-testid="btn-capsule-start"
            onClick={triggerRecordFlow}
            title={t("开始录制 (Ctrl+Shift+R)", "Start recording (Ctrl+Shift+R)")}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#ea4335] px-4 text-xs font-semibold text-white shadow-[0_4px_16px_rgba(234,67,53,0.45)] transition hover:bg-[#f25548]"
          >
            <span className="h-2.5 w-2.5 rounded-full bg-white" />
            {t("开始录制", "Record")}
          </button>

          {/* Close Floating Bar (keeps pie-recorder warm) */}
          <button
            type="button"
            onClick={() => void recorderBarClose()}
            title={t("收起录制浮条", "Close bar")}
            className="rounded-full p-1.5 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
