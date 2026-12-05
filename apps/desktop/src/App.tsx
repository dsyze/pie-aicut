import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapPieEngine, type EngineStatus, type GeoJsonFeatureCollection, type WaterGeoPack } from "@mappie/engine";
import {
  computeProjectTimeline,
  createChinaStarterProject,
  MappieProjectSchema,
  type MappieProject,
  type StylePreset,
} from "@mappie/schema";
import {
  AlertTriangle,
  Camera,
  Download,
  Film,
  FolderOpen,
  Layers,
  MapPin,
  Mountain,
  Pause,
  Play,
  Route as RouteIcon,
  RotateCcw,
  Sliders,
  Smartphone,
  Monitor,
  Sun,
} from "lucide-react";
import {
  finishExportSession,
  isTauriRuntime,
  loadXinhaiFromHost,
  probeFfmpeg,
  startExportSession,
} from "./tauri-bridge";

type SampleKey = "starter" | "xinhai";
type QualityPreset = "z5" | "z6" | "z7";

const QUALITY_CONFIG: Record<QualityPreset, { label: string; zoom: number; width: number; height: number }> = {
  z5: { label: "z5 快速", zoom: 5, width: 1024, height: 640 },
  z6: { label: "z6 3K", zoom: 6, width: 2560, height: 1600 },
  z7: { label: "z7 影视 4K", zoom: 7, width: 4096, height: 2560 },
};

let waterPackPromise: Promise<WaterGeoPack | null> | null = null;
function loadAsiaWaterPack(): Promise<WaterGeoPack | null> {
  if (!waterPackPromise) {
    waterPackPromise = fetch("/geodata/asia-water.json")
      .then((r) => (r.ok ? (r.json() as Promise<WaterGeoPack>) : null))
      .catch(() => null);
  }
  return waterPackPromise;
}

const STYLE_PRESETS: Array<{ id: StylePreset; name: string; desc: string; swatch: string }> = [
  { id: "mappie-classic-dark", name: "经典历史暗调", desc: "深海蓝 + 暖棕高程，地图饼主频道质感", swatch: "from-[#1d3147] via-[#756a54] to-[#d6cfc2]" },
  { id: "parchment-antique", name: "羊皮纸古图", desc: "暖纸底 + 墨棕晕渲，适合古代史叙事", swatch: "from-[#c2c7bf] via-[#dfcfb7] to-[#a38a6b]" },
  { id: "tactical-slate", name: "冷峻战术版", desc: "低饱和冷灰浮雕，突出阵营与箭头路线", swatch: "from-[#171f2b] via-[#464c52] to-[#8a8f94]" },
];

function formatTimecode(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

export default function App() {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<MapPieEngine | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const [sampleKey, setSampleKey] = useState<SampleKey>("starter");
  const [project, setProject] = useState<MappieProject>(() => createChinaStarterProject());
  const [ready, setReady] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState("正在初始化 WebGPU 引擎与 Terrarium 卫星高程...");
  const [status, setStatus] = useState<EngineStatus | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [aspectMode, setAspectMode] = useState<"16:9" | "9:16">("16:9");
  const [renderMode, setRenderMode] = useState<"2d" | "2.5d">("2d");
  const [stylePreset, setStylePreset] = useState<StylePreset>("mappie-classic-dark");
  const [showCollisions, setShowCollisions] = useState(true);
  const [sunAzimuth, setSunAzimuth] = useState(315);
  const [sunAltitude, setSunAltitude] = useState(30);
  const [exaggeration, setExaggeration] = useState(4.0);
  const [reliefHeightKm, setReliefHeightKm] = useState(28);
  const [shadowSoftness, setShadowSoftness] = useState(0.45);
  const [ambientOcclusion, setAmbientOcclusion] = useState(0.65);
  const [qualityPreset, setQualityPreset] = useState<QualityPreset>("z7");
  const qualityRef = useRef<QualityPreset>("z7");
  const geoJsonRef = useRef<GeoJsonFeatureCollection | null>(null);
  const projectRef = useRef<MappieProject>(project);
  const [encoderLabel, setEncoderLabel] = useState("探测中...");
  const [exportProgress, setExportProgress] = useState<string | null>(null);

  const timeline = useMemo(() => computeProjectTimeline(project), [project]);

  const applyProjectToEngine = useCallback(
    async (nextProject: MappieProject, geoJson: GeoJsonFeatureCollection | null, qOverride?: QualityPreset) => {
      const engine = engineRef.current;
      if (!engine) return;
      const q = qOverride ?? qualityRef.current;
      qualityRef.current = q;
      geoJsonRef.current = geoJson;
      const cfg = QUALITY_CONFIG[q];

      setReady(false);
      setLoadingMsg(`正在加载 Natural Earth 水系与 Terrarium ${cfg.label} 高程瓦片...`);
      const waterGeo = await loadAsiaWaterPack();
      const grid = await engine.loadProject(nextProject, geoJson, {
        isTauri: isTauriRuntime(),
        gridWidth: cfg.width,
        gridHeight: cfg.height,
        zoom: cfg.zoom,
        waterGeo,
        onProgress: (loaded, total) => {
          setLoadingMsg(`正在加载 Terrarium 高程瓦片 (${loaded}/${total})...`);
        },
      });
      setProject(nextProject);
      projectRef.current = nextProject;
      setRenderMode(nextProject.meta.renderMode);
      setStylePreset(nextProject.map.stylePreset);
      setSunAzimuth(nextProject.map.lighting.sunAzimuthDeg);
      setSunAltitude(nextProject.map.lighting.sunAltitudeDeg);
      setExaggeration(nextProject.map.elevation.exaggeration);
      setReliefHeightKm(nextProject.map.elevation.reliefHeightKm);
      setShadowSoftness(nextProject.map.lighting.shadowSoftness);
      setAmbientOcclusion(nextProject.map.lighting.ambientOcclusion);
      setCurrentTime(0);
      setPlaying(false);
      setStatus(engine.getStatus());
      setLoadingMsg(
        grid.sourceStatus === "live-terrarium"
          ? `已加载 ${grid.tileCount} 块实时 Terrarium 高程瓦片`
          : "离线回退高程模式",
      );
      setReady(true);
    },
    [],
  );

  // Initialize Three.js WebGPURenderer once on mount
  useEffect(() => {
    let disposed = false;
    const container = stageContainerRef.current;
    if (!container) return;

    const engine = new MapPieEngine();
    engineRef.current = engine;

    (async () => {
      const rect = container.getBoundingClientRect();
      await engine.init(container, Math.max(640, rect.width || 1280), Math.max(360, rect.height || 720));
      if (disposed) {
        engine.dispose();
        return;
      }
      const starter = createChinaStarterProject();
      await applyProjectToEngine(starter, null);

      const ff = await probeFfmpeg();
      if (!disposed) {
        setEncoderLabel(ff.available ? ff.preferredEncoder : isTauriRuntime() ? "未找到 FFmpeg" : "浏览器预览模式");
      }

      // Automation / headless benchmark debug bridge
      (window as unknown as { __mappieDebug?: unknown }).__mappieDebug = {
        waitForReady: () => Boolean(engineRef.current && engineRef.current.getStatus().tileCount >= 0),
        loadSample: async (key: SampleKey) => {
          if (key === "starter") {
            await applyProjectToEngine(createChinaStarterProject(), null);
          } else {
            const bundle = await loadXinhaiFromHost();
            const parsed = MappieProjectSchema.parse(JSON.parse(bundle.projectJson));
            const geo = bundle.territoriesGeojson ? (JSON.parse(bundle.territoriesGeojson) as GeoJsonFeatureCollection) : null;
            await applyProjectToEngine(parsed, geo);
          }
          setSampleKey(key);
          return engine.getStatus();
        },
        resize: (w: number, h: number) => engine.resize(w, h),
        setOverlayVisible: (v: boolean) => engine.setOverlayVisible(v),
        setManualCamera: (override: Parameters<MapPieEngine["setManualCamera"]>[0]) => {
          engine.setManualCamera(override);
          return engine.getStatus();
        },
        setQuality: async (q: QualityPreset) => {
          setQualityPreset(q);
          await applyProjectToEngine(projectRef.current, geoJsonRef.current, q);
          return engine.getStatus();
        },
        setParams: (patch: Parameters<MapPieEngine["setProjectParams"]>[0]) => {
          engine.setProjectParams(patch);
          return engine.getStatus();
        },
        renderAt: (tSec: number) => engine.renderAt(tSec),
        renderCurrent: () => engine.renderCurrent(),
        capturePNG: () => engine.capturePNGDataUrl(),
        captureRGBABase64: () => {
          const rgba = engine.captureCompositeRGBA();
          let binary = "";
          const chunk = 0x8000;
          for (let i = 0; i < rgba.length; i += chunk) {
            binary += String.fromCharCode(...rgba.subarray(i, i + chunk));
          }
          return btoa(binary);
        },
        getStatus: () => engine.getStatus(),
      };
    })().catch((err) => {
      console.error("Engine init error:", err);
      setLoadingMsg(`初始化失败: ${String(err)}`);
    });

    return () => {
      disposed = true;
      engine.dispose();
      engineRef.current = null;
    };
  }, [applyProjectToEngine]);

  // Resize viewport when container or aspectMode changes
  useEffect(() => {
    const engine = engineRef.current;
    const container = stageContainerRef.current;
    if (!engine || !container) return;
    const updateSize = () => {
      const parent = container.parentElement;
      if (!parent) return;
      const pw = parent.clientWidth - 24;
      const ph = parent.clientHeight - 24;
      const targetRatio = aspectMode === "16:9" ? 16 / 9 : 9 / 16;
      let w = pw;
      let h = w / targetRatio;
      if (h > ph) {
        h = ph;
        w = h * targetRatio;
      }
      container.style.width = `${Math.floor(w)}px`;
      container.style.height = `${Math.floor(h)}px`;
      engine.resize(Math.floor(w), Math.floor(h));
      engine.setProjectParams({ showSafeZone: aspectMode === "9:16" });
    };
    updateSize();
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, [aspectMode, ready]);

  // Sync shader & overlay parameters in real time
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !ready) return;
    engine.setProjectParams({
      renderMode,
      stylePreset,
      sunAzimuthDeg: sunAzimuth,
      sunAltitudeDeg: sunAltitude,
      exaggeration,
      reliefHeightKm,
      shadowSoftness,
      ambientOcclusion,
      showCollisions,
    });
    setStatus(engine.getStatus());
  }, [
    ready,
    renderMode,
    stylePreset,
    sunAzimuth,
    sunAltitude,
    exaggeration,
    reliefHeightKm,
    shadowSoftness,
    ambientOcclusion,
    showCollisions,
  ]);

  // Playback loop
  useEffect(() => {
    if (!playing || !ready) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      setCurrentTime((prev) => {
        const next = prev + dt;
        const wrapped = next >= timeline.totalDurationSec ? 0 : next;
        const engine = engineRef.current;
        if (engine) {
          engine.setManualCamera(null);
          setStatus(engine.renderAt(wrapped));
        }
        return wrapped;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, ready, timeline.totalDurationSec]);

  const handleScrub = (tSec: number) => {
    setPlaying(false);
    setCurrentTime(tSec);
    const engine = engineRef.current;
    if (engine) {
      engine.setManualCamera(null);
      setStatus(engine.renderAt(tSec));
    }
  };

  const handleSwitchSample = async (key: SampleKey) => {
    if (key === "starter") {
      setSampleKey("starter");
      await applyProjectToEngine(createChinaStarterProject(), null);
      return;
    }
    try {
      const bundle = await loadXinhaiFromHost();
      const parsed = MappieProjectSchema.parse(JSON.parse(bundle.projectJson));
      const geo = bundle.territoriesGeojson ? (JSON.parse(bundle.territoriesGeojson) as GeoJsonFeatureCollection) : null;
      setSampleKey("xinhai");
      await applyProjectToEngine(parsed, geo);
    } catch (err) {
      alert(String(err));
    }
  };

  const handleSnapshot = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const url = engine.capturePNGDataUrl();
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.meta.id}-${renderMode}.png`;
    a.click();
  };

  const handleExportMp4 = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!isTauriRuntime()) {
      alert("当前运行在纯浏览器预览模式，请使用 `pnpm tauri:dev` 或运行 `pnpm benchmark:export` 进行 1080p FFmpeg 硬件编码导出。");
      return;
    }
    try {
      setPlaying(false);
      const w = aspectMode === "16:9" ? 1920 : 1080;
      const h = aspectMode === "16:9" ? 1080 : 1920;
      const fps = project.meta.fps;
      const totalFrames = Math.min(300, timeline.totalFrames); // Demo cap in UI; CLI exports full
      const outPath = `E:/mappie-studio/out/${project.meta.id}-1080p.mp4`;
      const session = await startExportSession({ width: w, height: h, fps, totalFrames, outPath });
      engine.resize(w, h);
      engine.setManualCamera(null);

      for (let f = 0; f < totalFrames; f++) {
        engine.renderAt(f / fps);
        const rgba = engine.captureCompositeRGBA();
        await fetch(`http://127.0.0.1:${session.port}/frame`, {
          method: "POST",
          headers: { "X-Mappie-Token": session.token },
          body: rgba.buffer as ArrayBuffer,
        });
        if (f % 15 === 0) {
          setExportProgress(`导出中 (${session.encoder}): ${f}/${totalFrames}`);
        }
      }
      await fetch(`http://127.0.0.1:${session.port}/finish`, {
        method: "POST",
        headers: { "X-Mappie-Token": session.token },
      });
      const res = await finishExportSession();
      setExportProgress(`导出完成 (${res.framesWritten} 帧) -> ${res.outPath}`);
      setTimeout(() => setExportProgress(null), 6000);
    } catch (err) {
      setExportProgress(`导出失败: ${String(err)}`);
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col bg-[#0e131a] text-[#e7e2d8]">
      {/* Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#131922] px-4">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#3f9a8c]" />
            <span className="font-mono text-sm font-bold tracking-tight text-[#f4efe6]">MapPie Studio</span>
            <span className="rounded bg-[#3f9a8c]/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#86d0c2]">
              WebGPU + TSL
            </span>
          </div>

          <div className="ml-3 flex items-center rounded-md border border-white/10 bg-[#0d1218] p-0.5 text-xs">
            <button
              onClick={() => handleSwitchSample("starter")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 transition ${
                sampleKey === "starter" ? "bg-[#222d3b] text-[#f4efe6]" : "text-[#9ca3af] hover:text-white"
              }`}
            >
              <Mountain className="h-3.5 w-3.5" /> 中国地形演示
            </button>
            <button
              onClick={() => handleSwitchSample("xinhai")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 transition ${
                sampleKey === "xinhai" ? "bg-[#222d3b] text-[#f4efe6]" : "text-[#9ca3af] hover:text-white"
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" /> 辛亥革命 39 场基准
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {/* 2D / 2.5D Switch */}
          <div className="flex rounded-md border border-white/10 bg-[#0d1218] p-0.5">
            <button
              onClick={() => setRenderMode("2d")}
              className={`rounded px-2.5 py-1 font-mono font-semibold ${
                renderMode === "2d" ? "bg-[#3f9a8c] text-[#0b1218]" : "text-[#9ca3af]"
              }`}
            >
              2D 平面
            </button>
            <button
              onClick={() => setRenderMode("2.5d")}
              className={`rounded px-2.5 py-1 font-mono font-semibold ${
                renderMode === "2.5d" ? "bg-[#e8c87a] text-[#0b1218]" : "text-[#9ca3af]"
              }`}
            >
              2.5D 浮雕
            </button>
          </div>

          {/* 16:9 / 9:16 Switch */}
          <div className="flex rounded-md border border-white/10 bg-[#0d1218] p-0.5">
            <button
              onClick={() => setAspectMode("16:9")}
              className={`flex items-center gap-1 rounded px-2 py-1 ${
                aspectMode === "16:9" ? "bg-[#222d3b] text-white" : "text-[#9ca3af]"
              }`}
            >
              <Monitor className="h-3.5 w-3.5" /> 16:9
            </button>
            <button
              onClick={() => setAspectMode("9:16")}
              className={`flex items-center gap-1 rounded px-2 py-1 ${
                aspectMode === "9:16" ? "bg-[#222d3b] text-white" : "text-[#9ca3af]"
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" /> 9:16
            </button>
          </div>

          <button
            onClick={() => setShowCollisions((v) => !v)}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 ${
              showCollisions ? "border-[#e8c87a]/40 bg-[#e8c87a]/10 text-[#e8c87a]" : "border-white/10 text-[#9ca3af]"
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            防重叠 ({status?.collisionCount ?? 0})
          </button>

          <button
            onClick={() => {
              engineRef.current?.setManualCamera(null);
              setStatus(engineRef.current?.renderAt(currentTime) ?? null);
            }}
            title="重置镜头到当前时间轴"
            className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a222d] px-2.5 py-1 text-[#d1d5db] hover:bg-[#232e3d]"
          >
            <RotateCcw className="h-3.5 w-3.5" /> 归位
          </button>

          <button
            onClick={handleSnapshot}
            className="flex items-center gap-1.5 rounded-md border border-white/10 bg-[#1a222d] px-2.5 py-1 text-[#d1d5db] hover:bg-[#232e3d]"
          >
            <Camera className="h-3.5 w-3.5" /> 截帧
          </button>

          <button
            onClick={handleExportMp4}
            className="flex items-center gap-1.5 rounded-md bg-[#3f9a8c] px-3 py-1 font-semibold text-[#0b1218] hover:bg-[#4eb3a3]"
          >
            <Download className="h-3.5 w-3.5" /> 导出 1080p MP4
          </button>
        </div>
      </header>

      {/* Main 3-Column Workspace */}
      <div className="flex min-h-0 flex-1">
        {/* Left Panel: Scenes, Factions & Places */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-white/10 bg-[#111720]">
          <div className="border-b border-white/10 px-3 py-2.5 text-xs font-semibold tracking-wide text-[#9ca3af]">
            场次分镜 ({project.scenes.length})
          </div>
          <div className="flex-1 space-y-1 overflow-y-auto p-2">
            {timeline.scenes.map((ts) => {
              const active = currentTime >= ts.startSec && currentTime < ts.endSec;
              return (
                <button
                  key={ts.scene.id}
                  onClick={() => handleScrub(ts.startSec + ts.scene.leadSec)}
                  className={`w-full rounded-md border px-2.5 py-2 text-left text-xs transition ${
                    active
                      ? "border-[#3f9a8c]/60 bg-[#3f9a8c]/15 text-white"
                      : "border-transparent bg-[#161e29]/60 text-[#cbd5e1] hover:border-white/10"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-[#e8c87a]">{ts.scene.id}</span>
                    <span className="font-mono text-[10px] text-[#94a3b8]">{formatTimecode(ts.startSec)}</span>
                  </div>
                  <div className="mt-1 line-clamp-1 text-[11px] text-[#94a3b8]">
                    {ts.scene.voice.narration || ts.scene.title}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="border-t border-white/10 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#9ca3af]">
              <MapPin className="h-3.5 w-3.5" /> 城市与路线 ({project.places.length} 点 / {project.routes.length} 线)
            </div>
            <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
              {project.places.slice(0, 18).map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    engineRef.current?.setManualCamera({
                      center: [p.lon, p.lat],
                      widthKm: 750,
                      pitchDeg: renderMode === "2.5d" ? 40 : 0,
                    });
                    setStatus(engineRef.current?.getStatus() ?? null);
                  }}
                  className="rounded border border-white/10 bg-[#18202c] px-1.5 py-0.5 text-[11px] text-[#d1d5db] hover:border-[#3f9a8c]"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Center Stage: 60fps WebGPU Canvas */}
        <main className="relative flex min-w-0 flex-1 items-center justify-center bg-[#090d12]">
          <div
            ref={stageContainerRef}
            onMouseDown={(e) => {
              dragRef.current = { x: e.clientX, y: e.clientY };
            }}
            onMouseMove={(e) => {
              if (!dragRef.current || !engineRef.current) return;
              const dx = e.clientX - dragRef.current.x;
              const dy = e.clientY - dragRef.current.y;
              dragRef.current = { x: e.clientX, y: e.clientY };
              engineRef.current.panByPixels(dx, dy);
              setStatus(engineRef.current.getStatus());
            }}
            onMouseUp={() => {
              dragRef.current = null;
            }}
            onMouseLeave={() => {
              dragRef.current = null;
            }}
            onWheel={(e) => {
              e.preventDefault();
              engineRef.current?.zoomByFactor(e.deltaY > 0 ? 1.12 : 0.89);
              setStatus(engineRef.current?.getStatus() ?? null);
            }}
            className="relative cursor-grab overflow-hidden rounded-lg border border-white/10 shadow-2xl active:cursor-grabbing"
          />

          {!ready && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#090d12]/80">
              <div className="rounded-lg border border-white/10 bg-[#141b24] px-5 py-3 text-sm text-[#e8c87a]">
                {loadingMsg}
              </div>
            </div>
          )}

          {/* Bottom-right Telemetry Pill */}
          {status && (
            <div className="pointer-events-none absolute right-5 bottom-4 flex items-center gap-3 rounded-md border border-white/10 bg-[#0e141c]/85 px-3 py-1.5 font-mono text-[11px] text-[#cbd5e1] backdrop-blur">
              <span className="text-[#86d0c2]">{status.backend.toUpperCase()}</span>
              <span>·</span>
              <span>{status.elevationSource === "live-terrarium" ? `Terrarium DEM (${status.tileCount} 瓦片)` : "离线回退"}</span>
              <span>·</span>
              <span>视野 {Math.round(status.widthKm)} km</span>
              <span>·</span>
              <span>{status.renderMs} ms/帧</span>
            </div>
          )}

          {exportProgress && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 rounded-md border border-[#3f9a8c] bg-[#111923]/95 px-4 py-2 font-mono text-xs text-[#86d0c2] shadow-lg">
              {exportProgress}
            </div>
          )}
        </main>

        {/* Right Panel: Real-time TSL Shader & Lighting Inspector */}
        <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-l border-white/10 bg-[#111720] p-3.5">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-wide text-[#9ca3af]">
            <Layers className="h-3.5 w-3.5 text-[#3f9a8c]" /> 风格预设（光影与设色解耦）
          </div>
          <div className="space-y-2">
            {STYLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                onClick={() => setStylePreset(preset.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg border p-2 text-left transition ${
                  stylePreset === preset.id
                    ? "border-[#3f9a8c] bg-[#3f9a8c]/12"
                    : "border-white/10 bg-[#161e29] hover:border-white/25"
                }`}
              >
                <div className={`h-8 w-8 shrink-0 rounded bg-gradient-to-br ${preset.swatch}`} />
                <div>
                  <div className="text-xs font-semibold text-[#f4efe6]">{preset.name}</div>
                  <div className="text-[10px] text-[#94a3b8]">{preset.desc}</div>
                </div>
              </button>
            ))}
          </div>

          <div className="my-4 border-t border-white/10" />

          <div className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-wide text-[#9ca3af]">
            <Mountain className="h-3.5 w-3.5 text-[#3f9a8c]" /> 地形精度
          </div>
          <div className="mb-4 grid grid-cols-3 gap-1 rounded-md border border-white/10 bg-[#0d1218] p-1 text-[11px]">
            {(["z5", "z6", "z7"] as QualityPreset[]).map((q) => (
              <button
                key={q}
                onClick={async () => {
                  if (q === qualityPreset) return;
                  setQualityPreset(q);
                  await applyProjectToEngine(project, geoJsonRef.current, q);
                }}
                className={`rounded px-1.5 py-1 font-mono transition ${
                  qualityPreset === q ? "bg-[#3f9a8c] font-semibold text-[#0b1218]" : "text-[#94a3b8] hover:text-white"
                }`}
              >
                {QUALITY_CONFIG[q].label}
              </button>
            ))}
          </div>

          <div className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-wide text-[#9ca3af]">
            <Sun className="h-3.5 w-3.5 text-[#e8c87a]" /> 实时 3D 地形光照（TSL 零重渲）
          </div>
          <div className="space-y-3 text-xs">
            <SliderRow label="太阳方位角" value={sunAzimuth} min={0} max={360} step={1} unit="°" onChange={setSunAzimuth} />
            <SliderRow label="太阳高度角" value={sunAltitude} min={8} max={80} step={1} unit="°" onChange={setSunAltitude} />
            <SliderRow label="地形立体夸张" value={exaggeration} min={0.5} max={6.0} step={0.1} unit="x" onChange={setExaggeration} />
            <SliderRow label="软阴影强度" value={shadowSoftness} min={0} max={1} step={0.05} unit="" onChange={setShadowSoftness} />
            <SliderRow label="山谷 AO 遮蔽" value={ambientOcclusion} min={0} max={1} step={0.05} unit="" onChange={setAmbientOcclusion} />
            {renderMode === "2.5d" && (
              <SliderRow label="2.5D 浮雕高度" value={reliefHeightKm} min={5} max={80} step={1} unit="km" onChange={setReliefHeightKm} />
            )}
          </div>

          <div className="my-4 border-t border-white/10" />

          <div className="space-y-1.5 rounded-lg border border-white/10 bg-[#151d28] p-2.5 text-[11px] text-[#94a3b8]">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 font-semibold text-[#cbd5e1]">
                <Sliders className="h-3 w-3" /> 编码器状态
              </span>
              <span className="font-mono text-[#86d0c2]">{encoderLabel}</span>
            </div>
            <div>拖拽画布平移 · 滚轮无极推拉</div>
          </div>
        </aside>
      </div>

      {/* Bottom Multi-Track Timeline */}
      <footer className="flex h-36 shrink-0 flex-col border-t border-white/10 bg-[#121821]">
        <div className="flex h-9 items-center justify-between border-b border-white/10 px-4 text-xs">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setPlaying((p) => !p)}
              className="flex h-6 w-6 items-center justify-center rounded bg-[#3f9a8c] text-[#0b1218] hover:bg-[#52b8a8]"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <span className="font-mono text-[#f4efe6]">
              {formatTimecode(currentTime)} / {formatTimecode(timeline.totalDurationSec)}
            </span>
          </div>

          <div className="flex-1 px-6">
            <input
              type="range"
              min={0}
              max={timeline.totalDurationSec}
              step={1 / project.meta.fps}
              value={currentTime}
              onChange={(e) => handleScrub(Number(e.target.value))}
              className="w-full cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-3 font-mono text-[11px] text-[#94a3b8]">
            <span className="flex items-center gap-1">
              <Film className="h-3.5 w-3.5" /> {project.meta.fps} fps
            </span>
            <span className="flex items-center gap-1">
              <RouteIcon className="h-3.5 w-3.5" /> {project.routes.length} 路线
            </span>
          </div>
        </div>

        {/* Visual Track Lanes */}
        <div className="flex flex-1 flex-col justify-center gap-1.5 overflow-x-auto px-4 py-2">
          <div className="relative flex h-7 items-center overflow-hidden rounded bg-[#0c1117] px-1">
            {timeline.scenes.map((ts) => {
              const pctW = (ts.durationSec / Math.max(1, timeline.totalDurationSec)) * 100;
              const active = currentTime >= ts.startSec && currentTime < ts.endSec;
              return (
                <button
                  key={ts.scene.id}
                  onClick={() => handleScrub(ts.startSec)}
                  style={{ width: `${Math.max(2, pctW)}%` }}
                  className={`mx-0.5 h-5 truncate rounded px-1.5 text-left font-mono text-[10px] transition ${
                    active ? "bg-[#3f9a8c] font-bold text-[#0b1218]" : "bg-[#1d2735] text-[#cbd5e1] hover:bg-[#273447]"
                  }`}
                >
                  {ts.scene.id}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#94a3b8]">
            <span>当前旁白：{timeline.scenes.find((s) => currentTime >= s.startSec && currentTime < s.endSec)?.scene.voice.narration.slice(0, 68) ?? ""}</span>
            <span className="font-mono text-[#e8c87a]">帧 {Math.round(currentTime * project.meta.fps)} / {timeline.totalFrames}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

function SliderRow(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (val: number) => void;
}) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-[11px]">
        <span className="text-[#cbd5e1]">{props.label}</span>
        <span className="font-mono text-[#e8c87a]">
          {props.value}
          {props.unit}
        </span>
      </div>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="w-full cursor-pointer"
      />
    </div>
  );
}
