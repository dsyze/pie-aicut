import type { Faction, Route } from "@mappie/schema";
import {
  Box,
  Check,
  Hand,
  KeyRound,
  MapPin,
  MousePointer2,
  Paintbrush,
  Redo2,
  Route as RouteIcon,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { ROUTE_KIND_LABELS, type EditorTool } from "../editor/types";
import { useI18n } from "../i18n";
import { isMacOS } from "../tauri-bridge";

interface FloatingToolbarProps {
  tool: EditorTool;
  onSelectTool: (tool: EditorTool) => void;
  onAddKeyframe: () => void;
  onAddText: () => void;
  onAddScene3D?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  draftPointCount: number;
  draftRouteKind: Route["kind"];
  onCycleRouteKind: () => void;
  onFinishRoute: () => void;
  onCancelRoute: () => void;
  activeFaction?: { id: string; faction: Faction };
  hoveredRegionName: string | null;
  showCameraPath: boolean;
  onToggleCameraPath: () => void;
}

const TOOLS: Array<{ id: EditorTool; label: [string, string]; keyHint: string; Icon: typeof MousePointer2 }> = [
  { id: "select", label: ["选择/拖点", "Select"], keyHint: "V", Icon: MousePointer2 },
  { id: "pan", label: ["抓手平移", "Pan"], keyHint: "H", Icon: Hand },
  { id: "place", label: ["点城市", "Place"], keyHint: "P", Icon: MapPin },
  { id: "route", label: ["画路线", "Route"], keyHint: "R", Icon: RouteIcon },
  { id: "paint", label: ["涂省份", "Paint"], keyHint: "F", Icon: Paintbrush },
];

const ROUTE_KIND_LABELS_EN: Record<Route["kind"], string> = {
  attack: "Attack",
  retreat: "Retreat",
  dashed: "Dashed",
  railway: "Railway",
  blockade: "Blockade",
  frontline: "Frontline",
  trail: "Trail",
};

export function FloatingToolbar(props: FloatingToolbarProps) {
  const { isEn, t } = useI18n();
  return (
    <div className="pointer-events-auto absolute top-3 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-1.5">
      <div className="flex items-center gap-1 whitespace-nowrap rounded-xl border border-white/15 bg-[#121923]/92 px-2 py-1.5 shadow-xl backdrop-blur-md">
        {TOOLS.map(({ id, label, keyHint, Icon }) => {
          const active = props.tool === id;
          const txt = t(label[0], label[1]);
          return (
            <button
              key={id}
              onClick={() => props.onSelectTool(id)}
              title={`${txt} (${keyHint})`}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                active
                  ? "bg-[#3f9a8c] font-semibold text-[#0b1218] shadow-sm"
                  : "text-[#cbd5e1] hover:bg-white/10 hover:text-white"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{txt}</span>
              <kbd
                className={`hidden rounded px-1 font-mono text-[10px] 2xl:inline ${
                  active ? "bg-[#0b1218]/20 text-[#0b1218]" : "bg-white/10 text-[#94a3b8]"
                }`}
              >
                {keyHint}
              </kbd>
            </button>
          );
        })}

        <button
          onClick={props.onAddText}
          data-testid="toolbar-add-text"
          title={t("在当前播放头添加一段文字 (T)", "Add text at the playhead (T)")}
          className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium text-[#cbd5e1] transition hover:bg-white/10 hover:text-white"
        >
          <Type className="h-3.5 w-3.5 shrink-0" />
          <span>{t("加文字", "Text")}</span>
          <kbd className="hidden rounded bg-white/10 px-1 font-mono text-[10px] text-[#94a3b8] 2xl:inline">T</kbd>
        </button>

        {props.onAddScene3D && (
          <button
            onClick={props.onAddScene3D}
            data-testid="toolbar-add-scene3d"
            title={t("在当前播放头添加一个 Three.js 3D 场景", "Add a Three.js 3D scene at the playhead")}
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium text-violet-200 transition hover:bg-violet-500/20 hover:text-white"
          >
            <Box className="h-3.5 w-3.5 shrink-0 text-violet-300" />
            <span>{t("加 3D", "3D")}</span>
          </button>
        )}

        <div className="mx-1 h-5 w-px shrink-0 bg-white/15" />

        <button
          onClick={props.onAddKeyframe}
          title={t("在当前播放头与视口打镜头关键帧 (K)", "Add camera keyframe at current playhead (K)")}
          className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#e8c87a]/15 px-2.5 py-1 text-xs font-semibold text-[#e8c87a] transition hover:bg-[#e8c87a]/25"
        >
          <KeyRound className="h-3.5 w-3.5 shrink-0" />
          <span>{t("打关键帧", "Keyframe")}</span>
          <kbd className="hidden rounded bg-[#e8c87a]/20 px-1 font-mono text-[10px] 2xl:inline">K</kbd>
        </button>

        <button
          onClick={props.onToggleCameraPath}
          title={t("显示当前场次运镜轨迹", "Toggle camera path overlay")}
          className={`shrink-0 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-mono transition ${
            props.showCameraPath
              ? "bg-[#e8c87a]/20 text-[#e8c87a]"
              : "text-[#94a3b8] hover:bg-white/10 hover:text-white"
          }`}
        >
          {t("轨迹线", "Path")}
        </button>

        <div className="mx-1 h-5 w-px shrink-0 bg-white/15" />

        <button
          onClick={props.onUndo}
          disabled={!props.canUndo}
          title={isMacOS() ? t("撤销 (⌘Z)", "Undo (⌘Z)") : t("撤销 (Ctrl+Z)", "Undo (Ctrl+Z)")}
          className="shrink-0 rounded-lg p-1.5 text-[#cbd5e1] transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={props.onRedo}
          disabled={!props.canRedo}
          title={isMacOS() ? t("重做 (⇧⌘Z)", "Redo (⇧⌘Z)") : t("重做 (Ctrl+Y / Ctrl+Shift+Z)", "Redo (Ctrl+Y / Ctrl+Shift+Z)")}
          className="shrink-0 rounded-lg p-1.5 text-[#cbd5e1] transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Contextual Brush Status Pill */}
      {props.tool === "route" && (
        <div className="flex items-center gap-2 rounded-lg border border-[#3f9a8c]/50 bg-[#0e151f]/92 px-3 py-1 text-[11px] text-[#e7e2d8] shadow-lg backdrop-blur">
          <span>
            {t("点击地图添加路点（已放 ", "Click map to add waypoints (")}
            <strong className="text-[#86d0c2]">{props.draftPointCount}</strong>
            {t(" 点）· 右键切换线型：", " pts) · Right-click to cycle style:")}
          </span>
          <button
            onClick={props.onCycleRouteKind}
            className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[#e8c87a] hover:bg-white/20"
          >
            {isEn ? ROUTE_KIND_LABELS_EN[props.draftRouteKind] : ROUTE_KIND_LABELS[props.draftRouteKind]}
          </button>
          {props.draftPointCount >= 2 && (
            <button
              onClick={props.onFinishRoute}
              className="flex items-center gap-1 rounded bg-[#3f9a8c] px-2 py-0.5 font-semibold text-[#0b1218] hover:bg-[#4eb3a3]"
            >
              <Check className="h-3 w-3" /> {t("完成 (Enter)", "Finish (Enter)")}
            </button>
          )}
          {props.draftPointCount > 0 && (
            <button
              onClick={props.onCancelRoute}
              className="flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-[#cbd5e1] hover:bg-white/20"
            >
              <X className="h-3 w-3" /> {t("取消", "Cancel")}
            </button>
          )}
        </div>
      )}

      {props.tool === "paint" && (
        <div className="flex items-center gap-2 rounded-lg border border-[#e8c87a]/40 bg-[#0e151f]/92 px-3 py-1 text-[11px] text-[#e7e2d8] shadow-lg backdrop-blur">
          <span>{t("当前阵营画笔：", "Faction Brush:")}</span>
          {props.activeFaction && (
            <span className="flex items-center gap-1.5 font-semibold text-white">
              <span
                className="inline-block h-3 w-3 rounded-sm border border-white/40"
                style={{ backgroundColor: props.activeFaction.faction.fill }}
              />
              {props.activeFaction.faction.name}
            </span>
          )}
          <span className="text-[#94a3b8]">·</span>
          <span className="text-[#86d0c2]">
            {props.hoveredRegionName
              ? t(`点击涂抹「${props.hoveredRegionName}」`, `Click to paint "${props.hoveredRegionName}"`)
              : t("在地图省份内点击即刻变色", "Click any region on the map to paint")}
          </span>
        </div>
      )}

      {props.tool === "place" && (
        <div className="rounded-lg border border-[#3f9a8c]/40 bg-[#0e151f]/92 px-3 py-1 text-[11px] text-[#cbd5e1] shadow-lg backdrop-blur">
          {t(
            "点击地图任意位置按真实经纬度添加城市地名，添加后可在右侧改名与调字号层级",
            "Click anywhere on the map to place a city label by coordinates, then edit its name & tier on the right",
          )}
        </div>
      )}
    </div>
  );
}
