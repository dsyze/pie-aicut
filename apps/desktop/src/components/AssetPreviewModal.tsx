import { useEffect, useMemo, useRef, useState } from "react";
import type { AssetParamDef, AssetRecord } from "@mappie/schema";
import { Check, Columns2, Copy, Pause, Play, RotateCcw, Volume2, X } from "lucide-react";
import { AssetPreviewCanvas } from "./AssetPreviewCanvas";
import { DownloadActionButton } from "./DownloadCenter";
import { startAssetDownload } from "../editor/asset-manager";
import { useDownloadByKey } from "../editor/download-manager";
import { resolveAssetStoreUrl } from "../editor/font-loader";
import { useI18n } from "../i18n";

interface AssetPreviewModalProps {
  asset: AssetRecord;
  onClose: () => void;
}

function buildInitialParams(asset: AssetRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (asset.paramsSchema) {
    for (const [k, def] of Object.entries(asset.paramsSchema)) {
      out[k] = def.default;
    }
  }
  return out;
}

function buildUsageSnippet(asset: AssetRecord, params: Record<string, unknown>): string {
  if (asset.kind === "transition") {
    return JSON.stringify(
      {
        transitionOut: {
          asset: asset.uri,
          durationSec: 0.6,
          params,
        },
      },
      null,
      2,
    );
  }
  if (asset.kind === "effect") {
    return JSON.stringify(
      {
        op: "set_project_effects",
        effects: [
          {
            asset: asset.uri,
            enabled: true,
            params,
          },
        ],
      },
      null,
      2,
    );
  }
  if (asset.kind === "motion") {
    if (asset.id === "motion-media-entrance") {
      return JSON.stringify(
        {
          op: "upsert_image_clip",
          sceneId: "S01",
          clip: {
            id: "img_demo",
            file: "cutout.png",
            layout: "center",
            fit: "contain",
            enter: { kind: typeof params.enter === "string" ? params.enter : "pop", durationSec: 0.45 },
            exit: "fade",
            mask: typeof params.mask === "string" ? params.mask : "rounded",
            radius: params.mask === "rounded" ? 18 : 0,
            shadow: true,
            from: { pct: 0.1 },
            to: { pct: 0.9 },
          },
        },
        null,
        2,
      );
    }
    if (asset.id === "motion-media-camera") {
      return JSON.stringify(
        {
          op: "upsert_image_clip",
          sceneId: "S01",
          clip: {
            id: "img_camera",
            file: "photo.jpg",
            layout: "fullscreen",
            fit: "cover",
            motion: {
              kind: typeof params.motion === "string" ? params.motion : "ken-burns-in",
              intensity: typeof params.intensity === "number" ? params.intensity : 1,
            },
            from: { pct: 0 },
            to: { pct: 1 },
          },
        },
        null,
        2,
      );
    }
    if (asset.id === "motion-media-scroll") {
      return JSON.stringify(
        {
          op: "upsert_image_clip",
          sceneId: "S01",
          clip: {
            id: "img_scroll",
            file: "long-webpage.png",
            rect: [0.16, 0.08, 0.68, 0.8],
            fit: "scroll-y",
            enter: typeof params.enter === "string" ? params.enter : "wipe-up",
            radius: typeof params.radius === "number" ? params.radius : 16,
            shadow: true,
            borderColor: "theme-accent",
            borderWidth: 2.5,
            from: { pct: 0.05 },
            to: { pct: 0.95 },
          },
        },
        null,
        2,
      );
    }
    if (asset.id === "motion-media-punchin") {
      const peakScale = typeof params.scale === "number" ? params.scale : 1.26;
      const blurBg = typeof params.blurBg === "number" ? params.blurBg : 0;
      return JSON.stringify(
        {
          op: "upsert_video_clip",
          sceneId: "S01",
          clip: {
            id: "v_aroll",
            file: "a-roll.mp4",
            layout: "fullscreen",
            fit: "cover",
            ...(blurBg > 0 ? { blurPx: blurBg } : {}),
            keyframes: [
              { at: { sec: 0 }, scale: 1.0, y: 0 },
              { at: { keyword: "核心突破", offsetSec: -0.2 }, scale: 1.0, y: 0 },
              { at: { keyword: "核心突破", offsetSec: 0.2 }, scale: peakScale, y: -0.04, ease: "easeOutCubic" },
            ],
            from: { pct: 0 },
            to: { pct: 1 },
          },
        },
        null,
        2,
      );
    }
    const template = asset.id.replace(/^motion-/, "");
    const extra: Record<string, unknown> = {};
    if (template === "callout-spotlight") {
      extra.target = [0.35, 0.45];
      extra.targetRadius = 0.1;
      extra.subtitle = "细节标注说明";
    } else if (template === "bullet-list") {
      extra.listStyle = "check";
      extra.items = [
        { label: "要点一", detail: "补充说明", highlight: true },
        { label: "要点二", detail: "补充说明" },
      ];
    } else if (template === "donut-chart") {
      extra.unit = "%";
      extra.items = [
        { label: "核心项", value: 58, highlight: true },
        { label: "次要项", value: 27 },
        { label: "其他", value: 15 },
      ];
    } else if (template === "data-table") {
      extra.columns = ["方案", "耗时", "成本", "表现"];
      extra.items = [
        { label: "基线", cells: ["48ms", "$0.02", "1.0×"] },
        { label: "优化版", cells: ["12ms", "$0.005", "+4.0×"], highlight: true },
      ];
    } else if (template === "kinetic-callout") {
      extra.kicker = "核心结论";
      extra.subtitle = "实拍画面无底框高对比强调";
    }
    return JSON.stringify(
      {
        op: "upsert_motion_card",
        sceneId: "S01",
        card: {
          id: `mc_${template.replace(/-/g, "_")}`,
          template,
          title: asset.name,
          anchor: "center",
          ...(typeof params.accentColor === "string" && params.accentColor ? { accentColor: params.accentColor } : {}),
          ...extra,
          from: { pct: 0.1 },
          to: { pct: 0.9 },
        },
      },
      null,
      2,
    );
  }
  if (asset.kind === "font") {
    const family = asset.fontFamily ?? asset.name;
    const isMono = asset.tags.includes("mono");
    const isSerif = asset.tags.includes("serif") || asset.tags.includes("kai");
    const fontKey = isMono ? "fontMono" : isSerif ? "fontDisplay" : "fontSans";
    const fallback = isMono ? "monospace" : isSerif ? "serif" : "sans-serif";
    return JSON.stringify(
      {
        themeOverrides: {
          [fontKey]: `"${family}", ${fallback}`,
        },
      },
      null,
      2,
    );
  }
  if (asset.kind === "media" && asset.id.startsWith("bgm-")) {
    return JSON.stringify(
      {
        audio: {
          bgm: {
            file: asset.uri,
            loop: true,
            duckGain: 0.18,
            openGain: 0.55,
          },
        },
      },
      null,
      2,
    );
  }
  if (asset.kind === "geopack" && asset.id === "geopack-china-cycles-8k") {
    return JSON.stringify(
      {
        map: {
          geopack: asset.uri,
          bakedBasemap: {
            url: `${asset.uri}/basemap.webp`,
            boundsMeters: [-3800000, -2288806.484679719, 3800000, 2511193.515320281],
            lon0: 104,
            lat0: 35,
            mode: "cycles-basemap",
          },
        },
      },
      null,
      2,
    );
  }
  return JSON.stringify(
    {
      asset: asset.uri,
      kind: asset.kind,
      ...(Object.keys(params).length > 0 ? { params } : {}),
    },
    null,
    2,
  );
}

export function AssetPreviewModal({ asset, onClose }: AssetPreviewModalProps) {
  const { t } = useI18n();
  const dlTask = useDownloadByKey(asset.uri);
  const [params, setParams] = useState<Record<string, unknown>>(() => buildInitialParams(asset));
  const [playing, setPlaying] = useState<boolean>(
    asset.kind === "transition" || asset.kind === "motion" || asset.kind === "effect",
  );
  const [liveProgress, setLiveProgress] = useState<number>(0);
  const [manualProgress, setManualProgress] = useState<number | null>(null);
  const [compareEnabled, setCompareEnabled] = useState<boolean>(asset.kind === "effect");
  const [splitPos, setSplitPos] = useState<number>(0.45);
  const [copiedField, setCopiedField] = useState<"uri" | "snippet" | "attribution" | null>(null);

  const assetRef = useRef(asset);
  assetRef.current = asset;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const cur = assetRef.current;
    setParams(buildInitialParams(cur));
    setPlaying(cur.kind === "transition" || cur.kind === "motion" || cur.kind === "effect");
    setLiveProgress(0);
    setManualProgress(null);
    setCompareEnabled(cur.kind === "effect");
    setSplitPos(0.45);
  }, [asset.uri]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const paramEntries = useMemo(
    () => Object.entries(asset.paramsSchema ?? {}) as Array<[string, AssetParamDef]>,
    [asset.paramsSchema],
  );

  const snippet = useMemo(() => buildUsageSnippet(asset, params), [asset, params]);

  const handleCopy = async (kind: "uri" | "snippet" | "attribution", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(kind);
      window.setTimeout(() => setCopiedField(null), 1600);
    } catch {
      setCopiedField(null);
    }
  };

  const hasInteractiveTimeline =
    asset.kind === "transition" ||
    asset.kind === "motion" ||
    asset.kind === "effect" ||
    (asset.kind === "template" && asset.id !== "template-blank-canvas");

  const updateParam = (key: string, val: unknown) => {
    setParams((prev) => ({ ...prev, [key]: val }));
  };

  return (
    <div
      data-testid="asset-preview-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-white/[0.1] bg-[#1e1f20] text-[#e3e3e3] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-base font-semibold text-[#e3e3e3]">{asset.name}</h2>
              <span className="rounded-full bg-[#282a2c] px-2.5 py-0.5 font-mono text-[10px] text-[#c4c7c5]">
                v{asset.version}
              </span>
              <span className="rounded-full bg-[#131314] px-2.5 py-0.5 text-[10px] text-[#8e918f]">
                {asset.license}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-[#9aa0a6]">{asset.description}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!asset.builtin &&
              (asset.installed ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#81c995]/30 bg-[#13291c] px-2.5 py-1 text-[10px] font-medium text-[#81c995]">
                  <Check className="h-3 w-3" /> {t("已安装", "Installed")}
                </span>
              ) : asset.downloadUrl ? (
                <DownloadActionButton
                  variant="pill"
                  task={dlTask?.status === "completed" ? null : dlTask}
                  idleLabel={t("安装资产", "Install")}
                  onStart={() => startAssetDownload(asset)}
                />
              ) : null)}
            <button
              data-testid="btn-close-asset-preview"
              onClick={onClose}
              className="rounded-full p-2 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
              title={t("关闭预览 (Esc)", "Close preview (Esc)")}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto p-6 lg:grid-cols-12">
          {/* Left: Real-Engine Live Canvas + Controls */}
          <div className="flex flex-col gap-3 lg:col-span-7">
            <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#131314]">
              <AssetPreviewCanvas
                asset={asset}
                params={params}
                playing={hasInteractiveTimeline && playing && manualProgress === null}
                progressOverride={hasInteractiveTimeline ? manualProgress : null}
                onProgressChange={hasInteractiveTimeline ? setLiveProgress : undefined}
                splitCompare={asset.kind === "effect" && compareEnabled ? splitPos : null}
                width={720}
                height={405}
              />
            </div>

            {/* Playback & Scrub Controls (only for animated/time-based assets) */}
            {hasInteractiveTimeline && (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#131314] px-4 py-2.5 text-xs">
              <button
                data-testid="btn-preview-play-toggle"
                onClick={() => {
                  if (playing && manualProgress === null) {
                    setPlaying(false);
                    setManualProgress(liveProgress);
                  } else {
                    setManualProgress(null);
                    setPlaying(true);
                  }
                }}
                className="flex items-center gap-1.5 rounded-full bg-[#282a2c] px-3 py-1.5 font-medium text-[#e3e3e3] transition hover:bg-[#333537]"
              >
                {playing && manualProgress === null ? (
                  <>
                    <Pause className="h-3.5 w-3.5" /> {t("暂停", "Pause")}
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" /> {t("播放", "Play")}
                  </>
                )}
              </button>

              <div className="flex min-w-[140px] flex-1 items-center gap-2">
                <span className="shrink-0 text-[11px] text-[#8e918f]">{t("进度", "Progress")}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={manualProgress ?? liveProgress}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setPlaying(false);
                    setLiveProgress(next);
                    setManualProgress(next);
                  }}
                  className="h-1.5 flex-1 cursor-pointer accent-[#a8c7fa]"
                />
                <span className="w-9 text-right font-mono text-[11px] text-[#9aa0a6]">
                  {Math.round((manualProgress ?? liveProgress) * 100)}%
                </span>
              </div>

              {asset.kind === "effect" && (
                <div className="flex items-center gap-2 border-l border-white/[0.08] pl-3">
                  <button
                    onClick={() => setCompareEnabled((v) => !v)}
                    className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] transition ${
                      compareEnabled
                        ? "bg-[#004a77] text-[#c2e7ff]"
                        : "bg-[#282a2c] text-[#9aa0a6] hover:text-[#e3e3e3]"
                    }`}
                  >
                    <Columns2 className="h-3 w-3" /> {t("前后对比", "Before / After")}
                  </button>
                  {compareEnabled && (
                    <input
                      type="range"
                      min={0.05}
                      max={0.95}
                      step={0.01}
                      value={splitPos}
                      onChange={(e) => setSplitPos(Number(e.target.value))}
                      className="h-1.5 w-20 cursor-pointer accent-[#a8c7fa]"
                      title={t("拖动对比分割线", "Drag split divider")}
                    />
                  )}
                </div>
              )}
              </div>
            )}

            {asset.kind === "media" &&
              (asset.id.startsWith("bgm-") || Boolean(asset.entry && /\.(mp3|wav|ogg|m4a)$/i.test(asset.entry))) && (
              <div className="flex flex-col gap-2 rounded-2xl border border-white/[0.06] bg-[#131314] px-4 py-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-[#e3e3e3]">
                    <Volume2 className="h-3.5 w-3.5 text-[#e8c87a]" />
                    {t("本地音轨试听", "Track Audition")}
                  </span>
                  <span className="font-mono text-[10px] text-[#8e918f]">
                    {asset.installed ? t("已缓存到本地资产库", "Cached locally") : t("未安装", "Not installed")}
                  </span>
                </div>
                {asset.installed ? (
                  <audio
                    controls
                    preload="metadata"
                    src={resolveAssetStoreUrl(asset.entry ? `${asset.uri}/${asset.entry}` : asset.uri)}
                    className="h-9 w-full"
                  />
                ) : (
                  <div className="text-[11px] text-[#8e918f]">
                    {t(
                      "在资产库点击「安装」下载到本地后，可直接在此试听并用于工程混音。",
                      "Click Install in Assets Hub to download locally for auditioning and mixing.",
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Live Params + Copyable Snippet */}
          <div className="flex flex-col gap-4 lg:col-span-5">
            {/* URI Row */}
            <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-3.5">
              <div className="mb-1.5 text-[10px] font-medium tracking-wider text-[#8e918f] uppercase">
                {t("资产 URI", "Asset URI")}
              </div>
              <button
                onClick={() => void handleCopy("uri", asset.uri)}
                className="flex w-full items-center justify-between gap-2 rounded-xl bg-[#1e1f20] px-3 py-2 font-mono text-xs text-[#e3e3e3] transition hover:bg-[#282a2c]"
              >
                <span className="truncate">{asset.uri}</span>
                {copiedField === "uri" ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[#81c995]" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0 text-[#8e918f]" />
                )}
              </button>
            </div>

            {/* Dynamic paramsSchema Controls */}
            <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-[10px] font-medium tracking-wider text-[#8e918f] uppercase">
                  {t("实时参数调试", "Live Parameters")}
                </span>
                {paramEntries.length > 0 && (
                  <button
                    onClick={() => setParams(buildInitialParams(asset))}
                    className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] text-[#9aa0a6] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> {t("恢复默认", "Reset")}
                  </button>
                )}
              </div>

              {paramEntries.length === 0 ? (
                <div className="py-2 text-xs text-[#8e918f]">
                  {t("该资产开箱即用，无需额外调节参数。", "Ready to use out of the box — no extra parameters needed.")}
                </div>
              ) : (
                <div className="space-y-3">
                  {paramEntries.map(([key, def]) => {
                    const val = params[key] ?? def.default;
                    if (def.type === "number") {
                      const numVal = typeof val === "number" ? val : Number(def.default);
                      return (
                        <div key={key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-[#c4c7c5]">{def.label}</span>
                            <span className="font-mono text-[11px] text-[#9aa0a6]">{numVal}</span>
                          </div>
                          <input
                            data-testid={`param-slider-${key}`}
                            type="range"
                            min={def.min ?? 0}
                            max={def.max ?? 1}
                            step={def.step ?? 0.05}
                            value={numVal}
                            onChange={(e) => updateParam(key, Number(e.target.value))}
                            className="h-1.5 w-full cursor-pointer accent-[#a8c7fa]"
                          />
                        </div>
                      );
                    }
                    if (def.type === "color") {
                      const colVal = typeof val === "string" ? val : String(def.default);
                      return (
                        <div key={key} className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-[#c4c7c5]">{def.label}</span>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={colVal}
                              onChange={(e) => updateParam(key, e.target.value)}
                              className="h-6 w-8 cursor-pointer rounded border border-white/10 bg-transparent"
                            />
                            <span className="font-mono text-[11px] text-[#9aa0a6]">{colVal}</span>
                          </div>
                        </div>
                      );
                    }
                    if (def.type === "boolean") {
                      const bVal = Boolean(val);
                      return (
                        <label key={key} className="flex cursor-pointer items-center justify-between text-xs">
                          <span className="text-[#c4c7c5]">{def.label}</span>
                          <input
                            type="checkbox"
                            checked={bVal}
                            onChange={(e) => updateParam(key, e.target.checked)}
                            className="accent-[#a8c7fa]"
                          />
                        </label>
                      );
                    }
                    if (def.type === "select" && def.options) {
                      return (
                        <div key={key} className="space-y-1 text-xs">
                          <span className="text-[#c4c7c5]">{def.label}</span>
                          <div className="flex flex-wrap gap-1.5">
                            {def.options.map((opt) => (
                              <button
                                key={opt}
                                onClick={() => updateParam(key, opt)}
                                className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                                  val === opt
                                    ? "bg-[#004a77] text-[#c2e7ff]"
                                    : "bg-[#1e1f20] text-[#9aa0a6] hover:bg-[#282a2c]"
                                }`}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={key} className="space-y-1 text-xs">
                        <span className="text-[#c4c7c5]">{def.label}</span>
                        <input
                          value={String(val ?? "")}
                          onChange={(e) => updateParam(key, e.target.value)}
                          className="w-full rounded-xl border border-white/[0.08] bg-[#1e1f20] px-3 py-1.5 text-xs text-[#e3e3e3] outline-none focus:border-[#a8c7fa]"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Ready-to-Use JSON Snippet */}
            <div className="flex min-h-0 flex-1 flex-col rounded-2xl border border-white/[0.06] bg-[#131314] p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-medium tracking-wider text-[#8e918f] uppercase">
                  {t("工程 / AI 补丁配置片段", "Project / AI Patch Snippet")}
                </span>
                <button
                  data-testid="btn-copy-asset-snippet"
                  onClick={() => void handleCopy("snippet", snippet)}
                  className="flex items-center gap-1 rounded-full bg-[#a8c7fa] px-3 py-1 text-[11px] font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
                >
                  {copiedField === "snippet" ? (
                    <>
                      <Check className="h-3 w-3" /> {t("已复制配置", "Copied JSON")}
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> {t("复制配置 JSON", "Copy JSON")}
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-40 overflow-auto rounded-xl bg-[#1e1f20] p-3 font-mono text-[11px] leading-relaxed text-[#c4c7c5]">
                {snippet}
              </pre>
            </div>

            {asset.attribution && (
              <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-3.5">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[10px] font-medium tracking-wider text-[#8e918f] uppercase">
                    {t("版权署名文本", "License Attribution")}
                  </span>
                  <button
                    onClick={() => void handleCopy("attribution", asset.attribution!)}
                    className="flex items-center gap-1 rounded-full bg-[#282a2c] px-2.5 py-0.5 text-[10px] text-[#c4c7c5] hover:bg-[#333537]"
                  >
                    {copiedField === "attribution" ? (
                      <>
                        <Check className="h-2.5 w-2.5 text-[#81c995]" /> {t("已复制", "Copied")}
                      </>
                    ) : (
                      <>
                        <Copy className="h-2.5 w-2.5" /> {t("复制署名", "Copy Credit")}
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[11px] leading-relaxed text-[#9aa0a6]">{asset.attribution}</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
