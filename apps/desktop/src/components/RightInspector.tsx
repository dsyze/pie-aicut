import {
  type LabelOffset,
  type MappieProject,
  type Place,
  type Route,
  type Scene,
  type Scene3DClip,
  type StylePreset,
  type TerritoryChange,
  type TextClip,
  type TimeAnchor,
} from "@mappie/schema";
import type { Scene3DClipInspection } from "@mappie/engine";
import { AlertTriangle, Layers, Mountain, Sliders, Sparkles, Sun, Trash2 } from "lucide-react";
import {
  QUALITY_CONFIG,
  ROUTE_KIND_LABELS,
  type QualityPreset,
  type SelectionState,
} from "../editor/types";
import type { EnvironmentIssue, EnvironmentIssueId } from "../editor/environment-issues";
import { useI18n } from "../i18n";
import { EnvironmentNotice } from "./EnvironmentNotice";
import { Scene3DClipPanel } from "./Scene3DClipPanel";
import { TextClipPanel } from "./TextClipPanel";

const STYLE_PRESETS: Array<{ id: StylePreset; name: [string, string]; desc: [string, string]; swatch: string }> = [
  { id: "mappie-classic-dark", name: ["经典历史暗调", "Classic Dark"], desc: ["深海蓝 + 暖棕高程，地图饼主频道质感", "Deep ocean blue + warm brown terrain"], swatch: "from-[#1d3147] via-[#756a54] to-[#d6cfc2]" },
  { id: "parchment-antique", name: ["羊皮纸古图", "Antique Parchment"], desc: ["暖纸底 + 墨棕晕渲，适合古代史叙事", "Warm paper + sepia hillshade for history"], swatch: "from-[#c2c7bf] via-[#dfcfb7] to-[#a38a6b]" },
  { id: "tactical-slate", name: ["冷峻战术版", "Tactical Slate"], desc: ["低饱和冷灰浮雕，突出阵营与箭头路线", "Muted slate relief highlighting routes & factions"], swatch: "from-[#171f2b] via-[#464c52] to-[#8a8f94]" },
];

const LABEL_DIRECTIONS: Array<{ id: LabelOffset; label: [string, string] }> = [
  { id: "left", label: ["左", "Left"] },
  { id: "right", label: ["右", "Right"] },
  { id: "top", label: ["上", "Top"] },
  { id: "bottom", label: ["下", "Bottom"] },
];

const ROUTE_KIND_EN: Record<Route["kind"], string> = {
  attack: "Attack",
  retreat: "Retreat",
  dashed: "Dashed",
  railway: "Railway",
  blockade: "Blockade",
  frontline: "Frontline",
  trail: "Trail",
};

const QUALITY_LABELS_EN: Record<QualityPreset, string> = {
  z5: "z5 Fast",
  z6: "z6 3K",
  z7: "z7 4K",
};

function formatAnchor(a: TimeAnchor): string {
  if ("keyword" in a) return `词:${a.keyword}`;
  if ("sec" in a) return `${a.sec.toFixed(1)}s`;
  if ("beat" in a) return `拍:${a.beat}${a.offsetSec ? `${a.offsetSec > 0 ? "+" : ""}${a.offsetSec}s` : ""}`;
  return `${Math.round(a.pct * 100)}%`;
}

interface RightInspectorProps {
  project: MappieProject;
  activeScene: Scene;
  selection: SelectionState;
  collisionCount: number;
  onAutoAvoid: () => void;
  onUpdatePlace: (placeId: string, patch: Partial<Place>) => void;
  onDeletePlace: (placeId: string) => void;
  onUpdateRoute: (routeId: string, patch: Partial<Route>) => void;
  onBindRouteKeyword: (routeId: string, which: "from" | "to", keyword: string) => void;
  onDeleteRoute: (routeId: string) => void;
  onUpdateTerritoryChange: (sceneId: string, index: number, patch: Partial<TerritoryChange>) => void;
  onBindTerritoryKeyword: (sceneId: string, index: number, keyword: string) => void;
  onDeleteTerritoryChange: (sceneId: string, index: number) => void;
  onUpdateScene: (sceneId: string, patch: Partial<Scene>) => void;
  selectedText?: {
    clip: TextClip;
    range: { from: number; to: number };
    sceneDurationSec: number;
    isFontInstalled: (family: string) => boolean;
  };
  onUpdateText: (patch: Partial<TextClip>) => void;
  onDeleteText: () => void;
  selectedScene3D?: {
    clip: Scene3DClip;
    range: { from: number; to: number };
    sceneDurationSec: number;
    inspection?: Scene3DClipInspection;
    projectDir?: string | null;
  };
  onUpdateScene3D?: (patch: Partial<Scene3DClip>) => void;
  onReloadScene3D?: () => void;
  onDeleteScene3D?: () => void;
  getRegionName: (regionId: string) => string;
  renderMode: "2d" | "2.5d";
  stylePreset: StylePreset;
  onChangeStylePreset: (preset: StylePreset) => void;
  qualityPreset: QualityPreset;
  onChangeQualityPreset: (q: QualityPreset) => void;
  sunAzimuth: number;
  onChangeSunAzimuth: (v: number) => void;
  sunAltitude: number;
  onChangeSunAltitude: (v: number) => void;
  exaggeration: number;
  onChangeExaggeration: (v: number) => void;
  shadowSoftness: number;
  onChangeShadowSoftness: (v: number) => void;
  ambientOcclusion: number;
  onChangeAmbientOcclusion: (v: number) => void;
  reliefHeightKm: number;
  onChangeReliefHeightKm: (v: number) => void;
  encoderLabel: string;
  envIssues?: EnvironmentIssue[];
  onOpenEnvModal?: (issueId?: EnvironmentIssueId) => void;
}

export function RightInspector(props: RightInspectorProps) {
  const { isEn, t } = useI18n();
  const sel = props.selection;
  const selectedPlace =
    sel.kind === "place"
      ? props.project.places.find((p) => p.id === sel.placeId)
      : undefined;
  const selectedRoute =
    sel.kind === "route"
      ? props.project.routes.find((r) => r.id === sel.routeId)
      : undefined;
  const selectedRouteEvent = selectedRoute
    ? props.activeScene.routeEvents.find((ev) => ev.routeId === selectedRoute.id)
    : undefined;
  const selectedTerritory =
    sel.kind === "territory"
      ? props.project.scenes.find((s) => s.id === sel.sceneId)?.territoryChanges[sel.index]
      : undefined;

  return (
    <aside className="flex w-76 shrink-0 flex-col overflow-y-auto border-l border-white/10 bg-[#111720] p-3.5">
      {/* Auto-Avoidance Callout when collisions exist */}
      {props.collisionCount > 0 && (
        <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs">
          <div className="flex items-center justify-between text-rose-300">
            <span className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5" />{" "}
              {t(`检测到 ${props.collisionCount} 处标签遮挡`, `${props.collisionCount} label collision(s) detected`)}
            </span>
          </div>
          <button
            onClick={props.onAutoAvoid}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md bg-rose-500/85 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
          >
            <Sparkles className="h-3.5 w-3.5" /> {t("一键四向自动避让", "Auto-Avoid Labels")}
          </button>
        </div>
      )}

      {/* Entity / Scene Contextual Inspector */}
      {selectedPlace ? (
        <div className="mb-4 space-y-2.5 rounded-lg border border-[#3f9a8c]/40 bg-[#151d28] p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#86d0c2]">{t("城市地名属性", "Place Properties")}</span>
            <button
              onClick={() => props.onDeletePlace(selectedPlace.id)}
              className="rounded p-1 text-[#94a3b8] hover:bg-white/10 hover:text-rose-400"
              title={t("删除地名", "Delete place")}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[#94a3b8]">{t("名称", "Name")}</label>
            <input
              value={selectedPlace.name}
              onChange={(e) => props.onUpdatePlace(selectedPlace.id, { name: e.target.value })}
              className="w-full rounded border border-white/10 bg-[#0d1218] px-2 py-1 text-xs text-white outline-none focus:border-[#3f9a8c]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[11px] text-[#94a3b8]">{t("等级", "Tier")}</label>
              <select
                value={selectedPlace.tier}
                onChange={(e) =>
                  props.onUpdatePlace(selectedPlace.id, { tier: e.target.value as Place["tier"] })
                }
                className="w-full rounded border border-white/10 bg-[#0d1218] px-1.5 py-1 text-xs text-white"
              >
                <option value="capital">{t("首都 / 核心", "Capital")}</option>
                <option value="major">{t("大城市", "Major City")}</option>
                <option value="city">{t("普通城市", "City")}</option>
                <option value="battle">{t("战地点", "Battle")}</option>
                <option value="region">{t("地理区", "Region")}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[#94a3b8]">{t("经纬度", "Lon / Lat")}</label>
              <div className="rounded border border-white/5 bg-[#0d1218] px-2 py-1 font-mono text-[10px] text-[#cbd5e1]">
                {selectedPlace.lon.toFixed(2)}, {selectedPlace.lat.toFixed(2)}
              </div>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[#94a3b8]">{t("四向避让方位", "Label Direction")}</label>
            <div className="grid grid-cols-4 gap-1">
              {LABEL_DIRECTIONS.map((d) => {
                const active = (selectedPlace.labelOffset ?? "right") === d.id;
                return (
                  <button
                    key={d.id}
                    onClick={() => props.onUpdatePlace(selectedPlace.id, { labelOffset: d.id })}
                    className={`rounded py-1 text-[11px] transition ${
                      active ? "bg-[#3f9a8c] font-semibold text-[#0b1218]" : "bg-[#0d1218] text-[#cbd5e1] hover:bg-white/10"
                    }`}
                  >
                    {t(d.label[0], d.label[1])}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : selectedRoute ? (
        <div className="mb-4 space-y-2.5 rounded-lg border border-[#e8c87a]/40 bg-[#151d28] p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#e8c87a]">{t("行军路线", "Route")} ({selectedRoute.id})</span>
            <button
              onClick={() => props.onDeleteRoute(selectedRoute.id)}
              className="rounded p-1 text-[#94a3b8] hover:bg-white/10 hover:text-rose-400"
              title={t("删除路线", "Delete route")}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {(Object.keys(ROUTE_KIND_LABELS) as Array<Route["kind"]>).map((k) => (
              <button
                key={k}
                onClick={() => props.onUpdateRoute(selectedRoute.id, { kind: k })}
                className={`rounded py-1 text-[11px] ${
                  selectedRoute.kind === k
                    ? "bg-[#e8c87a] font-semibold text-[#0b1218]"
                    : "bg-[#0d1218] text-[#cbd5e1] hover:bg-white/10"
                }`}
              >
                {isEn ? ROUTE_KIND_EN[k] : ROUTE_KIND_LABELS[k]}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[11px] text-[#94a3b8]">{t("所属阵营", "Faction")}</label>
              <select
                value={selectedRoute.faction}
                onChange={(e) => props.onUpdateRoute(selectedRoute.id, { faction: e.target.value })}
                className="w-full rounded border border-white/10 bg-[#0d1218] px-1.5 py-1 text-xs text-white"
              >
                {Object.entries(props.project.factions).map(([id, f]) => (
                  <option key={id} value={id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[#94a3b8]">{t("线宽", "Width")} ({selectedRoute.widthPx}px)</label>
              <input
                type="range"
                min={2}
                max={14}
                step={0.5}
                value={selectedRoute.widthPx}
                onChange={(e) => props.onUpdateRoute(selectedRoute.id, { widthPx: Number(e.target.value) })}
                className="mt-1.5 w-full cursor-pointer"
              />
            </div>
          </div>

          {selectedRouteEvent && props.activeScene.voice.captions.length > 0 && (
            <div className="border-t border-white/10 pt-2">
              <div className="mb-1 flex justify-between text-[10px] text-[#94a3b8]">
                <span>起点: {formatAnchor(selectedRouteEvent.from)}</span>
                <span>终点: {formatAnchor(selectedRouteEvent.to)}</span>
              </div>
              <div className="mb-1 text-[11px] text-[#86d0c2]">一键吸附字幕关键词（起点）：</div>
              <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                {props.activeScene.voice.captions.map((c, idx) => (
                  <button
                    key={idx}
                    onClick={() => props.onBindRouteKeyword(selectedRoute.id, "from", c.text.slice(0, 6))}
                    className="rounded border border-white/10 bg-[#0d1218] px-1.5 py-0.5 text-[10px] text-[#cbd5e1] hover:border-[#3f9a8c]"
                  >
                    {c.text.slice(0, 8)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="text-[10px] text-[#94a3b8]">提示：直接拖拽地图上的黄色编号节点可弯折路线</div>
        </div>
      ) : props.selectedText ? (
        <TextClipPanel key={props.selectedText.clip.id} {...props.selectedText} onChange={props.onUpdateText} onDelete={props.onDeleteText} />
      ) : props.selectedScene3D && props.onUpdateScene3D && props.onReloadScene3D && props.onDeleteScene3D ? (
        <Scene3DClipPanel
          key={props.selectedScene3D.clip.id}
          {...props.selectedScene3D}
          onChange={props.onUpdateScene3D}
          onReload={props.onReloadScene3D}
          onDelete={props.onDeleteScene3D}
        />
      ) : selectedTerritory && props.selection.kind === "territory" ? (
        <div className="mb-4 space-y-2.5 rounded-lg border border-[#3f9a8c]/40 bg-[#151d28] p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#86d0c2]">
              疆域变色（{props.getRegionName(selectedTerritory.regionId)}）
            </span>
            <button
              onClick={() => {
                if (props.selection.kind === "territory") {
                  props.onDeleteTerritoryChange(props.selection.sceneId, props.selection.index);
                }
              }}
              className="rounded p-1 text-[#94a3b8] hover:bg-white/10 hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[#94a3b8]">归属阵营</label>
            <select
              value={selectedTerritory.toFaction}
              onChange={(e) => {
                if (props.selection.kind === "territory") {
                  props.onUpdateTerritoryChange(props.selection.sceneId, props.selection.index, {
                    toFaction: e.target.value,
                  });
                }
              }}
              className="w-full rounded border border-white/10 bg-[#0d1218] px-1.5 py-1 text-xs text-white"
            >
              {Object.entries(props.project.factions).map(([id, f]) => (
                <option key={id} value={id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#94a3b8]">
            <span>触发锚点：</span>
            <span className="font-mono text-[#e8c87a]">{formatAnchor(selectedTerritory.at)}</span>
          </div>
          {props.activeScene.voice.captions.length > 0 && (
            <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto pt-1">
              {props.activeScene.voice.captions.map((c, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    if (props.selection.kind === "territory") {
                      props.onBindTerritoryKeyword(
                        props.selection.sceneId,
                        props.selection.index,
                        c.text.slice(0, 6),
                      );
                    }
                  }}
                  className="rounded border border-white/10 bg-[#0d1218] px-1.5 py-0.5 text-[10px] text-[#cbd5e1] hover:border-[#3f9a8c]"
                >
                  绑: {c.text.slice(0, 7)}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="mb-4 space-y-2 rounded-lg border border-white/10 bg-[#151d28] p-2.5 text-xs">
          <div className="font-semibold text-[#e8c87a]">{t("场次属性", "Scene Properties")} ({props.activeScene.id})</div>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              value={props.activeScene.yearLabel}
              onChange={(e) => props.onUpdateScene(props.activeScene.id, { yearLabel: e.target.value })}
              placeholder={t("年份如 1911", "Year e.g. 1911")}
              className="rounded border border-white/10 bg-[#0d1218] px-2 py-1 text-[11px] text-white outline-none"
            />
            <input
              value={props.activeScene.dateLabel}
              onChange={(e) => props.onUpdateScene(props.activeScene.id, { dateLabel: e.target.value })}
              placeholder={t("日期备注", "Date label")}
              className="rounded border border-white/10 bg-[#0d1218] px-2 py-1 text-[11px] text-white outline-none"
            />
          </div>
          <textarea
            rows={2}
            value={props.activeScene.voice.narration}
            onChange={(e) =>
              props.onUpdateScene(props.activeScene.id, {
                voice: { ...props.activeScene.voice, narration: e.target.value },
              })
            }
            className="w-full rounded border border-white/10 bg-[#0d1218] px-2 py-1 text-[11px] text-[#cbd5e1] outline-none"
          />
        </div>
      )}

      <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wide text-[#9ca3af]">
        <Layers className="h-3.5 w-3.5 text-[#3f9a8c]" /> {t("风格预设（光影与设色解耦）", "Map Style Presets")}
      </div>
      <div className="space-y-1.5">
        {STYLE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            onClick={() => props.onChangeStylePreset(preset.id)}
            className={`flex w-full items-center gap-2.5 rounded-lg border p-2 text-left transition ${
              props.stylePreset === preset.id
                ? "border-[#3f9a8c] bg-[#3f9a8c]/12"
                : "border-white/10 bg-[#161e29] hover:border-white/25"
            }`}
          >
            <div className={`h-7 w-7 shrink-0 rounded bg-gradient-to-br ${preset.swatch}`} />
            <div>
              <div className="text-xs font-semibold text-[#f4efe6]">{t(preset.name[0], preset.name[1])}</div>
              <div className="text-[10px] text-[#94a3b8]">{t(preset.desc[0], preset.desc[1])}</div>
            </div>
          </button>
        ))}
      </div>

      <div className="my-3.5 border-t border-white/10" />

      <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-[#9ca3af]">
        <Mountain className="h-3.5 w-3.5 text-[#3f9a8c]" /> {t("地形精度", "Terrain Resolution")}
      </div>
      <div className="mb-3.5 grid grid-cols-3 gap-1 rounded-md border border-white/10 bg-[#0d1218] p-1 text-[11px]">
        {(["z5", "z6", "z7"] as QualityPreset[]).map((q) => (
          <button
            key={q}
            onClick={() => props.onChangeQualityPreset(q)}
            className={`rounded px-1.5 py-1 font-mono transition ${
              props.qualityPreset === q
                ? "bg-[#3f9a8c] font-semibold text-[#0b1218]"
                : "text-[#94a3b8] hover:text-white"
            }`}
          >
            {isEn ? QUALITY_LABELS_EN[q] : QUALITY_CONFIG[q].label}
          </button>
        ))}
      </div>

      <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wide text-[#9ca3af]">
        <Sun className="h-3.5 w-3.5 text-[#e8c87a]" /> {t("实时 3D 地形光照（TSL 零重渲）", "Live 3D Terrain Lighting")}
      </div>
      <div className="space-y-2.5 text-xs">
        <SliderRow label={t("太阳方位角", "Sun Azimuth")} value={props.sunAzimuth} min={0} max={360} step={1} unit="°" onChange={props.onChangeSunAzimuth} />
        <SliderRow label={t("太阳高度角", "Sun Altitude")} value={props.sunAltitude} min={8} max={80} step={1} unit="°" onChange={props.onChangeSunAltitude} />
        <SliderRow label={t("地形立体夸张", "Elevation Exaggeration")} value={props.exaggeration} min={0.5} max={6.0} step={0.1} unit="x" onChange={props.onChangeExaggeration} />
        <SliderRow label={t("软阴影强度", "Shadow Softness")} value={props.shadowSoftness} min={0} max={1} step={0.05} unit="" onChange={props.onChangeShadowSoftness} />
        <SliderRow label={t("山谷 AO 遮蔽", "Horizon AO")} value={props.ambientOcclusion} min={0} max={1} step={0.05} unit="" onChange={props.onChangeAmbientOcclusion} />
        {props.renderMode === "2.5d" && (
          <SliderRow label={t("2.5D 浮雕高度", "2.5D Relief Height")} value={props.reliefHeightKm} min={5} max={80} step={1} unit="km" onChange={props.onChangeReliefHeightKm} />
        )}
      </div>

      <div className="mt-3.5 space-y-1.5 rounded-lg border border-white/10 bg-[#151d28] p-2.5 text-[11px] text-[#94a3b8]">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 font-semibold text-[#cbd5e1]">
            <Sliders className="h-3 w-3" /> {t("编码器状态", "Encoder")}
          </span>
          {props.envIssues && props.envIssues.length > 0 && props.onOpenEnvModal ? (
            <EnvironmentNotice
              variant="pill"
              compact
              issues={props.envIssues}
              onOpenModal={props.onOpenEnvModal}
              testId="inspector-env-notice-pill"
            />
          ) : (
            <span className="font-mono text-[#86d0c2]">{props.encoderLabel}</span>
          )}
        </div>
        <div>{t("按住滚轮/右键或切换到 H 平移 · 滚轮无极推拉", "Middle/Right drag or H to pan · Scroll to zoom")}</div>
      </div>
    </aside>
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
