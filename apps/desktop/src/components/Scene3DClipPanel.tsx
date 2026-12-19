import {
  getScene3DStudioPresetMeta,
  SCENE3D_BUILTIN_SCRIPTS,
  SCENE3D_STUDIO_PRESETS,
  type ImageClipLayout,
  type Scene3DClip,
  type Scene3DParamDef,
  type Scene3DParamValue,
  type Scene3DPostProcess,
} from "@mappie/schema";
import { getBuiltinScene3DSource, type Scene3DClipInspection } from "@mappie/engine";
import { useState } from "react";
import { AlertTriangle, Box, Code2, FolderOpen, RefreshCw, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { useI18n } from "../i18n";
import { pickMediaFile } from "../tauri-bridge";

const INPUT = "w-full rounded border border-white/10 bg-[#0d1218] px-1.5 py-1 text-xs text-white";

const LAYOUT_OPTIONS: Array<{ value: ImageClipLayout; label: [string, string] }> = [
  { value: "fullscreen", label: ["全屏", "Fullscreen"] },
  { value: "center", label: ["居中", "Center"] },
  { value: "pip-right", label: ["右下画中画", "PiP Right"] },
  { value: "pip-left", label: ["左下画中画", "PiP Left"] },
  { value: "top-right", label: ["右上", "Top Right"] },
  { value: "top-left", label: ["左上", "Top Left"] },
  { value: "split-right", label: ["右半屏", "Split Right"] },
  { value: "split-left", label: ["左半屏", "Split Left"] },
];

export interface Scene3DClipPanelProps {
  clip: Scene3DClip;
  range: { from: number; to: number };
  sceneDurationSec: number;
  inspection?: Scene3DClipInspection;
  projectDir?: string | null;
  onChange: (patch: Partial<Scene3DClip>) => void;
  onReload: () => void;
  onDelete: () => void;
}

export function Scene3DClipPanel({
  clip,
  range,
  sceneDurationSec,
  inspection,
  projectDir,
  onChange,
  onReload,
  onDelete,
}: Scene3DClipPanelProps) {
  const { isEn, t } = useI18n();
  const [showCode, setShowCode] = useState(Boolean(clip.code));

  const paramsSchema: Record<string, Scene3DParamDef> =
    inspection?.paramsSchema ?? clip.paramsSchema ?? {};
  const paramEntries = Object.entries(paramsSchema);
  const resolvedParams = inspection?.resolvedParams ?? clip.params ?? {};

  const presetMeta = getScene3DStudioPresetMeta(clip.studio);
  const effectivePost: Required<Scene3DPostProcess> = {
    bloom: clip.post?.bloom ?? presetMeta.defaultPost.bloom,
    bloomStrength: clip.post?.bloomStrength ?? presetMeta.defaultPost.bloomStrength,
    bloomRadius: clip.post?.bloomRadius ?? presetMeta.defaultPost.bloomRadius,
    bloomThreshold: clip.post?.bloomThreshold ?? presetMeta.defaultPost.bloomThreshold,
    vignette: clip.post?.vignette ?? presetMeta.defaultPost.vignette,
    exposure: clip.post?.exposure ?? presetMeta.defaultPost.exposure,
    toneMapping: clip.post?.toneMapping ?? presetMeta.defaultPost.toneMapping,
  };

  const isTransparent = (clip.background ?? "").toLowerCase() === "transparent";

  const updateParam = (key: string, value: Scene3DParamValue) => {
    onChange({
      params: {
        ...(clip.params ?? {}),
        [key]: value,
      },
    });
  };

  const updatePost = (patch: Partial<Scene3DPostProcess>) => {
    onChange({
      post: {
        ...(clip.post ?? {}),
        ...patch,
      },
    });
  };

  const handlePickScript = async () => {
    const picked = await pickMediaFile(projectDir, "script3d");
    if (picked) {
      onChange({ script: picked, code: undefined });
      setShowCode(false);
    }
  };

  const handlePickModel = async () => {
    const picked = await pickMediaFile(projectDir, "model3d");
    if (picked) {
      onChange({ modelFile: picked });
    }
  };

  return (
    <div
      data-testid="scene3d-clip-panel"
      className="mb-4 space-y-3 rounded-lg border border-violet-400/40 bg-[#151726] p-3 text-xs"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-violet-300">
          <Box className="h-3.5 w-3.5" /> {t("3D 场景", "3D Scene")}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={onReload}
            title={t("重载脚本与模型", "Reload script & model")}
            className="rounded p-1 text-[#94a3b8] hover:bg-white/10 hover:text-violet-300"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onDelete}
            title={t("删除 3D 场景", "Delete 3D scene")}
            className="rounded p-1 text-[#94a3b8] hover:bg-white/10 hover:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Title */}
      <input
        value={clip.title ?? ""}
        placeholder={clip.id}
        onChange={(e) => onChange({ title: e.target.value })}
        className={INPUT}
      />

      {/* Status / Diagnostics */}
      {inspection?.status === "error" && inspection.error && (
        <div className="rounded border border-rose-500/45 bg-rose-500/12 p-2 text-[11px] text-rose-200">
          <div className="flex items-center gap-1 font-semibold text-rose-300">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span className="font-mono">{inspection.error.code}</span>
          </div>
          <div className="mt-1 break-words text-rose-100/90">{inspection.error.message}</div>
        </div>
      )}
      {inspection?.status === "loading" && (
        <div className="text-[11px] text-violet-300/80">{t("正在编译/加载 3D 场景…", "Loading 3D scene…")}</div>
      )}

      {/* Studio Lighting Preset */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1 text-[11px] font-medium text-[#cbd5e1]">
          <Sparkles className="h-3 w-3 text-[#e8c87a]" />
          {t("摄影棚光影预设", "Studio Lighting")}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {SCENE3D_STUDIO_PRESETS.map((p) => {
            const active = clip.studio === p.id;
            return (
              <button
                key={p.id}
                onClick={() => onChange({ studio: p.id })}
                title={isEn ? p.desc[1] : p.desc[0]}
                className={`flex items-center gap-1.5 rounded border px-1.5 py-1 text-left text-[10px] transition ${
                  active
                    ? "border-violet-400 bg-violet-500/20 text-white"
                    : "border-white/10 bg-[#0d1218] text-[#cbd5e1] hover:border-white/25"
                }`}
              >
                <span className={`h-3 w-3 shrink-0 rounded-sm bg-gradient-to-br ${p.swatch}`} />
                <span className="truncate">{isEn ? p.name[1] : p.name[0]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Script Source */}
      <div className="space-y-1.5 border-t border-white/10 pt-2">
        <label className="block text-[11px] text-[#94a3b8]">{t("场景脚本", "Scene Script")}</label>
        <div className="flex gap-1">
          <select
            value={
              !clip.code && clip.script && SCENE3D_BUILTIN_SCRIPTS.some((b) => b.uri === clip.script)
                ? clip.script
                : "__custom__"
            }
            onChange={(e) => {
              const v = e.target.value;
              if (v !== "__custom__") {
                const builtin = SCENE3D_BUILTIN_SCRIPTS.find((b) => b.uri === v);
                onChange({
                  script: v,
                  code: undefined,
                  ...(builtin ? { studio: builtin.recommendedStudio } : {}),
                });
                setShowCode(false);
              }
            }}
            className={INPUT}
          >
            {SCENE3D_BUILTIN_SCRIPTS.map((b) => (
              <option key={b.uri} value={b.uri}>
                {isEn ? b.name[1] : b.name[0]}
              </option>
            ))}
            <option value="__custom__">{clip.code ? t("内联脚本", "Inline Code") : t("外部 .mjs 脚本", "External .mjs")}</option>
          </select>
          <button
            onClick={() => void handlePickScript()}
            title={t("选择本地 .mjs 脚本", "Pick local .mjs script")}
            className="shrink-0 rounded border border-white/10 bg-[#0d1218] px-2 text-[#cbd5e1] hover:border-violet-400 hover:text-white"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => {
              if (!showCode && !clip.code && clip.script?.startsWith("builtin://")) {
                const starter = getBuiltinScene3DSource(clip.script);
                if (starter) onChange({ code: starter });
              }
              setShowCode((v) => !v);
            }}
            title={t("展开/编辑内联脚本", "Toggle inline script editor")}
            className={`shrink-0 rounded border px-2 transition ${
              showCode
                ? "border-violet-400 bg-violet-500/20 text-violet-200"
                : "border-white/10 bg-[#0d1218] text-[#cbd5e1] hover:border-white/25"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
          </button>
        </div>
        {!clip.code && clip.script && !clip.script.startsWith("builtin://") && (
          <input
            value={clip.script}
            onChange={(e) => onChange({ script: e.target.value })}
            className={`${INPUT} font-mono text-[10px]`}
          />
        )}
        {showCode && (
          <textarea
            value={clip.code ?? ""}
            rows={8}
            spellCheck={false}
            placeholder={t("粘贴或编辑 Three.js ESM 脚本…", "Paste or edit Three.js ESM script…")}
            onChange={(e) => onChange({ code: e.target.value || undefined })}
            className={`${INPUT} font-mono text-[10px] leading-relaxed`}
          />
        )}
      </div>

      {/* Optional GLB/GLTF Model */}
      <div className="space-y-1 border-t border-white/10 pt-2">
        <label className="block text-[11px] text-[#94a3b8]">
          {t("3D 模型 (.glb / .gltf)", "3D Model (.glb / .gltf)")}
        </label>
        <div className="flex gap-1">
          <input
            value={clip.modelFile ?? ""}
            placeholder={t("可选，传入 ctx.defaultModel", "Optional, passed as ctx.defaultModel")}
            onChange={(e) => onChange({ modelFile: e.target.value.trim() || undefined })}
            className={`${INPUT} font-mono text-[10px]`}
          />
          <button
            onClick={() => void handlePickModel()}
            title={t("选择 .glb / .gltf 模型", "Pick .glb / .gltf model")}
            className="shrink-0 rounded border border-white/10 bg-[#0d1218] px-2 text-[#cbd5e1] hover:border-violet-400 hover:text-white"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
          {clip.modelFile && (
            <button
              onClick={() => onChange({ modelFile: undefined })}
              title={t("清除模型", "Clear model")}
              className="shrink-0 rounded border border-white/10 bg-[#0d1218] px-1.5 text-[#94a3b8] hover:text-rose-400"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {inspection && inspection.modelAnimations.length > 0 && (
          <div className="text-[10px] text-violet-300/80">
            {t("内含动画：", "Animations: ")}
            {inspection.modelAnimations.join(", ")}
          </div>
        )}
      </div>

      {/* Auto-Mapped Script Parameters */}
      {paramEntries.length > 0 && (
        <div className="space-y-2 border-t border-white/10 pt-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-violet-300">
              {t("场景参数（实时滑块）", "Scene Parameters")}
            </span>
            {clip.params && Object.keys(clip.params).length > 0 && (
              <button
                onClick={() => onChange({ params: undefined })}
                className="flex items-center gap-1 text-[10px] text-[#94a3b8] hover:text-white"
              >
                <RotateCcw className="h-2.5 w-2.5" /> {t("重置", "Reset")}
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {paramEntries.map(([key, def]) => {
              const val = resolvedParams[key] ?? def.default;
              if (def.type === "number") {
                const min = def.min ?? 0;
                const max = def.max ?? 10;
                const step = def.step ?? 0.05;
                const numVal = typeof val === "number" ? val : Number(def.default) || 0;
                return (
                  <label key={key} className="block space-y-0.5">
                    <div className="flex items-center justify-between text-[10px] text-[#cbd5e1]">
                      <span className="truncate">{def.label}</span>
                      <span className="font-mono text-violet-300">{numVal.toFixed(step < 0.1 ? 2 : step < 1 ? 1 : 0)}</span>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={step}
                      value={numVal}
                      onChange={(e) => updateParam(key, Number(e.target.value))}
                      className="w-full cursor-pointer accent-violet-400"
                    />
                  </label>
                );
              }
              if (def.type === "color") {
                const strVal = typeof val === "string" && /^#[0-9a-f]{6}$/i.test(val) ? val : "#ffffff";
                return (
                  <label key={key} className="flex items-center justify-between text-[10px] text-[#cbd5e1]">
                    <span className="truncate">{def.label}</span>
                    <span className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-[#94a3b8]">{strVal}</span>
                      <input
                        type="color"
                        value={strVal}
                        onChange={(e) => updateParam(key, e.target.value)}
                        className="h-5 w-7 cursor-pointer rounded border border-white/15 bg-transparent"
                      />
                    </span>
                  </label>
                );
              }
              if (def.type === "boolean") {
                return (
                  <label key={key} className="flex items-center justify-between text-[10px] text-[#cbd5e1]">
                    <span className="truncate">{def.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(val)}
                      onChange={(e) => updateParam(key, e.target.checked)}
                      className="cursor-pointer accent-violet-400"
                    />
                  </label>
                );
              }
              if (def.type === "select" && def.options?.length) {
                return (
                  <label key={key} className="block space-y-0.5">
                    <span className="text-[10px] text-[#94a3b8]">{def.label}</span>
                    <select
                      value={String(val)}
                      onChange={(e) => updateParam(key, e.target.value)}
                      className={INPUT}
                    >
                      {def.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }
              return (
                <label key={key} className="block space-y-0.5">
                  <span className="text-[10px] text-[#94a3b8]">{def.label}</span>
                  <input
                    value={String(val)}
                    onChange={(e) => updateParam(key, e.target.value)}
                    className={INPUT}
                  />
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Layout, Background, Timing & Post-processing */}
      <div className="space-y-2 border-t border-white/10 pt-2">
        <div className="grid grid-cols-2 gap-1.5">
          <label className="block space-y-0.5">
            <span className="text-[10px] text-[#94a3b8]">{t("布局", "Layout")}</span>
            <select
              value={clip.layout}
              onChange={(e) => onChange({ layout: e.target.value as ImageClipLayout })}
              className={INPUT}
            >
              {LAYOUT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {isEn ? opt.label[1] : opt.label[0]}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-0.5">
            <span className="text-[10px] text-[#94a3b8]">{t("图层层级", "zIndex")}</span>
            <input
              type="number"
              step={1}
              value={clip.zIndex ?? 5}
              onChange={(e) => onChange({ zIndex: Number(e.target.value) })}
              className={INPUT}
            />
          </label>
          <label className="block space-y-0.5">
            <span className="text-[10px] text-[#94a3b8]">{t("开始（秒）", "Start (s)")}</span>
            <input
              type="number"
              min={0}
              max={sceneDurationSec}
              step={0.1}
              value={Number(range.from.toFixed(2))}
              onChange={(e) => onChange({ from: { sec: Math.max(0, Number(e.target.value)) } })}
              className={INPUT}
            />
          </label>
          <label className="block space-y-0.5">
            <span className="text-[10px] text-[#94a3b8]">{t("结束（秒）", "End (s)")}</span>
            <input
              type="number"
              min={0}
              max={sceneDurationSec}
              step={0.1}
              value={Number(range.to.toFixed(2))}
              onChange={(e) => onChange({ to: { sec: Math.max(0.1, Number(e.target.value)) } })}
              className={INPUT}
            />
          </label>
        </div>

        <label className="flex items-center justify-between text-[10px] text-[#cbd5e1]">
          <span>{t("透明背景（叠加到视频/地图）", "Transparent Background")}</span>
          <input
            type="checkbox"
            checked={isTransparent}
            onChange={(e) =>
              onChange({ background: e.target.checked ? "transparent" : undefined })
            }
            className="cursor-pointer accent-violet-400"
          />
        </label>

        <label className="block space-y-0.5">
          <div className="flex justify-between text-[10px] text-[#cbd5e1]">
            <span>{t("视场角 FOV", "Camera FOV")}</span>
            <span className="font-mono text-violet-300">{clip.fov ?? 40}°</span>
          </div>
          <input
            type="range"
            min={15}
            max={100}
            step={1}
            value={clip.fov ?? 40}
            onChange={(e) => onChange({ fov: Number(e.target.value) })}
            className="w-full cursor-pointer accent-violet-400"
          />
        </label>

        <label className="block space-y-0.5">
          <div className="flex justify-between text-[10px] text-[#cbd5e1]">
            <span>{t("曝光", "Exposure")}</span>
            <span className="font-mono text-violet-300">{effectivePost.exposure.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.4}
            max={2.4}
            step={0.02}
            value={effectivePost.exposure}
            onChange={(e) => updatePost({ exposure: Number(e.target.value) })}
            className="w-full cursor-pointer accent-violet-400"
          />
        </label>

        {!isTransparent && (
          <>
            <label className="flex items-center justify-between text-[10px] text-[#cbd5e1]">
              <span>{t("柔和辉光 Bloom", "Bloom Glow")}</span>
              <input
                type="checkbox"
                checked={effectivePost.bloom}
                onChange={(e) => updatePost({ bloom: e.target.checked })}
                className="cursor-pointer accent-violet-400"
              />
            </label>
            {effectivePost.bloom && (
              <label className="block space-y-0.5">
                <div className="flex justify-between text-[10px] text-[#cbd5e1]">
                  <span>{t("辉光强度", "Bloom Strength")}</span>
                  <span className="font-mono text-violet-300">{effectivePost.bloomStrength.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.8}
                  step={0.02}
                  value={effectivePost.bloomStrength}
                  onChange={(e) => updatePost({ bloomStrength: Number(e.target.value) })}
                  className="w-full cursor-pointer accent-violet-400"
                />
              </label>
            )}
            <label className="block space-y-0.5">
              <div className="flex justify-between text-[10px] text-[#cbd5e1]">
                <span>{t("电影暗角 Vignette", "Vignette")}</span>
                <span className="font-mono text-violet-300">{effectivePost.vignette.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.9}
                step={0.02}
                value={effectivePost.vignette}
                onChange={(e) => updatePost({ vignette: Number(e.target.value) })}
                className="w-full cursor-pointer accent-violet-400"
              />
            </label>
          </>
        )}
      </div>
    </div>
  );
}
