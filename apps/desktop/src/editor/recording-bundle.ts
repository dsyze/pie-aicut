import {
  MappieProjectSchema,
  type EffectItem,
  type MappieProject,
  type MotionCardItem,
  type VideoClipOverlay,
} from "@mappie/schema";
import type { ReviewNote, ReviewNotesDocument } from "./review-notes";

export interface RecordingTrackVideo {
  file: string;
  rawFile?: string;
  width: number;
  height: number;
  fps: number;
  codec: string;
  startOffsetSec: number;
  durationSec?: number;
  mirrored?: boolean;
}

export interface RecordingTrackAudio {
  file: string;
  deviceName?: string;
  sampleRate: number;
  channels: number;
  codec: string;
  startOffsetSec: number;
  durationSec?: number;
}

export interface RecordingBundleV1 {
  schemaVersion: 1;
  bundleId: string;
  title?: string;
  createdAt: string;
  durationSec?: number;
  status?: "recording" | "finalizing" | "ready" | "recovered" | "failed";
  recorder: {
    pluginId: "pie-recorder" | string;
    version: string;
    obsVersion: string;
    platform: string;
    arch: string;
  };
  clock: {
    originMonotonicNs: number;
    timebase: "obs_monotonic_ns" | string;
    pauseIntervals?: Array<{ startSec: number; endSec: number }>;
  };
  display: {
    captureMode: "display" | "window" | "region";
    displayId?: string;
    windowTitle?: string;
    appName?: string;
    boundsPx: { x: number; y: number; width: number; height: number };
    scaleFactor: number;
    cursorBakedIn: boolean;
  };
  tracks: {
    screen: RecordingTrackVideo;
    camera?: RecordingTrackVideo | null;
    mic?: RecordingTrackAudio | null;
    systemAudio?: RecordingTrackAudio | null;
  };
  events: {
    file: string;
    format: "jsonl" | string;
    schemaVersion: 1;
    sampleRateHz?: number;
    eventCount?: number;
  };
  suggestedPreset?: {
    template?: string;
    aspect?: "16:9" | "9:16";
    defaultCameraLayout?: "pip-right" | "pip-left" | "split-right" | "split-left" | "none";
  };
}

export interface RecordingEventV1 {
  tSec: number;
  tNs: number;
  type:
    | "mouse_move"
    | "mouse_down"
    | "mouse_up"
    | "mouse_wheel"
    | "cursor_shape"
    | "hotkey"
    | "window_focus"
    | "marker";
  x?: number;
  y?: number;
  inBounds?: boolean;
  button?: string;
  clickCount?: number;
  shape?: string;
  modifiers?: string[];
  key?: string;
  displayCombo?: string;
  label?: string;
  window?: { appName?: string; title?: string; rect?: [number, number, number, number] };
}

export interface FocusZoomSuggestion {
  startSec: number;
  endSec: number;
  x: number;
  y: number;
  zoom: number;
  clickCount: number;
}

export interface HotkeySuggestion {
  tSec: number;
  endSec: number;
  displayCombo: string;
  keys: string[];
}

export interface MarkerSuggestion {
  tSec: number;
  label: string;
}

export interface RecordingEventSummary {
  totalEvents: number;
  durationSec: number;
  cursorBakedIn: boolean;
  clickCount: number;
  focusZooms: FocusZoomSuggestion[];
  hotkeys: HotkeySuggestion[];
  markers: MarkerSuggestion[];
}

export function normalizeBundlePath(rawPath: string): { bundleJsonPath: string; bundleDir: string } {
  const clean = rawPath.trim().replace(/[\\/]+$/, "");
  if (clean.toLowerCase().endsWith(".json")) {
    const idx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
    const dir = idx >= 0 ? clean.slice(0, idx) : ".";
    return { bundleJsonPath: clean, bundleDir: dir };
  }
  const sep = clean.includes("\\") && !clean.includes("/") ? "\\" : "/";
  return {
    bundleJsonPath: `${clean}${sep}bundle.json`,
    bundleDir: clean,
  };
}

export function joinBundleMediaPath(bundleDir: string, relativeOrAbs: string): string {
  const rel = relativeOrAbs.trim();
  if (/^([a-zA-Z]:[\\/]|\/)/.test(rel)) return rel;
  const cleanDir = bundleDir.replace(/[\\/]+$/, "");
  const cleanRel = rel.replace(/^[.\\/]+/, "");
  return `${cleanDir}/${cleanRel}`.replace(/\\/g, "/");
}

export function parseRecordingBundleJson(raw: string): RecordingBundleV1 {
  const parsed = JSON.parse(raw.replace(/^\uFEFF/, "")) as RecordingBundleV1;
  if (!parsed || parsed.schemaVersion !== 1 || !parsed.bundleId || !parsed.tracks?.screen?.file) {
    throw new Error("无效的录制包清单 bundle.json（缺少 schemaVersion=1 / bundleId / tracks.screen）");
  }
  return parsed;
}

export function parseRecordingEventsJsonl(raw: string): RecordingEventV1[] {
  const out: RecordingEventV1[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const ev = JSON.parse(trimmed) as RecordingEventV1;
      if (typeof ev.tSec === "number" && typeof ev.type === "string") {
        out.push(ev);
      }
    } catch {
      // Skip malformed partial trailing line
    }
  }
  return out;
}

function clamp01(v: number): number {
  return Math.max(0.05, Math.min(0.95, Number(v.toFixed(4))));
}

export function summarizeRecordingEvents(
  bundle: RecordingBundleV1,
  events: RecordingEventV1[],
): RecordingEventSummary {
  const durationSec = Math.max(
    1,
    Number(
      (
        bundle.durationSec ??
        bundle.tracks.screen.durationSec ??
        bundle.tracks.mic?.durationSec ??
        events.reduce((m, e) => Math.max(m, e.tSec), 0) ??
        10
      ).toFixed(3),
    ),
  );

  const clicks = events
    .filter(
      (e) =>
        e.type === "mouse_down" &&
        typeof e.x === "number" &&
        typeof e.y === "number" &&
        e.inBounds !== false,
    )
    .sort((a, b) => a.tSec - b.tSec);

  // Cluster nearby clicks within 3.0s & 0.25 normalized distance into smooth focus-zoom windows
  const focusZooms: FocusZoomSuggestion[] = [];
  let cluster: RecordingEventV1[] = [];
  const flushCluster = () => {
    if (cluster.length === 0) return;
    const avgX = cluster.reduce((s, e) => s + (e.x ?? 0.5), 0) / cluster.length;
    const avgY = cluster.reduce((s, e) => s + (e.y ?? 0.5), 0) / cluster.length;
    const startSec = Math.max(0, Number((cluster[0]!.tSec - 0.35).toFixed(2)));
    const endSec = Math.min(durationSec, Number((cluster[cluster.length - 1]!.tSec + 1.65).toFixed(2)));
    if (endSec - startSec >= 0.8) {
      const prev = focusZooms[focusZooms.length - 1];
      if (prev && startSec <= prev.endSec + 0.4) {
        prev.endSec = Math.max(prev.endSec, endSec);
        prev.clickCount += cluster.length;
      } else {
        focusZooms.push({
          startSec,
          endSec,
          x: clamp01(avgX),
          y: clamp01(avgY),
          zoom: 1.5,
          clickCount: cluster.length,
        });
      }
    }
    cluster = [];
  };

  for (const c of clicks) {
    if (cluster.length === 0) {
      cluster.push(c);
      continue;
    }
    const last = cluster[cluster.length - 1]!;
    const dt = c.tSec - last.tSec;
    const dist = Math.hypot((c.x ?? 0.5) - (last.x ?? 0.5), (c.y ?? 0.5) - (last.y ?? 0.5));
    if (dt <= 2.8 && dist <= 0.28) {
      cluster.push(c);
    } else {
      flushCluster();
      cluster.push(c);
    }
  }
  flushCluster();

  const hotkeys: HotkeySuggestion[] = [];
  for (const e of events) {
    if (e.type !== "hotkey" || !e.displayCombo) continue;
    const last = hotkeys[hotkeys.length - 1];
    if (last && Math.abs(e.tSec - last.tSec) < 0.8 && last.displayCombo === e.displayCombo) {
      continue;
    }
    const parts = e.displayCombo
      .split("+")
      .map((p) => p.trim())
      .filter(Boolean);
    const startSec = Math.max(0, Number(e.tSec.toFixed(2)));
    const endSec = Math.min(durationSec, Number((startSec + 1.8).toFixed(2)));
    if (endSec - startSec >= 0.4) {
      hotkeys.push({
        tSec: startSec,
        endSec,
        displayCombo: e.displayCombo,
        keys: parts.length > 0 ? parts : [e.displayCombo],
      });
    }
  }

  const markers: MarkerSuggestion[] = events
    .filter((e) => e.type === "marker")
    .map((e, idx) => ({
      tSec: Math.max(0, Number(e.tSec.toFixed(2))),
      label: (e.label && e.label.trim()) || `标记点 #${idx + 1}`,
    }));

  return {
    totalEvents: events.length,
    durationSec,
    cursorBakedIn: Boolean(bundle.display.cursorBakedIn),
    clickCount: clicks.length,
    focusZooms: focusZooms.slice(0, 24),
    hotkeys: hotkeys.slice(0, 32),
    markers,
  };
}

export function buildDraftProjectFromRecordingBundle(
  bundle: RecordingBundleV1,
  bundleDir: string,
  events: RecordingEventV1[],
  options?: {
    aspect?: "16:9" | "9:16";
    autoZoom?: boolean;
    autoKeystrokeBadges?: boolean;
  },
): {
  project: MappieProject;
  reviewDoc: ReviewNotesDocument;
  summary: RecordingEventSummary;
} {
  const summary = summarizeRecordingEvents(bundle, events);
  const aspect = options?.aspect ?? bundle.suggestedPreset?.aspect ?? "16:9";
  const autoZoom = options?.autoZoom !== false;
  const autoKeystroke = options?.autoKeystrokeBadges !== false;
  const dur = summary.durationSec;

  const zoomTracks = autoZoom
    ? summary.focusZooms.map((fz) => ({
        startSec: fz.startSec,
        endSec: fz.endSec,
        x: fz.x,
        y: fz.y,
        zoom: fz.zoom,
        easeSec: 0.35,
        timebase: "media" as const,
      }))
    : undefined;

  const cursorTrack =
    !bundle.display.cursorBakedIn && bundle.events?.file
      ? {
          file: joinBundleMediaPath(bundleDir, bundle.events.file),
          style: bundle.recorder.platform.toLowerCase().includes("win")
            ? ("windows" as const)
            : ("macos" as const),
          scale: 1,
          clickRipple: true,
          smoothMs: 45,
          hideIdleSec: 0,
          timeOffsetSec: 0,
        }
      : undefined;

  const videoClips: VideoClipOverlay[] = [
    {
      id: "rec_screen_main",
      file: joinBundleMediaPath(bundleDir, bundle.tracks.screen.file),
      caption: bundle.display.windowTitle || "Screen Capture",
      layout: "fullscreen",
      fit: "contain",
      trimInSec: 0,
      playbackRate: 1,
      volume: 1,
      muted: true,
      opacity: 1,
      zIndex: 0,
      ...(zoomTracks && zoomTracks.length > 0 ? { zoomTracks } : {}),
      ...(cursorTrack ? { cursorTrack } : {}),
      from: { sec: Number(Math.max(0, bundle.tracks.screen.startOffsetSec || 0).toFixed(3)) },
      to: { sec: dur },
    },
  ];

  const cam = bundle.tracks.camera;
  const camLayout = bundle.suggestedPreset?.defaultCameraLayout ?? "pip-right";
  if (cam && cam.file && camLayout !== "none") {
    videoClips.push({
      id: "rec_camera_pip",
      file: joinBundleMediaPath(bundleDir, cam.file),
      caption: "Camera",
      layout: camLayout,
      fit: "cover",
      trimInSec: 0,
      playbackRate: 1,
      volume: 0,
      muted: true,
      opacity: 1,
      mask: "rounded",
      radius: 28,
      shadow: true,
      borderColor: "theme-accent",
      borderWidth: 2,
      zIndex: 12,
      from: { sec: Number(Math.max(0, cam.startOffsetSec || 0).toFixed(3)) },
      to: { sec: dur },
    });
  }

  // Zoom is now clip-local (`rec_screen_main.zoomTracks`) so overlay motion cards, captions,
  // and camera PiP are never distorted when the screen recording pushes in.
  const effects: EffectItem[] = [];

  const motionCards: MotionCardItem[] = [];
  if (autoKeystroke) {
    summary.hotkeys.forEach((hk, idx) => {
      motionCards.push({
        id: `rec_hk_${idx + 1}`,
        template: "keystroke-badge",
        kicker: bundle.display.appName || "Shortcut",
        title: hk.displayCombo,
        items: hk.keys.map((label) => ({ label })),
        anchor: "lower-third",
        backdropDim: 0,
        from: { sec: hk.tSec },
        to: { sec: hk.endSec },
      });
    });
  }

  const micFile = bundle.tracks.mic?.file
    ? joinBundleMediaPath(bundleDir, bundle.tracks.mic.file)
    : undefined;

  const project = MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: bundle.bundleId,
      title: bundle.title?.trim() || `录屏粗剪 · ${bundle.bundleId}`,
      fps: Math.min(60, Math.max(24, Math.round(bundle.tracks.screen.fps || 30))),
      aspect,
      resolution: aspect === "9:16" ? [1080, 1920] : [1920, 1080],
      renderMode: "2d",
    },
    map: {
      enabled: false,
      projection: { type: "laea", lon0: 104.5, lat0: 35.0 },
      bounds: [72, 16, 136, 54],
      elevation: { source: "terrarium", exaggeration: 2.0, reliefHeightKm: 20 },
      lighting: {
        sunAzimuthDeg: 315,
        sunAltitudeDeg: 35,
        shadowSoftness: 0.45,
        ambientOcclusion: 0.55,
      },
      stylePreset: "mappie-classic-dark",
      rivers: { enabled: false, minScaleRank: 7 },
      inset: { enabled: false, preset: "south-china-sea", position: "bottom-left" },
    },
    factions: {},
    places: [],
    routes: [],
    media: [],
    scenes: [
      {
        id: "S01",
        title: bundle.title?.trim() || "录制主轨",
        yearLabel: "",
        dateLabel: "",
        leadSec: 0,
        tailSec: 0,
        voice: {
          ...(micFile ? { file: micFile } : {}),
          durationSec: dur,
          narration: "",
          captions: [],
        },
        camera: [
          {
            at: { pct: 0 },
            center: [104.5, 35.0],
            widthKm: 3600,
            pitchDeg: 0,
            ease: "easeInOutCubic",
          },
        ],
        visiblePlaces: [],
        videoClips,
        ...(effects.length > 0 ? { effects } : {}),
        ...(motionCards.length > 0 ? { motionCards } : {}),
      },
    ],
    audio: {
      ...(bundle.tracks.systemAudio?.file
        ? {
            bgm: {
              file: joinBundleMediaPath(bundleDir, bundle.tracks.systemAudio.file),
              loop: false,
              duckGain: 0.6,
              openGain: 0.8,
              fadeSec: 0.2,
            },
          }
        : {}),
      targetLufs: -14.0,
      truePeakDb: -1.5,
    },
  });

  const notes: ReviewNote[] = summary.markers.map((mk, idx) => ({
    id: `r-${String(idx + 1).padStart(3, "0")}`,
    timeSec: mk.tSec,
    sceneId: "S01",
    sceneTitle: project.scenes[0]!.title,
    aspect,
    comment: `[录中打点] ${mk.label}`,
    status: "open",
    createdAt: bundle.createdAt || new Date().toISOString(),
  }));

  return {
    project,
    reviewDoc: {
      schemaVersion: 1,
      projectId: project.meta.id,
      projectTitle: project.meta.title,
      notes,
    },
    summary,
  };
}
